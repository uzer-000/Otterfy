import fs from 'fs';
import path from 'path';
import prisma from '@/lib/prisma';
import dbStore from '@/lib/store';
import { syncPendingOrdersLifecycle } from '@/lib/orderSync';
import {
  getEffectiveLostTimestampMs,
  isLostOrderStatus,
  isPendingExpired,
} from '@/lib/orderLifecycle';
import { getMozambiqueDate } from '@/lib/utils';
import {
  isValidMozNineDigits,
  normalizeMozNineDigits,
  pushExistingOrder,
} from '@/lib/ussdPush';

// ============================================================================
// TIPOS
// ============================================================================
export type RecoveryCategory = 'pending' | 'abandoned';

export interface UssdAutoPushSettings {
  /** Interruptor geral: desligado = nenhum push automático é enviado (ex: domingo). */
  enabled: boolean;
  /** Pendentes (até 72h): reenviar push até o cliente pagar. */
  pendingEnabled: boolean;
  pendingIntervalMinutes: number;
  /** Não compraram (expirados / cancelados / recusados): push periódico. */
  abandonedEnabled: boolean;
  abandonedIntervalMinutes: number;
  /** Só tenta recuperar quem abandonou nos últimos N dias. */
  abandonedLookbackDays: number;
  /** 0 = sem limite. */
  maxAttemptsPerOrder: number;
  /** Horário silencioso (hora de Maputo) — não envia push durante a noite. */
  quietHoursEnabled: boolean;
  quietStartHour: number;
  quietEndHour: number;
  updatedAt?: string;
}

export interface AutoPushOrderState {
  count: number; // envios automáticos
  manualCount?: number; // envios manuais
  lastAt: string; // último envio (auto ou manual)
  lastSource: 'auto' | 'manual';
  lastStatus: 'PENDING' | 'APPROVED' | 'ERROR';
  lastMessage?: string;
}

export interface AutoPushLogEntry {
  at: string;
  orderId: string;
  customerName: string;
  phone: string;
  amount: number;
  category: RecoveryCategory;
  source: 'auto' | 'manual';
  status: 'PENDING' | 'APPROVED' | 'ERROR';
  message?: string;
}

export interface AutoPushRunSummary {
  at: string;
  trigger: 'cron' | 'dashboard' | 'manual';
  skipped?: string;
  due: number;
  pushed: number;
  approved: number;
  errors: number;
  remaining: number;
}

export interface UssdAutoPushState {
  orders: Record<string, AutoPushOrderState>;
  excludedOrderIds?: Record<string, string>;
  log: AutoPushLogEntry[];
  lastRunAt?: string;
  lastRun?: AutoPushRunSummary;
  lastCronAt?: string;
  runLockUntil?: number;
}

export interface RecoverableItem {
  id: string;
  productId: string;
  productName: string;
  productImageUrl: string | null;
  customerName: string;
  customerPhone: string;
  phoneNineDigits: string;
  customerEmail: string | null;
  amount: number;
  status: string;
  category: RecoveryCategory;
  method: 'MPESA' | 'EMOLA';
  hasOrderBump: boolean;
  orderBumpTitle: string | null;
  zenofyCheckoutId: string | null;
  zenofyCheckoutUrl: string | null;
  createdAt: string;
  updatedAt?: string;
  /** Momento de referência para o 1º push automático. */
  referenceAt: number;
}

export interface AutoSchedule {
  count: number;
  manualCount: number;
  lastAt: string | null;
  lastStatus: AutoPushOrderState['lastStatus'] | null;
  nextAt: string | null;
  eligible: boolean;
  excluded?: boolean;
  reason?: string;
}

// ============================================================================
// PERSISTÊNCIA (linha de sistema na BD, igual às restantes configs do projeto)
// ============================================================================
const SETTINGS_KEY = '__system_ussd_autopush_settings__@otterfy.internal';
const STATE_KEY = '__system_ussd_autopush_state__@otterfy.internal';
const SETTINGS_FILE = path.join(process.cwd(), 'data', 'ussd-autopush-settings.json');
const STATE_FILE = path.join(process.cwd(), 'data', 'ussd-autopush-state.json');

export const DEFAULT_AUTO_PUSH_SETTINGS: UssdAutoPushSettings = {
  enabled: false,
  pendingEnabled: true,
  pendingIntervalMinutes: 60,
  abandonedEnabled: true,
  abandonedIntervalMinutes: 120,
  abandonedLookbackDays: 7,
  maxAttemptsPerOrder: 0,
  quietHoursEnabled: true,
  quietStartHour: 22,
  quietEndHour: 7,
};

