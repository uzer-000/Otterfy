import { NextResponse } from 'next/server';
import { requireAdminResponse } from '@/lib/security';
import { resolveBaseUrl } from '@/lib/ussdPush';
import {
  excludeOrderFromAutoPush,
  getAutoPushSettings,
  getAutoPushState,
  isInQuietHours,
  restoreOrderToAutoPush,
  runUssdAutoPushCycle,
  saveAutoPushSettings,
  type UssdAutoPushSettings,
} from '@/lib/ussdAutoPush';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function buildStatusPayload() {
  const [settings, state] = await Promise.all([getAutoPushSettings(), getAutoPushState()]);
  return {
    success: true,
    settings,
    status: {
      quietNow: isInQuietHours(settings),
      lastRunAt: state.lastRunAt || null,
      lastRun: state.lastRun || null,
      lastCronAt: state.lastCronAt || null,
      cronConfigured: Boolean(process.env.CRON_SECRET),
      running: Boolean(state.runLockUntil && state.runLockUntil > Date.now()),
    },
    log: state.log.slice(0, 25),
  };
}

/** Estado + definições do push automático. */
export async function GET() {
  const unauthorized = await requireAdminResponse();
  if (unauthorized) return unauthorized;
  try {
    return NextResponse.json(await buildStatusPayload(), {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err) {
    console.error('[GET /api/tools/ussd-push/auto] error:', err);
    return NextResponse.json({ error: 'Erro ao carregar push automático.' }, { status: 500 });
  }
}

/** Atualiza definições (ex: ligar/desligar o push automático). */
export async function PUT(req: Request) {
  const unauthorized = await requireAdminResponse();
  if (unauthorized) return unauthorized;
  try {
    const body = (await req.json().catch(() => ({}))) as Partial<UssdAutoPushSettings>;
    const allowed: (keyof UssdAutoPushSettings)[] = [
      'enabled',
      'pendingEnabled',
      'pendingIntervalMinutes',
      'abandonedEnabled',
      'abandonedIntervalMinutes',
      'abandonedLookbackDays',
      'maxAttemptsPerOrder',
      'quietHoursEnabled',
      'quietStartHour',
      'quietEndHour',
    ];
    const patch: Partial<UssdAutoPushSettings> = {};
    for (const key of allowed) {
      if (key in body) (patch as Record<string, unknown>)[key] = body[key];
    }
    await saveAutoPushSettings(patch);
    return NextResponse.json(await buildStatusPayload());
  } catch (err) {
    console.error('[PUT /api/tools/ussd-push/auto] error:', err);
    return NextResponse.json({ error: 'Não foi possível guardar as definições.' }, { status: 500 });
  }
}

/**
 * Ações no motor de push automático:
 * - action "exclude": remove um pedido específico (ex: teste) do push automático.
 * - action "restore": reativa o push automático para um pedido removido.
 * - action "run": botão "Executar agora" no painel.
 * - action "tick": batimento silencioso do painel aberto (backup do cron).
 */
export async function POST(req: Request) {
  const unauthorized = await requireAdminResponse();
  if (unauthorized) return unauthorized;
  try {
    const body = await req.json().catch(() => ({}));

    if (body?.action === 'exclude' && body?.orderId) {
      await excludeOrderFromAutoPush(String(body.orderId));
      return NextResponse.json(await buildStatusPayload());
    }

    if (body?.action === 'restore' && body?.orderId) {
      await restoreOrderToAutoPush(String(body.orderId));
      return NextResponse.json(await buildStatusPayload());
    }

    const trigger = body?.action === 'run' ? 'manual' : 'dashboard';
    const summary = await runUssdAutoPushCycle({ baseUrl: resolveBaseUrl(req), trigger });
    return NextResponse.json({ ...(await buildStatusPayload()), run: summary });
  } catch (err) {
    console.error('[POST /api/tools/ussd-push/auto] error:', err);
    return NextResponse.json({ error: 'Falha ao executar o push automático.' }, { status: 500 });
  }
}
