'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import Image from 'next/image';
import { formatMZN } from '@/lib/utils';
import PaymentMethodBadge from '@/components/ui/PaymentMethodBadge';

interface AutoScheduleInfo {
  count: number;
  manualCount: number;
  lastAt: string | null;
  lastStatus: 'PENDING' | 'APPROVED' | 'ERROR' | null;
  nextAt: string | null;
  eligible: boolean;
  excluded?: boolean;
  reason?: string;
}

interface UssdCandidate {
  id: string;
  productId: string;
  productName: string;
  productImageUrl?: string | null;
  customerName: string;
  customerPhone: string;
  phoneNineDigits: string;
  customerEmail?: string | null;
  amount: number;
  status: string;
  category: 'pending' | 'abandoned';
  method: 'MPESA' | 'EMOLA';
  hasOrderBump?: boolean;
  orderBumpTitle?: string | null;
  zenofyCheckoutUrl?: string | null;
  createdAt: string;
  auto?: AutoScheduleInfo;
}

interface CatalogProductOption {
  id: string;
  name: string;
  price: number;
  imageUrl?: string | null;
}

interface PushFeedback {
  state: 'sending' | 'waiting_pin' | 'approved' | 'error';
  message: string;
  secondsLeft?: number;
}

interface AutoPushSettings {
  enabled: boolean;
  pendingEnabled: boolean;
  pendingIntervalMinutes: number;
  abandonedEnabled: boolean;
  abandonedIntervalMinutes: number;
  abandonedLookbackDays: number;
  maxAttemptsPerOrder: number;
  quietHoursEnabled: boolean;
  quietStartHour: number;
  quietEndHour: number;
  updatedAt?: string;
}

interface AutoPushLogEntry {
  at: string;
  orderId: string;
  customerName: string;
  phone: string;
  amount: number;
  category: 'pending' | 'abandoned';
  source: 'auto' | 'manual';
  status: 'PENDING' | 'APPROVED' | 'ERROR';
  message?: string;
}

interface AutoPushRunSummary {
  at: string;
  trigger: 'cron' | 'dashboard' | 'manual';
  skipped?: string;
  due: number;
  pushed: number;
  approved: number;
  errors: number;
  remaining: number;
}

interface AutoPushStatusPayload {
  settings: AutoPushSettings;
  status: {
    quietNow: boolean;
    lastRunAt: string | null;
    lastRun: AutoPushRunSummary | null;
    lastCronAt: string | null;
    cronConfigured: boolean;
    running: boolean;
  };
  log: AutoPushLogEntry[];
}

function detectMethodFromDigits(digits: string): 'MPESA' | 'EMOLA' | null {
  if (digits.startsWith('86') || digits.startsWith('87')) return 'EMOLA';
  if (digits.startsWith('84') || digits.startsWith('85')) return 'MPESA';
  return null;
}

function formatMozTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('pt-MZ', {
    timeZone: 'Africa/Maputo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatNextDueLabel(nextAt: string | null | undefined): string {
  if (!nextAt) return '';
  const diffMs = new Date(nextAt).getTime() - Date.now();
  if (!Number.isFinite(diffMs)) return '';
  if (diffMs <= 60_000) return 'Disparo iminente';
  const mins = Math.round(diffMs / 60_000);
  if (mins < 60) return `Em ${mins}min`;
  const hours = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `Em ${hours}h ${rem}m` : `Em ${hours}h`;
}

export default function UssdPushToolPage() {
  const [items, setItems] = useState<UssdCandidate[]>([]);
  const [products, setProducts] = useState<CatalogProductOption[]>([]);
  const [loading, setLoading] = useState(true);

  // Two main tabs: 'queue' (Pendentes & Não Compraram) | 'auto' (Push Automático)
  const [activeTab, setActiveTab] = useState<'queue' | 'auto'>('queue');

  // Filters inside Tab 1
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | 'pending' | 'abandoned'>('ALL');

  // Auto-push state
  const [autoData, setAutoData] = useState<AutoPushStatusPayload | null>(null);
  const [savingAuto, setSavingAuto] = useState(false);
  const [runningAutoNow, setRunningAutoNow] = useState(false);
  const [autoNotice, setAutoNotice] = useState<string | null>(null);

  // Direct quick-push box state (auto-shifts between M-Pesa & e-Mola from number prefix)
  const [directPhone, setDirectPhone] = useState('');
  const [directProductId, setDirectProductId] = useState('');
  const [directAmount, setDirectAmount] = useState('');
  const [directCustomerName, setDirectCustomerName] = useState('');
  const [directPushKey, setDirectPushKey] = useState<string>('__direct__');

  const [phoneEdits, setPhoneEdits] = useState<Record<string, string>>({});
  const [pushState, setPushState] = useState<Record<string, PushFeedback>>({});

  const fetchCandidates = useCallback(async () => {
    try {
      const res = await fetch('/api/tools/ussd-push', { cache: 'no-store' });
      if (res.ok) {
        const json = await res.json();
        return {
          items: Array.isArray(json.items) ? (json.items as UssdCandidate[]) : [],
          products: Array.isArray(json.products) ? (json.products as CatalogProductOption[]) : [],
        };
      }
    } catch (err) {
      console.error('Erro ao carregar clientes para Push USSD:', err);
    }
    return null;
  }, []);

  const fetchAutoData = useCallback(async (): Promise<AutoPushStatusPayload | null> => {
    try {
      const res = await fetch('/api/tools/ussd-push/auto', { cache: 'no-store' });
      if (res.ok) {
        const json = await res.json();
        return {
          settings: json.settings,
          status: json.status,
          log: Array.isArray(json.log) ? json.log : [],
        };
      }
    } catch (err) {
      console.error('Erro ao carregar push automático:', err);
    }
    return null;
  }, []);

  const fetchAutoStatus = useCallback(async () => {
    const payload = await fetchAutoData();
    if (payload) setAutoData(payload);
  }, [fetchAutoData]);

  const applyFetched = useCallback((data: { items: UssdCandidate[]; products: CatalogProductOption[] }) => {
    setItems(data.items);
    setProducts(data.products);
    if (data.products.length > 0) {
      setDirectProductId((prev) => {
        if (prev && data.products.some((p) => p.id === prev)) return prev;
        const first = data.products[0];
        setDirectAmount(String(first.price));
        return first.id;
      });
    }
  }, []);

  const loadCandidates = useCallback(async () => {
    setLoading(true);
    const [data, autoPayload] = await Promise.all([fetchCandidates(), fetchAutoData()]);
    if (data) applyFetched(data);
    if (autoPayload) setAutoData(autoPayload);
    setLoading(false);
  }, [fetchCandidates, fetchAutoData, applyFetched]);

  useEffect(() => {
    let active = true;
    Promise.all([fetchCandidates(), fetchAutoData()]).then(([data, autoPayload]) => {
      if (!active) return;
      if (data) applyFetched(data);
      if (autoPayload) setAutoData(autoPayload);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [fetchCandidates, fetchAutoData, applyFetched]);

  // Refresh queue when orders update anywhere (e.g. live payment or auto-push approval)
  useEffect(() => {
    const onOrdersUpdated = () => {
      void fetchCandidates().then((data) => {
        if (data) applyFetched(data);
      });
      void fetchAutoStatus();
    };
    window.addEventListener('orders_updated', onOrdersUpdated);
    return () => window.removeEventListener('orders_updated', onOrdersUpdated);
  }, [fetchCandidates, fetchAutoStatus, applyFetched]);

  // Countdown tick and live polling for all waiting pushes (both direct and cart rows)
  useEffect(() => {
    const waitingEntries = Object.entries(pushState).filter(
      ([, st]) => st.state === 'waiting_pin' && (st.secondsLeft || 0) > 0
    );

    if (waitingEntries.length === 0) return;

    const timer = setInterval(() => {
      setPushState((prev) => {
        const next = { ...prev };
        for (const [key] of waitingEntries) {
          const cur = next[key];
          if (!cur || cur.state !== 'waiting_pin') continue;
          const left = (cur.secondsLeft || 1) - 1;
          next[key] =
            left <= 0
              ? {
                  state: 'waiting_pin',
                  secondsLeft: 0,
                  message: 'Janela de 60s encerrada. Pode reenviar o push USSD se o cliente ainda não digitou o PIN.',
                }
              : { ...cur, secondsLeft: left };
        }
        return next;
      });
    }, 1000);

    const poller = setInterval(async () => {
      for (const [key] of waitingEntries) {
        const orderRef = key === '__direct__' ? directPushKey : key;
        if (!orderRef || orderRef === '__direct__') continue;
        try {
          const r = await fetch(`/api/checkout/status?ref=${encodeURIComponent(orderRef)}`, {
            cache: 'no-store',
          });
          if (!r.ok) continue;
          const data = await r.json();
          if (data.status === 'APPROVED') {
            setPushState((prev) => ({
              ...prev,
              [key]: {
                state: 'approved',
                message: 'PIN confirmado! Venda aprovada com sucesso.',
              },
            }));
            window.dispatchEvent(new CustomEvent('orders_updated'));
            setTimeout(() => {
              void loadCandidates();
            }, 1500);
          }
        } catch {}
      }
    }, 3000);

    return () => {
      clearInterval(timer);
      clearInterval(poller);
    };
  }, [pushState, directPushKey, loadCandidates]);

  const updateAutoSettings = async (patch: Partial<AutoPushSettings>, notice?: string) => {
    setSavingAuto(true);
    setAutoNotice(null);
    try {
      const res = await fetch('/api/tools/ussd-push/auto', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (res.ok) {
        const json = await res.json();
        setAutoData({
          settings: json.settings,
          status: json.status,
          log: Array.isArray(json.log) ? json.log : [],
        });
        if (notice) setAutoNotice(notice);
        const candidates = await fetchCandidates();
        if (candidates) applyFetched(candidates);
      } else {
        setAutoNotice('Não foi possível guardar a alteração agora.');
      }
    } catch {
      setAutoNotice('Erro de ligação ao guardar definições.');
    } finally {
      setSavingAuto(false);
    }
  };

  const handleRunAutoNow = async () => {
    setRunningAutoNow(true);
    setAutoNotice(null);
    try {
      const res = await fetch('/api/tools/ussd-push/auto', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'run' }),
      });
      const json = await res.json();
      if (res.ok) {
        setAutoData({
          settings: json.settings,
          status: json.status,
          log: Array.isArray(json.log) ? json.log : [],
        });
        const run: AutoPushRunSummary | undefined = json.run;
        if (run?.skipped) {
          setAutoNotice(`Ciclo ignorado: ${run.skipped}.`);
        } else if (run) {
          setAutoNotice(
            `Ciclo concluído: ${run.pushed} push(es) enviado(s), ${run.approved} aprovado(s) na hora.`
          );
          if (run.approved > 0) {
            window.dispatchEvent(new CustomEvent('orders_updated'));
          }
        }
        const candidates = await fetchCandidates();
        if (candidates) applyFetched(candidates);
      } else {
        setAutoNotice(json.error || 'Falha ao executar ciclo automático.');
      }
    } catch {
      setAutoNotice('Erro de ligação ao executar push automático.');
    } finally {
      setRunningAutoNow(false);
    }
  };

  const handleExcludeFromAuto = async (item: UssdCandidate) => {
    // Atualização otimista imediata na UI
    setItems((prev) =>
      prev.map((it) =>
        it.id === item.id
          ? {
              ...it,
              auto: {
                count: it.auto?.count || 0,
                manualCount: it.auto?.manualCount || 0,
                lastAt: it.auto?.lastAt || null,
                lastStatus: it.auto?.lastStatus || null,
                nextAt: null,
                eligible: false,
                excluded: true,
                reason: 'Removido do push automático',
              },
            }
          : it
      )
    );
    setAutoNotice(`"${item.customerName}" foi removido do push automático.`);

    try {
      const res = await fetch('/api/tools/ussd-push/auto', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'exclude', orderId: item.id }),
      });
      if (res.ok) {
        const json = await res.json();
        setAutoData({
          settings: json.settings,
          status: json.status,
          log: Array.isArray(json.log) ? json.log : [],
        });
      }
      const candidates = await fetchCandidates();
      if (candidates) applyFetched(candidates);
    } catch {
      setAutoNotice('Erro de ligação ao remover cliente do push automático.');
    }
  };

  const handleRestoreToAuto = async (item: UssdCandidate) => {
    try {
      const res = await fetch('/api/tools/ussd-push/auto', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'restore', orderId: item.id }),
      });
      if (res.ok) {
        const json = await res.json();
        setAutoData({
          settings: json.settings,
          status: json.status,
          log: Array.isArray(json.log) ? json.log : [],
        });
        setAutoNotice(`"${item.customerName}" reativado no push automático.`);
      }
      const candidates = await fetchCandidates();
      if (candidates) applyFetched(candidates);
    } catch {
      setAutoNotice('Erro de ligação ao reativar cliente no push automático.');
    }
  };

  const directDetectedMethod = detectMethodFromDigits(directPhone);
  const directValidPhone = /^8[4567]\d{7}$/.test(directPhone);
  const directFeedback = pushState.__direct__;

  const handleDirectPush = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!directValidPhone) {
      setPushState((prev) => ({
        ...prev,
        __direct__: {
          state: 'error',
          message: 'Insira 9 dígitos válidos: 84/85 (M-Pesa) ou 86/87 (e-Mola).',
        },
      }));
      return;
    }

    const method = directDetectedMethod || 'MPESA';
    setPushState((prev) => ({
      ...prev,
      __direct__: {
        state: 'sending',
        message: `A enviar Push ${method === 'EMOLA' ? 'e-Mola' : 'M-Pesa'} para +258 ${directPhone}...`,
      },
    }));

    try {
      const res = await fetch('/api/tools/ussd-push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          directPush: true,
          phone: directPhone,
          method,
          productId: directProductId || undefined,
          amount: Number(directAmount) || undefined,
          customerName: directCustomerName.trim() || undefined,
        }),
      });
      const data = await res.json();

      if (!res.ok) {
        setPushState((prev) => ({
          ...prev,
          __direct__: {
            state: 'error',
            message: data.error || 'Falha ao enviar Push USSD.',
          },
        }));
        return;
      }

      if (data.orderId) {
        setDirectPushKey(String(data.orderId));
      }

      if (data.status === 'APPROVED') {
        setPushState((prev) => ({
          ...prev,
          __direct__: {
            state: 'approved',
            message: data.message || 'Pagamento confirmado na hora!',
          },
        }));
        window.dispatchEvent(new CustomEvent('orders_updated'));
        setTimeout(() => void loadCandidates(), 1200);
        return;
      }

      setPushState((prev) => ({
        ...prev,
        __direct__: {
          state: 'waiting_pin',
          secondsLeft: 60,
          message:
            data.message ||
            `Push ${method === 'EMOLA' ? 'e-Mola' : 'M-Pesa'} enviado para +258 ${directPhone}! A aguardar inserção do PIN...`,
        },
      }));
      setTimeout(() => void loadCandidates(), 1000);
    } catch {
      setPushState((prev) => ({
        ...prev,
        __direct__: {
          state: 'error',
          message: 'Erro de conexão ao disparar Push USSD.',
        },
      }));
    }
  };

  const handleSendPush = async (item: UssdCandidate) => {
    const editedPhone = phoneEdits[item.id] ?? item.phoneNineDigits;
    const autoMethod = detectMethodFromDigits(editedPhone) || item.method;

    setPushState((prev) => ({
      ...prev,
      [item.id]: {
        state: 'sending',
        message: `A enviar pop-up USSD (${autoMethod === 'EMOLA' ? 'e-Mola' : 'M-Pesa'}) para o telemóvel do cliente...`,
      },
    }));

    try {
      const res = await fetch('/api/tools/ussd-push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: item.id,
          phone: editedPhone,
          method: autoMethod,
        }),
      });
      const data = await res.json();

      if (!res.ok) {
        setPushState((prev) => ({
          ...prev,
          [item.id]: {
            state: 'error',
            message: data.error || 'Falha ao enviar push USSD.',
          },
        }));
        return;
      }

      if (data.status === 'APPROVED') {
        setPushState((prev) => ({
          ...prev,
          [item.id]: {
            state: 'approved',
            message: data.message || 'Pagamento confirmado na hora!',
          },
        }));
        window.dispatchEvent(new CustomEvent('orders_updated'));
        setTimeout(() => void loadCandidates(), 1500);
        return;
      }

      setPushState((prev) => ({
        ...prev,
        [item.id]: {
          state: 'waiting_pin',
          secondsLeft: 60,
          message:
            data.message ||
            `Push ${autoMethod === 'EMOLA' ? 'e-Mola' : 'M-Pesa'} enviado para +258 ${editedPhone}! A aguardar inserção do PIN...`,
        },
      }));
      void fetchAutoStatus();
    } catch {
      setPushState((prev) => ({
        ...prev,
        [item.id]: {
          state: 'error',
          message: 'Erro de conexão ao enviar o push USSD.',
        },
      }));
    }
  };

  const filtered = useMemo(() => {
    return items.filter((item) => {
      if (categoryFilter !== 'ALL' && item.category !== categoryFilter) return false;
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const hit =
          item.customerName.toLowerCase().includes(q) ||
          item.customerPhone.toLowerCase().includes(q) ||
          item.phoneNineDigits.includes(q) ||
          item.productName.toLowerCase().includes(q) ||
          item.id.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [items, categoryFilter, searchTerm]);

  const upcomingAutoQueue = useMemo(() => {
    return items
      .filter((i) => i.auto?.eligible && i.auto.nextAt)
      .sort((a, b) => new Date(a.auto!.nextAt!).getTime() - new Date(b.auto!.nextAt!).getTime());
  }, [items]);

  const pendingCount = items.filter((i) => i.category === 'pending').length;
  const lostCount = items.filter((i) => i.category === 'abandoned').length;
  const recoverableValue = items.reduce((s, i) => s + i.amount, 0);

  const autoSettings = autoData?.settings;
  const autoEnabled = Boolean(autoSettings?.enabled);

  return (
    <div className="w-full max-w-[1600px] mx-auto space-y-6 pb-16">
      {/* Header + Quick Auto-Push Master Switch */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-violet-600/10 border border-violet-500/25 text-violet-600 dark:text-violet-400 text-[11px] font-bold uppercase tracking-wider mb-2">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            Ferramentas • Cobrança Direta STK Push
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900 dark:text-[#F8FAFC] tracking-tight">
            Push USSD (M-Pesa & e-Mola)
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-[#94A3B8] mt-1 max-w-2xl">
            Dispare o pedido de PIN direto no telemóvel, acompanhe quem deixou pendente ou não comprou e ative a cobrança automática.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 self-start lg:self-auto">
          {/* Quick Master Toggle (ex: desligar aos domingos) */}
          <button
            type="button"
            role="switch"
            aria-checked={autoEnabled}
            disabled={savingAuto || !autoSettings}
            onClick={() =>
              updateAutoSettings(
                { enabled: !autoEnabled },
                !autoEnabled
                  ? 'Push automático ATIVADO.'
                  : 'Push automático DESATIVADO (nenhum envio automático será feito).'
              )
            }
            className={`inline-flex items-center gap-3 px-3.5 py-2 rounded-xl border text-xs font-bold transition-all cursor-pointer shadow-sm disabled:opacity-60 ${
              autoEnabled
                ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-700 dark:text-emerald-300'
                : 'bg-white dark:bg-[#121016] border-slate-200 dark:border-[#1E1B26] text-slate-600 dark:text-[#94A3B8]'
            }`}
            title="Ativar ou desativar todos os pushes automáticos (ex: pausar aos domingos)"
          >
            <span
              className={`w-2 h-2 rounded-full ${
                autoEnabled ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400 dark:bg-slate-600'
              }`}
            />
            <span>Push Automático: {autoEnabled ? 'Ativo' : 'Desativado'}</span>
            <span
              className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                autoEnabled ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                  autoEnabled ? 'translate-x-4.5' : 'translate-x-1'
                }`}
              />
            </span>
          </button>

          <button
            type="button"
            onClick={loadCandidates}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white dark:bg-[#121016] hover:bg-slate-50 dark:hover:bg-[#1A1820] border border-slate-200 dark:border-[#1E1B26] text-xs font-bold text-slate-700 dark:text-[#F8FAFC] transition-all cursor-pointer shadow-sm"
          >
            <svg className={`w-4 h-4 ${loading ? 'animate-spin text-violet-500' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99" />
            </svg>
            <span>Atualizar Carrinhos</span>
          </button>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* QUADRADO DE PUSH DIRETO PARA QUALQUER NÚMERO (AUTO-DETECT M-PESA/E-MOLA) */}
      {/* ===================================================================== */}
      <form
        onSubmit={handleDirectPush}
        className="otter-widget-card rounded-2xl p-5 sm:p-6 border border-violet-500/35 bg-gradient-to-br from-violet-500/[0.04] via-transparent to-emerald-500/[0.03] space-y-4 shadow-lg"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-[#F8FAFC]">
              Disparo Direto por Número
            </h2>
            <p className="text-xs text-slate-500 dark:text-[#94A3B8]">
              Digite o número moçambicano — deteta automaticamente <strong>M-Pesa (84/85)</strong> ou <strong>e-Mola (86/87)</strong> sem precisar selecionar manualmente.
            </p>
          </div>

          {/* Live Operator Auto-Shift Indicator */}
          <div
            className={`inline-flex items-center gap-2.5 px-3.5 py-2 rounded-xl border transition-all duration-200 self-start sm:self-auto ${
              directDetectedMethod === 'EMOLA'
                ? 'bg-orange-500/10 border-orange-500/40 text-orange-600 dark:text-orange-400'
                : directDetectedMethod === 'MPESA'
                ? 'bg-red-500/10 border-red-500/40 text-red-600 dark:text-red-400'
                : 'bg-slate-100 dark:bg-[#0F0E14] border-slate-200 dark:border-[#1E1B26] text-slate-500 dark:text-[#94A3B8]'
            }`}
          >
            {directDetectedMethod ? (
              <>
                <div className="w-6 h-6 rounded-lg overflow-hidden bg-white border border-black/10 shrink-0">
                  <Image
                    src={directDetectedMethod === 'EMOLA' ? '/gateways/emola.png' : '/gateways/mpesa.png'}
                    alt={directDetectedMethod}
                    width={24}
                    height={24}
                    className="w-full h-full object-cover"
                  />
                </div>
                <span className="text-xs font-extrabold tracking-tight">
                  {directDetectedMethod === 'EMOLA' ? 'e-Mola Detetado (Movitel)' : 'M-Pesa Detetado (Vodacom)'}
                </span>
              </>
            ) : (
              <span className="text-xs font-semibold">84/85 M-Pesa • 86/87 e-Mola</span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          {/* Número (+258) */}
          <div className="md:col-span-4">
            <label htmlFor="direct-push-phone" className="block text-xs font-bold text-slate-700 dark:text-[#94A3B8] mb-1.5">
              Número de Telemóvel
            </label>
            <div className="flex items-center rounded-xl bg-slate-50 dark:bg-[#0F0E14] border border-slate-200 dark:border-[#1E1B26] focus-within:border-violet-500 overflow-hidden transition-colors">
              <span className="px-3 py-2.5 text-xs font-mono font-bold text-slate-500 border-r border-slate-200 dark:border-[#1E1B26] shrink-0">
                🇲🇿 +258
              </span>
              <input
                id="direct-push-phone"
                type="tel"
                inputMode="numeric"
                maxLength={9}
                placeholder="84 / 85 / 86 / 87 ..."
                value={directPhone}
                onChange={(e) => setDirectPhone(e.target.value.replace(/\D/g, '').slice(0, 9))}
                className="w-full px-3 py-2.5 bg-transparent text-sm font-mono font-bold text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
              />
            </div>
          </div>

          {/* Produto */}
          <div className="md:col-span-4">
            <label htmlFor="direct-push-product" className="block text-xs font-bold text-slate-700 dark:text-[#94A3B8] mb-1.5">
              Produto
            </label>
            <select
              id="direct-push-product"
              value={directProductId}
              onChange={(e) => {
                const pid = e.target.value;
                setDirectProductId(pid);
                const chosen = products.find((p) => p.id === pid);
                if (chosen) setDirectAmount(String(chosen.price));
              }}
              className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0F0E14] border border-slate-200 dark:border-[#1E1B26] text-xs font-semibold text-slate-900 dark:text-[#F8FAFC] focus:outline-none focus:border-violet-500"
            >
              {products.length === 0 ? (
                <option value="">Nenhum produto encontrado</option>
              ) : (
                products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.price} MTn)
                  </option>
                ))
              )}
            </select>
          </div>

          {/* Valor (MZN) */}
          <div className="md:col-span-2">
            <label htmlFor="direct-push-amount" className="block text-xs font-bold text-slate-700 dark:text-[#94A3B8] mb-1.5">
              Valor (MTn)
            </label>
            <input
              id="direct-push-amount"
              type="number"
              min="1"
              step="1"
              placeholder="Ex: 500"
              value={directAmount}
              onChange={(e) => setDirectAmount(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0F0E14] border border-slate-200 dark:border-[#1E1B26] text-sm font-mono font-bold text-slate-900 dark:text-white focus:outline-none focus:border-violet-500"
            />
          </div>

          {/* Botão Enviar Push */}
          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={directFeedback?.state === 'sending'}
              className="otter-keep-colors w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 disabled:opacity-60 text-white font-bold text-xs shadow-lg shadow-violet-600/25 active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center gap-2 h-[42px]"
            >
              {directFeedback?.state === 'sending' ? (
                <>
                  <span className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  <span>A enviar...</span>
                </>
              ) : (
                <span>Enviar Push</span>
              )}
            </button>
          </div>
        </div>

        {/* Nome opcional discreto */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <input
            type="text"
            value={directCustomerName}
            onChange={(e) => setDirectCustomerName(e.target.value)}
            placeholder="Nome do cliente (opcional, ex: João Manuel)"
            className="w-full sm:w-72 px-3 py-1.5 rounded-xl bg-slate-50/70 dark:bg-[#0F0E14]/70 border border-slate-200 dark:border-[#1E1B26] text-xs text-slate-800 dark:text-[#F8FAFC] placeholder:text-slate-400 focus:outline-none focus:border-violet-500"
          />
          {directFeedback && (
            <div
              className={`flex-1 px-3.5 py-2 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 ${
                directFeedback.state === 'approved'
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                  : directFeedback.state === 'error'
                  ? 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
                  : 'bg-violet-500/10 border-violet-500/30 text-violet-700 dark:text-violet-300'
              }`}
            >
              <span>{directFeedback.message}</span>
              {directFeedback.state === 'waiting_pin' && (directFeedback.secondsLeft || 0) > 0 && (
                <span className="font-mono font-bold shrink-0">{directFeedback.secondsLeft}s</span>
              )}
            </div>
          )}
        </div>
      </form>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="otter-widget-card rounded-2xl p-5 border border-slate-200 dark:border-[#1E1B26]">
          <span className="text-xs font-semibold text-slate-500 dark:text-[#94A3B8]">Pendentes Ativos (até 72h)</span>
          <p className="text-3xl font-black text-amber-500 mt-1 font-mono">{pendingCount}</p>
          <p className="text-[11px] text-slate-500 dark:text-[#64748B] mt-1">Push automático até o cliente pagar</p>
        </div>

        <div className="otter-widget-card rounded-2xl p-5 border border-slate-200 dark:border-[#1E1B26]">
          <span className="text-xs font-semibold text-slate-500 dark:text-[#94A3B8]">Expirados / Abandonados</span>
          <p className="text-3xl font-black text-rose-500 mt-1 font-mono">{lostCount}</p>
          <p className="text-[11px] text-slate-500 dark:text-[#64748B] mt-1">Não compraram • Push de 2 em 2 horas</p>
        </div>

        <div className="otter-widget-card rounded-2xl p-5 border border-slate-200 dark:border-[#1E1B26]">
          <span className="text-xs font-semibold text-slate-500 dark:text-[#94A3B8]">Valor Recuperável Total</span>
          <p className="text-3xl font-black text-emerald-600 dark:text-emerald-400 mt-1 font-mono">
            {formatMZN(recoverableValue)}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-[#64748B] mt-1">Soma dos pedidos sem pagamento</p>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* DUAS ABAS PRINCIPAIS: (1) PENDENTES & NÃO COMPRARAM  |  (2) AUTOMÁTICO */}
      {/* ===================================================================== */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-[#1E1B26] pb-3">
        <button
          type="button"
          onClick={() => setActiveTab('queue')}
          className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeTab === 'queue'
              ? 'bg-violet-600 text-white shadow-md shadow-violet-600/25'
              : 'bg-white dark:bg-[#121016] text-slate-600 dark:text-[#94A3B8] border border-slate-200 dark:border-[#1E1B26] hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <span>Pendentes &amp; Não Compraram</span>
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-black font-mono ${
              activeTab === 'queue'
                ? 'bg-white/20 text-white'
                : 'bg-slate-100 dark:bg-[#1E1B26] text-slate-700 dark:text-slate-300'
            }`}
          >
            {items.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('auto')}
          className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeTab === 'auto'
              ? 'bg-violet-600 text-white shadow-md shadow-violet-600/25'
              : 'bg-white dark:bg-[#121016] text-slate-600 dark:text-[#94A3B8] border border-slate-200 dark:border-[#1E1B26] hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <span>Push Automático</span>
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
              autoEnabled
                ? activeTab === 'auto'
                  ? 'bg-emerald-400/25 text-emerald-100'
                  : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                : activeTab === 'auto'
                ? 'bg-white/20 text-white'
                : 'bg-slate-100 dark:bg-[#1E1B26] text-slate-500 dark:text-slate-400'
            }`}
          >
            {autoEnabled ? 'ATIVO' : 'PAUSADO'}
          </span>
        </button>
      </div>

      {/* ===================================================================== */}
      {/* ABA 1: SOMENTE QUEM DEIXOU PENDENTE E NÃO COMPROU                     */}
      {/* ===================================================================== */}
      {activeTab === 'queue' && (
        <div className="space-y-4">
          {/* Filters Bar */}
          <div className="otter-widget-card rounded-2xl p-4 border border-slate-200 dark:border-[#1E1B26] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 flex-1">
              <input
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar cliente, telefone (84/85/86/87), produto ou ref..."
                className="w-full sm:w-80 px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-[#0F0E14] border border-slate-200 dark:border-[#1E1B26] text-xs text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 focus:outline-none focus:border-violet-500"
              />

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setCategoryFilter('ALL')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                    categoryFilter === 'ALL'
                      ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                      : 'bg-slate-100 dark:bg-[#0F0E14] text-slate-600 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Todos ({items.length})
                </button>
                <button
                  type="button"
                  onClick={() => setCategoryFilter('pending')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                    categoryFilter === 'pending'
                      ? 'bg-amber-500 text-white'
                      : 'bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20'
                  }`}
                >
                  Pendentes ({pendingCount})
                </button>
                <button
                  type="button"
                  onClick={() => setCategoryFilter('abandoned')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                    categoryFilter === 'abandoned'
                      ? 'bg-rose-500 text-white'
                      : 'bg-rose-500/10 text-rose-700 dark:text-rose-300 hover:bg-rose-500/20'
                  }`}
                >
                  Não Compraram ({lostCount})
                </button>
              </div>
            </div>

            <span className="text-xs text-slate-500 dark:text-[#94A3B8]">
              {filtered.length} {filtered.length === 1 ? 'cliente sem compra' : 'clientes sem compra'}
            </span>
          </div>

          {/* Candidate List */}
          {loading ? (
            <div className="otter-widget-card rounded-2xl p-12 text-center text-sm text-slate-500 dark:text-[#94A3B8] border border-slate-200 dark:border-[#1E1B26]">
              A carregar clientes com pagamento pendente ou não concluído...
            </div>
          ) : filtered.length === 0 ? (
            <div className="otter-widget-card rounded-2xl p-12 text-center border border-slate-200 dark:border-[#1E1B26] space-y-2">
              <p className="text-base font-bold text-slate-900 dark:text-[#F8FAFC]">
                Nenhum cliente pendente ou abandonado encontrado
              </p>
              <p className="text-xs text-slate-500 dark:text-[#94A3B8]">
                Quem já pagou o produto sai automaticamente desta lista. Use o disparo direto acima se quiser cobrar outro número.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3.5">
              {filtered.map((item) => {
                const st = pushState[item.id];
                const editedPhone = phoneEdits[item.id] ?? item.phoneNineDigits;
                const currentMethod = detectMethodFromDigits(editedPhone) || item.method;
                const waClean = editedPhone ? `258${editedPhone}` : item.customerPhone.replace(/\D/g, '');
                const waText = encodeURIComponent(
                  `Olá ${item.customerName}! Enviámos agora uma nova notificação de confirmação (PIN) para o seu ${
                    currentMethod === 'EMOLA' ? 'e-Mola' : 'M-Pesa'
                  } referente ao produto *${item.productName}* (${formatMZN(item.amount)}). Confira a tela do telemóvel para concluir!`
                );

                return (
                  <div
                    key={item.id}
                    className="otter-widget-card rounded-2xl p-4 sm:p-5 border border-slate-200 dark:border-[#1E1B26] space-y-3"
                  >
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                      {/* Left: Customer + Product */}
                      <div className="flex items-start gap-3.5 min-w-0">
                        <div className="w-12 h-12 rounded-xl bg-slate-100 dark:bg-[#0F0E14] border border-slate-200 dark:border-[#1E1B26] overflow-hidden shrink-0 flex items-center justify-center">
                          {item.productImageUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={item.productImageUrl}
                              alt={item.productName}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <span className="text-xs font-black text-violet-500">OTF</span>
                          )}
                        </div>

                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC] truncate">
                              {item.customerName}
                            </span>
                            <span className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#0F0E14] text-slate-600 dark:text-[#94A3B8] border border-slate-200 dark:border-[#1E1B26]">
                              {item.id}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                item.category === 'pending'
                                  ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/25'
                                  : 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/25'
                              }`}
                            >
                              {item.category === 'pending'
                                ? 'Pendente (até pagar)'
                                : item.status === 'EXPIRED'
                                ? 'Não Comprou • Expirado'
                                : item.status === 'CANCELLED'
                                ? 'Não Comprou • Cancelado'
                                : 'Não Comprou • Recusado'}
                            </span>
                            <PaymentMethodBadge method={currentMethod} size="sm" />
                          </div>

                          <div className="text-xs text-slate-600 dark:text-[#94A3B8] flex flex-wrap items-center gap-x-3 gap-y-1">
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              {item.productName}
                              {item.orderBumpTitle ? ` + ${item.orderBumpTitle}` : ''}
                            </span>
                            <span className="font-black text-emerald-600 dark:text-emerald-400 font-mono">
                              {formatMZN(item.amount)}
                            </span>
                            <span className="text-[11px]">
                              {formatMozTime(item.createdAt)}
                            </span>
                            {item.auto && (
                              <span
                                className={`inline-flex items-center gap-1.5 text-[10.5px] font-semibold px-2 py-0.5 rounded-md border ${
                                  item.auto.eligible
                                    ? 'bg-violet-500/10 border-violet-500/25 text-violet-600 dark:text-violet-300'
                                    : 'bg-slate-100 dark:bg-[#0F0E14] border-slate-200 dark:border-[#1E1B26] text-slate-500 dark:text-[#64748B]'
                                }`}
                              >
                                <span>
                                  {item.auto.eligible
                                    ? `Auto: ${formatNextDueLabel(item.auto.nextAt)} (${item.auto.count}x auto)`
                                    : item.auto.reason}
                                </span>
                                {item.auto.excluded && (
                                  <button
                                    type="button"
                                    onClick={() => void handleRestoreToAuto(item)}
                                    className="text-violet-600 dark:text-violet-400 hover:underline font-bold cursor-pointer"
                                  >
                                    Reativar
                                  </button>
                                )}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Right: Phone edit (auto-shifts M-Pesa / e-Mola) + Push trigger */}
                      <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
                        <div className="flex items-center rounded-xl bg-slate-50 dark:bg-[#0F0E14] border border-slate-200 dark:border-[#1E1B26] overflow-hidden">
                          <span className="px-2.5 py-2 text-[11px] font-mono font-bold text-slate-500 border-r border-slate-200 dark:border-[#1E1B26]">
                            +258
                          </span>
                          <input
                            type="tel"
                            aria-label={`Número de telefone de ${item.customerName}`}
                            maxLength={9}
                            value={editedPhone}
                            onChange={(e) => {
                              const v = e.target.value.replace(/\D/g, '').slice(0, 9);
                              setPhoneEdits((prev) => ({ ...prev, [item.id]: v }));
                            }}
                            className="w-24 px-2.5 py-2 bg-transparent text-xs font-mono font-bold text-slate-900 dark:text-white focus:outline-none"
                          />
                        </div>

                        <button
                          type="button"
                          disabled={st?.state === 'sending' || st?.state === 'approved'}
                          onClick={() => handleSendPush(item)}
                          className="otter-keep-colors inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 disabled:opacity-60 text-white font-bold text-xs shadow-md shadow-violet-600/20 active:scale-95 transition-all cursor-pointer whitespace-nowrap"
                        >
                          {st?.state === 'sending' ? (
                            <>
                              <span className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                              <span>A enviar Push...</span>
                            </>
                          ) : st?.state === 'waiting_pin' && (st.secondsLeft || 0) > 0 ? (
                            <span>Reenviar Push ({st.secondsLeft}s)</span>
                          ) : (
                            <span>Enviar Push USSD</span>
                          )}
                        </button>

                        {waClean && (
                          <a
                            href={`https://wa.me/${waClean}?text=${waText}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-3 py-2 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/25 text-emerald-600 dark:text-emerald-400 text-xs font-bold transition-colors whitespace-nowrap"
                            title="Avisar cliente no WhatsApp que o pop-up PIN foi enviado"
                          >
                            WhatsApp
                          </a>
                        )}
                      </div>
                    </div>

                    {/* Live Feedback Strip */}
                    {st && (
                      <div
                        className={`px-3.5 py-2.5 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 ${
                          st.state === 'approved'
                            ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                            : st.state === 'error'
                            ? 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
                            : 'bg-violet-500/10 border-violet-500/30 text-violet-700 dark:text-violet-300'
                        }`}
                      >
                        <span>{st.message}</span>
                        {st.state === 'waiting_pin' && (st.secondsLeft || 0) > 0 && (
                          <span className="font-mono font-bold shrink-0">{st.secondsLeft}s</span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* ABA 2: PUSH AUTOMÁTICO (LIGAR/DESLIGAR, REGRAS 2H / PENDENTES E LOG)  */}
      {/* ===================================================================== */}
      {activeTab === 'auto' && (
        <div className="space-y-5">
          {/* Master Control Banner */}
          <div className="otter-widget-card rounded-2xl p-5 sm:p-6 border border-slate-200 dark:border-[#1E1B26] space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2.5">
                  <span
                    className={`w-2.5 h-2.5 rounded-full ${
                      autoEnabled ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
                    }`}
                  />
                  <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-[#F8FAFC]">
                    Motor de Push USSD Automático
                  </h2>
                </div>
                <p className="text-xs text-slate-500 dark:text-[#94A3B8] max-w-2xl">
                  Ative ou desative com um clique. Por exemplo, se for domingo e não quiser enviar pushes automáticos para ninguém, basta desativar aqui e nada será disparado.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  disabled={savingAuto || !autoSettings}
                  onClick={() =>
                    updateAutoSettings(
                      { enabled: !autoEnabled },
                      !autoEnabled
                        ? 'Push automático ATIVADO com sucesso.'
                        : 'Push automático DESATIVADO.'
                    )
                  }
                  className={`px-4 py-2.5 rounded-xl text-xs font-black transition-all cursor-pointer disabled:opacity-60 ${
                    autoEnabled
                      ? 'bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-600 dark:text-rose-400'
                      : 'otter-keep-colors bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white shadow-md shadow-emerald-600/25'
                  }`}
                >
                  {autoEnabled ? 'Desativar Push Automático' : 'Ativar Push Automático'}
                </button>

                <button
                  type="button"
                  disabled={runningAutoNow || !autoEnabled}
                  onClick={handleRunAutoNow}
                  className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-[#0F0E14] hover:bg-slate-200 dark:hover:bg-[#1A1820] border border-slate-200 dark:border-[#1E1B26] text-xs font-bold text-slate-800 dark:text-[#F8FAFC] disabled:opacity-50 transition-all cursor-pointer"
                >
                  {runningAutoNow ? 'A executar...' : 'Executar Ciclo Agora'}
                </button>
              </div>
            </div>

            {autoNotice && (
              <div className="px-3.5 py-2.5 rounded-xl bg-violet-500/10 border border-violet-500/25 text-xs font-medium text-violet-700 dark:text-violet-300">
                {autoNotice}
              </div>
            )}

            {/* Status Metrics Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
              <div className="rounded-xl p-3 bg-slate-50 dark:bg-[#0F0E14] border border-slate-200 dark:border-[#1E1B26]">
                <span className="text-[11px] font-semibold text-slate-500 dark:text-[#94A3B8]">Estado Atual</span>
                <p className={`text-sm font-black mt-0.5 ${autoEnabled ? 'text-emerald-500' : 'text-slate-500'}`}>
                  {autoEnabled
                    ? autoData?.status.quietNow
                      ? 'Em Horário Silencioso'
                      : 'Ativo e a monitorizar'
                    : 'Desativado'}
                </p>
              </div>

              <div className="rounded-xl p-3 bg-slate-50 dark:bg-[#0F0E14] border border-slate-200 dark:border-[#1E1B26]">
                <span className="text-[11px] font-semibold text-slate-500 dark:text-[#94A3B8]">Último Ciclo</span>
                <p className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC] mt-0.5">
                  {formatMozTime(autoData?.status.lastRunAt)}
                </p>
              </div>

              <div className="rounded-xl p-3 bg-slate-50 dark:bg-[#0F0E14] border border-slate-200 dark:border-[#1E1B26]">
                <span className="text-[11px] font-semibold text-slate-500 dark:text-[#94A3B8]">Último Resultado</span>
                <p className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC] mt-0.5">
                  {autoData?.status.lastRun
                    ? autoData.status.lastRun.skipped
                      ? autoData.status.lastRun.skipped
                      : `${autoData.status.lastRun.pushed} enviados • ${autoData.status.lastRun.approved} pagos`
                    : 'Sem execuções ainda'}
                </p>
              </div>

              <div className="rounded-xl p-3 bg-slate-50 dark:bg-[#0F0E14] border border-slate-200 dark:border-[#1E1B26]">
                <span className="text-[11px] font-semibold text-slate-500 dark:text-[#94A3B8]">Agendador 24/7</span>
                <p className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC] mt-0.5">
                  {autoData?.status.lastCronAt
                    ? `Cron ativo (${formatMozTime(autoData.status.lastCronAt)})`
                    : autoData?.status.cronConfigured
                    ? 'Cron pronto'
                    : 'Ativo com painel aberto'}
                </p>
              </div>
            </div>
          </div>

          {/* Two Strategy Rules */}
          {autoSettings && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Rule 1: Pendentes até pagar */}
              <div className="otter-widget-card rounded-2xl p-5 border border-amber-500/25 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="inline-block px-2.5 py-0.5 rounded-full bg-amber-500/10 border border-amber-500/25 text-amber-600 dark:text-amber-400 text-[10px] font-bold uppercase">
                      Pendentes (até 72h)
                    </span>
                    <h3 className="text-base font-black text-slate-900 dark:text-[#F8FAFC] mt-2">
                      Push Automático Até Pagar
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-[#94A3B8] mt-1">
                      Para quem iniciou e deixou pendente: continua a disparar o pedido de PIN automaticamente até o cliente pagar.
                    </p>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={autoSettings.pendingEnabled}
                    disabled={savingAuto}
                    onClick={() => updateAutoSettings({ pendingEnabled: !autoSettings.pendingEnabled })}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                      autoSettings.pendingEnabled ? 'bg-amber-500' : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                        autoSettings.pendingEnabled ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-[#94A3B8] mb-1">
                      Intervalo entre pushes
                    </label>
                    <select
                      value={autoSettings.pendingIntervalMinutes}
                      disabled={savingAuto}
                      onChange={(e) =>
                        updateAutoSettings({ pendingIntervalMinutes: Number(e.target.value) })
                      }
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#0F0E14] border border-slate-200 dark:border-[#1E1B26] text-xs font-bold text-slate-900 dark:text-[#F8FAFC]"
                    >
                      <option value={15}>A cada 15 minutos</option>
                      <option value={30}>A cada 30 minutos</option>
                      <option value={60}>De 1 em 1 hora (Recomendado)</option>
                      <option value={120}>De 2 em 2 horas</option>
                      <option value={240}>De 4 em 4 horas</option>
                    </select>
                  </div>

                  <div className="rounded-xl p-2.5 bg-amber-500/5 border border-amber-500/20 flex flex-col justify-center">
                    <span className="text-[11px] font-bold text-amber-700 dark:text-amber-300">
                      {pendingCount} cliente(s) pendente(s)
                    </span>
                    <span className="text-[10.5px] text-slate-500 dark:text-[#94A3B8]">
                      Para automaticamente assim que aprovar
                    </span>
                  </div>
                </div>
              </div>

              {/* Rule 2: Não compraram -> 2 em 2 horas */}
              <div className="otter-widget-card rounded-2xl p-5 border border-rose-500/25 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="inline-block px-2.5 py-0.5 rounded-full bg-rose-500/10 border border-rose-500/25 text-rose-600 dark:text-rose-400 text-[10px] font-bold uppercase">
                      Não Compraram (Expirados / Abandonados)
                    </span>
                    <h3 className="text-base font-black text-slate-900 dark:text-[#F8FAFC] mt-2">
                      Push Automático de 2 em 2 Horas
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-[#94A3B8] mt-1">
                      Para quem não comprou (expirou, cancelou ou recusou): cria sessão nova e reenvia push automaticamente no intervalo definido.
                    </p>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={autoSettings.abandonedEnabled}
                    disabled={savingAuto}
                    onClick={() => updateAutoSettings({ abandonedEnabled: !autoSettings.abandonedEnabled })}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                      autoSettings.abandonedEnabled ? 'bg-rose-500' : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                        autoSettings.abandonedEnabled ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-[#94A3B8] mb-1">
                      Frequência de envio
                    </label>
                    <select
                      value={autoSettings.abandonedIntervalMinutes}
                      disabled={savingAuto}
                      onChange={(e) =>
                        updateAutoSettings({ abandonedIntervalMinutes: Number(e.target.value) })
                      }
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#0F0E14] border border-slate-200 dark:border-[#1E1B26] text-xs font-bold text-slate-900 dark:text-[#F8FAFC]"
                    >
                      <option value={60}>De 1 em 1 hora</option>
                      <option value={120}>De 2 em 2 horas (Recomendado)</option>
                      <option value={240}>De 4 em 4 horas</option>
                      <option value={360}>De 6 em 6 horas</option>
                      <option value={720}>De 12 em 12 horas</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-[#94A3B8] mb-1">
                      Janela de recuperação
                    </label>
                    <select
                      value={autoSettings.abandonedLookbackDays}
                      disabled={savingAuto}
                      onChange={(e) =>
                        updateAutoSettings({ abandonedLookbackDays: Number(e.target.value) })
                      }
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#0F0E14] border border-slate-200 dark:border-[#1E1B26] text-xs font-bold text-slate-900 dark:text-[#F8FAFC]"
                    >
                      <option value={3}>Últimos 3 dias</option>
                      <option value={7}>Últimos 7 dias (Recomendado)</option>
                      <option value={14}>Últimos 14 dias</option>
                      <option value={30}>Últimos 30 dias</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Protection Settings: Quiet Hours & Attempt Cap */}
          {autoSettings && (
            <div className="otter-widget-card rounded-2xl p-5 border border-slate-200 dark:border-[#1E1B26] grid grid-cols-1 md:grid-cols-3 gap-4 items-center">
              <div className="flex items-center justify-between gap-3 md:col-span-2">
                <div>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC]">
                    Horário Silencioso (Hora de Maputo)
                  </h4>
                  <p className="text-[11px] text-slate-500 dark:text-[#94A3B8]">
                    Evita enviar pop-up de PIN de madrugada enquanto os clientes estão a dormir.
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <select
                    aria-label="Início do horário silencioso"
                    value={autoSettings.quietStartHour}
                    disabled={savingAuto || !autoSettings.quietHoursEnabled}
                    onChange={(e) => updateAutoSettings({ quietStartHour: Number(e.target.value) })}
                    className="px-2.5 py-1.5 rounded-xl bg-slate-50 dark:bg-[#0F0E14] border border-slate-200 dark:border-[#1E1B26] text-xs font-mono font-bold text-slate-900 dark:text-white disabled:opacity-50"
                  >
                    {Array.from({ length: 24 }, (_, h) => (
                      <option key={h} value={h}>
                        {String(h).padStart(2, '0')}:00
                      </option>
                    ))}
                  </select>
                  <span className="text-xs text-slate-400">às</span>
                  <select
                    aria-label="Fim do horário silencioso"
                    value={autoSettings.quietEndHour}
                    disabled={savingAuto || !autoSettings.quietHoursEnabled}
                    onChange={(e) => updateAutoSettings({ quietEndHour: Number(e.target.value) })}
                    className="px-2.5 py-1.5 rounded-xl bg-slate-50 dark:bg-[#0F0E14] border border-slate-200 dark:border-[#1E1B26] text-xs font-mono font-bold text-slate-900 dark:text-white disabled:opacity-50"
                  >
                    {Array.from({ length: 24 }, (_, h) => (
                      <option key={h} value={h}>
                        {String(h).padStart(2, '0')}:00
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={autoSettings.quietHoursEnabled}
                    disabled={savingAuto}
                    onClick={() => updateAutoSettings({ quietHoursEnabled: !autoSettings.quietHoursEnabled })}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                      autoSettings.quietHoursEnabled ? 'bg-violet-600' : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                        autoSettings.quietHoursEnabled ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-[#94A3B8] mb-1">
                  Limite de pushes automáticos por pedido
                </label>
                <select
                  value={autoSettings.maxAttemptsPerOrder}
                  disabled={savingAuto}
                  onChange={(e) => updateAutoSettings({ maxAttemptsPerOrder: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#0F0E14] border border-slate-200 dark:border-[#1E1B26] text-xs font-bold text-slate-900 dark:text-[#F8FAFC]"
                >
                  <option value={0}>Sem limite (até o cliente pagar)</option>
                  <option value={3}>Máximo 3 envios</option>
                  <option value={5}>Máximo 5 envios</option>
                  <option value={10}>Máximo 10 envios</option>
                  <option value={20}>Máximo 20 envios</option>
                </select>
              </div>
            </div>
          )}

          {/* Upcoming Queue + Recent Auto Log */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Próximos Disparos */}
            <div className="otter-widget-card rounded-2xl p-5 border border-slate-200 dark:border-[#1E1B26] space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-black text-slate-900 dark:text-[#F8FAFC]">
                  Próximos Disparos na Fila
                </h3>
                <span className="text-[11px] font-semibold text-slate-500 dark:text-[#94A3B8]">
                  {upcomingAutoQueue.length} agendado(s)
                </span>
              </div>

              {upcomingAutoQueue.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-[#94A3B8] py-6 text-center">
                  {autoEnabled
                    ? 'Nenhum cliente elegível na fila neste momento.'
                    : 'Ative o Push Automático acima para ver os próximos disparos agendados.'}
                </p>
              ) : (
                <div className="space-y-2 max-h-[360px] overflow-y-auto pr-1">
                  {upcomingAutoQueue.map((item) => (
                    <div
                      key={item.id}
                      className="relative flex items-center justify-between gap-3 p-3 pr-9 rounded-xl bg-slate-50 dark:bg-[#0F0E14] border border-slate-200 dark:border-[#1E1B26]"
                    >
                      <button
                        type="button"
                        onClick={() => void handleExcludeFromAuto(item)}
                        aria-label={`Remover ${item.customerName} do push automático`}
                        title="Remover este cliente do push automático"
                        className="absolute top-1.5 right-1.5 w-5 h-5 rounded-md flex items-center justify-center text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer"
                      >
                        <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                        </svg>
                      </button>

                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC] truncate">
                            {item.customerName}
                          </span>
                          <span
                            className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                              item.category === 'pending'
                                ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                                : 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                            }`}
                          >
                            {item.category === 'pending' ? 'Pendente' : 'Não Comprou'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-[#94A3B8] mt-0.5 font-mono">
                          +258 {item.phoneNineDigits} • {formatMZN(item.amount)}
                        </p>
                      </div>

                      <div className="text-right shrink-0">
                        <span className="text-xs font-bold text-violet-600 dark:text-violet-400 block">
                          {formatNextDueLabel(item.auto?.nextAt)}
                        </span>
                        <span className="text-[10px] text-slate-400 font-mono">
                          {formatMozTime(item.auto?.nextAt)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Histórico de Disparos */}
            <div className="otter-widget-card rounded-2xl p-5 border border-slate-200 dark:border-[#1E1B26] space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-black text-slate-900 dark:text-[#F8FAFC]">
                  Histórico Recente de Pushes
                </h3>
                <span className="text-[11px] font-semibold text-slate-500 dark:text-[#94A3B8]">
                  Últimos {autoData?.log.length || 0}
                </span>
              </div>

              {!autoData?.log.length ? (
                <p className="text-xs text-slate-500 dark:text-[#94A3B8] py-6 text-center">
                  Ainda não existem registos de envios automáticos ou manuais nesta sessão.
                </p>
              ) : (
                <div className="space-y-2 max-h-[360px] overflow-y-auto pr-1">
                  {autoData.log.map((entry, idx) => (
                    <div
                      key={`${entry.at}-${entry.orderId}-${idx}`}
                      className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 dark:bg-[#0F0E14] border border-slate-200 dark:border-[#1E1B26]"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC] truncate">
                            {entry.customerName}
                          </span>
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-[#1E1B26] text-slate-600 dark:text-slate-300 uppercase">
                            {entry.source === 'auto' ? 'Auto' : 'Manual'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-[#94A3B8] mt-0.5 truncate">
                          {entry.phone || entry.orderId} • {formatMZN(entry.amount)}
                        </p>
                      </div>

                      <div className="text-right shrink-0">
                        <span
                          className={`text-[10.5px] font-bold px-2 py-0.5 rounded-full ${
                            entry.status === 'APPROVED'
                              ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                              : entry.status === 'ERROR'
                              ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                              : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {entry.status === 'APPROVED'
                            ? 'Pago!'
                            : entry.status === 'ERROR'
                            ? 'Erro'
                            : 'PIN Enviado'}
                        </span>
                        <span className="block text-[10px] text-slate-400 font-mono mt-0.5">
                          {formatMozTime(entry.at)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