const MAX_PUSHES_PER_RUN = 4;
const RUN_LOCK_MS = 75_000;
const MIN_GAP_BETWEEN_TICKS_MS = 4 * 60_000;
const LOG_LIMIT = 40;
const STATE_RETENTION_MS = 45 * 24 * 60 * 60 * 1000;

let memorySettings: UssdAutoPushSettings | null = null;
let memoryState: UssdAutoPushState | null = null;

async function readSystemJson<T>(emailKey: string, filePath: string): Promise<T | null> {
  try {
    const row = await prisma.user.findUnique({ where: { email: emailKey }, select: { avatarImage: true } });
    if (row?.avatarImage) return JSON.parse(row.avatarImage) as T;
  } catch {}
  try {
    if (fs.existsSync(filePath)) return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
  } catch {}
  return null;
}

async function writeSystemJson(emailKey: string, name: string, filePath: string, value: unknown) {
  const serialized = JSON.stringify(value);
  try {
    await prisma.user.upsert({
      where: { email: emailKey },
      create: { email: emailKey, name, passwordHash: '__system_config_row__', avatarImage: serialized },
      update: { avatarImage: serialized },
    });
  } catch (err) {
    console.warn(`[UssdAutoPush persist warning (${name})]:`, err);
  }
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(value, null, 2), 'utf8');
  } catch {}
}

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function sanitizeSettings(raw: Partial<UssdAutoPushSettings> | null | undefined): UssdAutoPushSettings {
  const d = DEFAULT_AUTO_PUSH_SETTINGS;
  const r = raw || {};
  return {
    enabled: typeof r.enabled === 'boolean' ? r.enabled : d.enabled,
    pendingEnabled: typeof r.pendingEnabled === 'boolean' ? r.pendingEnabled : d.pendingEnabled,
    pendingIntervalMinutes: clampInt(r.pendingIntervalMinutes, 15, 24 * 60, d.pendingIntervalMinutes),
    abandonedEnabled: typeof r.abandonedEnabled === 'boolean' ? r.abandonedEnabled : d.abandonedEnabled,
    abandonedIntervalMinutes: clampInt(r.abandonedIntervalMinutes, 30, 24 * 60, d.abandonedIntervalMinutes),
    abandonedLookbackDays: clampInt(r.abandonedLookbackDays, 1, 60, d.abandonedLookbackDays),
    maxAttemptsPerOrder: clampInt(r.maxAttemptsPerOrder, 0, 500, d.maxAttemptsPerOrder),
    quietHoursEnabled: typeof r.quietHoursEnabled === 'boolean' ? r.quietHoursEnabled : d.quietHoursEnabled,
    quietStartHour: clampInt(r.quietStartHour, 0, 23, d.quietStartHour),
    quietEndHour: clampInt(r.quietEndHour, 0, 23, d.quietEndHour),
    updatedAt: r.updatedAt,
  };
}

export async function getAutoPushSettings(): Promise<UssdAutoPushSettings> {
  const stored = await readSystemJson<Partial<UssdAutoPushSettings>>(SETTINGS_KEY, SETTINGS_FILE);
  const settings = sanitizeSettings(stored || memorySettings);
  memorySettings = settings;
  return settings;
}

export async function saveAutoPushSettings(patch: Partial<UssdAutoPushSettings>): Promise<UssdAutoPushSettings> {
  const current = await getAutoPushSettings();
  const next = sanitizeSettings({ ...current, ...patch, updatedAt: new Date().toISOString() });
  memorySettings = next;
  await writeSystemJson(SETTINGS_KEY, 'System USSD Auto Push Settings', SETTINGS_FILE, next);
  return next;
}

export async function getAutoPushState(): Promise<UssdAutoPushState> {
  const stored = await readSystemJson<UssdAutoPushState>(STATE_KEY, STATE_FILE);
  const state: UssdAutoPushState = {
    orders: {},
    excludedOrderIds: {},
    log: [],
    ...(memoryState || {}),
    ...(stored || {}),
  };
  if (!state.orders || typeof state.orders !== 'object') state.orders = {};
  if (!state.excludedOrderIds || typeof state.excludedOrderIds !== 'object') state.excludedOrderIds = {};
  if (!Array.isArray(state.log)) state.log = [];
  memoryState = state;
  return state;
}

async function saveAutoPushState(state: UssdAutoPushState) {
  const now = Date.now();
  for (const [id, entry] of Object.entries(state.orders)) {
    const t = new Date(entry.lastAt).getTime();
    if (!Number.isFinite(t) || now - t > STATE_RETENTION_MS) delete state.orders[id];
  }
  if (state.excludedOrderIds) {
    for (const [id, at] of Object.entries(state.excludedOrderIds)) {
      const t = new Date(at).getTime();
      if (!Number.isFinite(t) || now - t > STATE_RETENTION_MS * 2) delete state.excludedOrderIds[id];
    }
  }
  state.log = state.log.slice(0, LOG_LIMIT);
  memoryState = state;
  await writeSystemJson(STATE_KEY, 'System USSD Auto Push State', STATE_FILE, state);
}

export async function excludeOrderFromAutoPush(orderId: string): Promise<UssdAutoPushState> {
  const cleanId = String(orderId || '').trim();
  const state = await getAutoPushState();
  if (!cleanId) return state;
  state.excludedOrderIds = {
    ...(state.excludedOrderIds || {}),
    [cleanId]: new Date().toISOString(),
  };
  await saveAutoPushState(state);
  return state;
}

export async function restoreOrderToAutoPush(orderId: string): Promise<UssdAutoPushState> {
  const cleanId = String(orderId || '').trim();
  const state = await getAutoPushState();
  if (!cleanId || !state.excludedOrderIds) return state;
  delete state.excludedOrderIds[cleanId];
  await saveAutoPushState(state);
  return state;
}

// ============================================================================
// CLASSIFICAÇÃO: Pendentes vs. Não compraram (excluindo quem já comprou)
// ============================================================================
type AnyOrder = Awaited<ReturnType<typeof dbStore.getOrders>>[number];

function toMs(value: unknown): number {
  const t = value instanceof Date ? value.getTime() : new Date(String(value || '')).getTime();
  return Number.isFinite(t) ? t : 0;
}

export function classifyRecoverableOrders(allOrders: AnyOrder[], nowMs: number = Date.now()) {
  // Índice de compras aprovadas por telefone + produto (para não incomodar quem já pagou)
  const approvedIdx = new Map<string, number>();
  for (const o of allOrders) {
    if (o.status !== 'APPROVED') continue;
    const nine = normalizeMozNineDigits(o.customerPhone);
    if (!nine) continue;
    const key = `${nine}|${o.productId}`;
    approvedIdx.set(key, Math.max(approvedIdx.get(key) || 0, toMs(o.createdAt)));
  }

  const byKey = new Map<string, RecoverableItem>();

  for (const o of allOrders) {
    const isPending = o.status === 'PENDING';
    const isLost = isLostOrderStatus(o.status);
    if (!isPending && !isLost) continue;

    const createdMs = toMs(o.createdAt);
    const nine = normalizeMozNineDigits(o.customerPhone);
    const dedupeKey = `${nine || o.id}|${o.productId}`;

    // Já comprou este produto depois deste carrinho -> fora da lista
    const boughtAt = nine ? approvedIdx.get(`${nine}|${o.productId}`) : undefined;
    if (boughtAt && boughtAt >= createdMs) continue;

    const category: RecoveryCategory =
      isPending && !isPendingExpired(o.createdAt, nowMs) ? 'pending' : 'abandoned';

    const referenceAt =
      category === 'pending'
        ? createdMs
        : getEffectiveLostTimestampMs({ status: o.status, createdAt: o.createdAt, updatedAt: o.updatedAt });

    const rawMethod = String(o.transaction?.method || '').toUpperCase();
    const method: 'MPESA' | 'EMOLA' =
      nine.startsWith('86') || nine.startsWith('87')
        ? 'EMOLA'
        : nine.startsWith('84') || nine.startsWith('85')
        ? 'MPESA'
        : rawMethod === 'EMOLA'
        ? 'EMOLA'
        : 'MPESA';

    const item: RecoverableItem = {
      id: o.id,
      productId: o.productId,
      productName: o.product?.name || 'Produto Digital',
      productImageUrl: (o.product as { imageUrl?: string | null } | undefined)?.imageUrl || null,
      customerName: o.customerName || 'Cliente',
      customerPhone: o.customerPhone || '',
      phoneNineDigits: nine,
      customerEmail: o.customerEmail || null,
      amount: Number(o.amount) || 0,
      status: o.status,
      category,
      method,
      hasOrderBump: Boolean(o.hasOrderBump),
      orderBumpTitle: o.orderBumpTitle || null,
      zenofyCheckoutId: o.transaction?.zenofyCheckoutId || null,
      zenofyCheckoutUrl: o.transaction?.zenofyCheckoutUrl || null,
      createdAt: o.createdAt,
      updatedAt: o.updatedAt,
      referenceAt,
    };

    // Mesmo cliente + mesmo produto: mantém só o carrinho mais recente
    const existing = byKey.get(dedupeKey);
    if (!existing || toMs(existing.createdAt) < createdMs) {
      byKey.set(dedupeKey, item);
    }
  }

  const all = Array.from(byKey.values()).sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));
  return {
    pending: all.filter((i) => i.category === 'pending'),
    abandoned: all.filter((i) => i.category === 'abandoned'),
  };
}

// ============================================================================
// AGENDAMENTO
// ============================================================================
export function isInQuietHours(settings: UssdAutoPushSettings, nowMs: number = Date.now()): boolean {
  if (!settings.quietHoursEnabled) return false;
  const h = getMozambiqueDate(nowMs).getUTCHours();
  const { quietStartHour: s, quietEndHour: e } = settings;
  if (s === e) return false;
  return s > e ? h >= s || h < e : h >= s && h < e;
}

/** Próximo instante (ms) em que o horário silencioso termina. */
function quietHoursEndMs(settings: UssdAutoPushSettings, nowMs: number): number {
  const moz = getMozambiqueDate(nowMs);
  const offset = moz.getTime() - nowMs;
  const end = new Date(moz.getTime());
  end.setUTCHours(settings.quietEndHour, 0, 0, 0);
  if (end.getTime() <= moz.getTime()) end.setUTCDate(end.getUTCDate() + 1);
  return end.getTime() - offset;
}

export function computeAutoSchedule(
  item: RecoverableItem,
  settings: UssdAutoPushSettings,
  state: UssdAutoPushState,
  nowMs: number = Date.now()
): AutoSchedule {
  const entry = state.orders[item.id];
  const base: AutoSchedule = {
    count: entry?.count || 0,
    manualCount: entry?.manualCount || 0,
    lastAt: entry?.lastAt || null,
    lastStatus: entry?.lastStatus || null,
    nextAt: null,
    eligible: false,
  };

  if (state.excludedOrderIds?.[item.id]) {
    return { ...base, excluded: true, reason: 'Removido do push automático' };
  }
  if (!settings.enabled) return { ...base, reason: 'Push automático desativado' };
  if (item.category === 'pending' && !settings.pendingEnabled) {
    return { ...base, reason: 'Automático de pendentes desligado' };
  }
  if (item.category === 'abandoned' && !settings.abandonedEnabled) {
    return { ...base, reason: 'Automático de não compraram desligado' };
  }
  if (!isValidMozNineDigits(item.phoneNineDigits)) return { ...base, reason: 'Número inválido' };
  if (settings.maxAttemptsPerOrder > 0 && base.count >= settings.maxAttemptsPerOrder) {
    return { ...base, reason: `Limite de ${settings.maxAttemptsPerOrder} envios atingido` };
  }
  if (item.category === 'abandoned') {
    const lookbackMs = settings.abandonedLookbackDays * 24 * 60 * 60 * 1000;
    if (nowMs - toMs(item.createdAt) > lookbackMs) {
      return { ...base, reason: `Fora da janela de ${settings.abandonedLookbackDays} dias` };
    }
  }

  const intervalMs =
    (item.category === 'pending' ? settings.pendingIntervalMinutes : settings.abandonedIntervalMinutes) * 60_000;
  const lastMs = entry?.lastAt ? toMs(entry.lastAt) : item.referenceAt;
  let nextMs = lastMs + intervalMs;
  if (isInQuietHours(settings, Math.max(nextMs, nowMs))) {
    nextMs = Math.max(nextMs, quietHoursEndMs(settings, Math.max(nextMs, nowMs)));
  }

  return { ...base, eligible: true, nextAt: new Date(nextMs).toISOString() };
}

// ============================================================================
// REGISTO DE ENVIOS
// ============================================================================
export async function recordPushAttempt(params: {
  item?: Pick<RecoverableItem, 'id' | 'customerName' | 'phoneNineDigits' | 'amount' | 'category'>;
  orderId: string;
  source: 'auto' | 'manual';
  status: 'PENDING' | 'APPROVED' | 'ERROR';
  message?: string;
  stateOverride?: UssdAutoPushState;
}) {
  const state = params.stateOverride || (await getAutoPushState());
  const prev = state.orders[params.orderId];
  const nowIso = new Date().toISOString();
  state.orders[params.orderId] = {
    count: (prev?.count || 0) + (params.source === 'auto' ? 1 : 0),
    manualCount: (prev?.manualCount || 0) + (params.source === 'manual' ? 1 : 0),
    lastAt: nowIso,
    lastSource: params.source,
    lastStatus: params.status,
    lastMessage: params.message,
  };
  state.log.unshift({
    at: nowIso,
    orderId: params.orderId,
    customerName: params.item?.customerName || 'Cliente',
    phone: params.item?.phoneNineDigits ? `+258${params.item.phoneNineDigits}` : '',
    amount: params.item?.amount || 0,
    category: params.item?.category || 'pending',
    source: params.source,
    status: params.status,
    message: params.message,
  });
  if (!params.stateOverride) await saveAutoPushState(state);
  return state;
}

// ============================================================================
// CICLO AUTOMÁTICO
// ============================================================================
export async function runUssdAutoPushCycle(options: {
  baseUrl: string;
  trigger: 'cron' | 'dashboard' | 'manual';
}): Promise<AutoPushRunSummary> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const summary: AutoPushRunSummary = {
    at: nowIso,
    trigger: options.trigger,
    due: 0,
    pushed: 0,
    approved: 0,
    errors: 0,
    remaining: 0,
  };

  const [settings, state] = await Promise.all([getAutoPushSettings(), getAutoPushState()]);
  if (options.trigger === 'cron') state.lastCronAt = nowIso;

  const finish = async (skipped?: string) => {
    if (skipped) {
      summary.skipped = skipped;
      // Ticks do painel ignorados não gravam nada (evita escritas na BD a cada poucos minutos)
      if (options.trigger === 'dashboard') return summary;
      if (skipped !== 'Execução em curso') state.runLockUntil = 0;
    } else {
      state.runLockUntil = 0;
    }
    state.lastRunAt = nowIso;
    state.lastRun = summary;
    await saveAutoPushState(state);
    return summary;
  };

  if (!settings.enabled) return finish('Push automático desativado');
  if (!settings.pendingEnabled && !settings.abandonedEnabled) return finish('Ambas as listas estão desligadas');
  if (isInQuietHours(settings, nowMs)) return finish('Horário silencioso');
  if (state.runLockUntil && state.runLockUntil > nowMs) return finish('Execução em curso');
  if (
    options.trigger === 'dashboard' &&
    state.lastRunAt &&
    nowMs - toMs(state.lastRunAt) < MIN_GAP_BETWEEN_TICKS_MS
  ) {
    summary.skipped = 'Executado há instantes';
    return summary;
  }

  // Trava simples contra execuções simultâneas (cron + painel aberto)
  state.runLockUntil = nowMs + RUN_LOCK_MS;
  await saveAutoPushState(state);

  try {
    await syncPendingOrdersLifecycle({ force: true });
    const allOrders = await dbStore.getOrders();
    const { pending, abandoned } = classifyRecoverableOrders(allOrders, nowMs);

    const due = [...pending, ...abandoned]
      .map((item) => ({ item, schedule: computeAutoSchedule(item, settings, state, nowMs) }))
      .filter(({ schedule }) => schedule.eligible && schedule.nextAt && toMs(schedule.nextAt) <= nowMs)
      .sort((a, b) => toMs(a.schedule.nextAt) - toMs(b.schedule.nextAt));

    // Nunca dispara 2x para o mesmo número no mesmo ciclo
    const seenPhones = new Set<string>();
    const batch = due.filter(({ item }) => {
      if (seenPhones.has(item.phoneNineDigits)) return false;
      seenPhones.add(item.phoneNineDigits);
      return true;
    }).slice(0, MAX_PUSHES_PER_RUN);

    summary.due = due.length;
    summary.remaining = Math.max(0, due.length - batch.length);

    const results = await Promise.allSettled(
      batch.map(async ({ item }) => {
        const res = await pushExistingOrder({ orderId: item.id, baseUrl: options.baseUrl });
        return { item, res };
      })
    );

    for (const r of results) {
      if (r.status !== 'fulfilled') {
        summary.errors += 1;
        continue;
      }
      const { item, res } = r.value;
      if (res.ok) {
        summary.pushed += 1;
        if (res.status === 'APPROVED') summary.approved += 1;
        await recordPushAttempt({
          item,
          orderId: item.id,
          source: 'auto',
          status: res.status,
          message: res.message,
          stateOverride: state,
        });
      } else {
        summary.errors += 1;
        await recordPushAttempt({
          item,
          orderId: item.id,
          source: 'auto',
          status: 'ERROR',
          message: res.error,
          stateOverride: state,
        });
      }
    }
  } catch (err) {
    console.error('[UssdAutoPush cycle error]:', err);
    summary.errors += 1;
  }

  return finish();
}
