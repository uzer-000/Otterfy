'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { formatMZN } from '@/lib/utils';
import PaymentMethodBadge from '@/components/ui/PaymentMethodBadge';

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
  method: 'MPESA' | 'EMOLA';
  hasOrderBump?: boolean;
  orderBumpTitle?: string | null;
  zenofyCheckoutUrl?: string | null;
  createdAt: string;
}

interface PushFeedback {
  state: 'sending' | 'waiting_pin' | 'approved' | 'error';
  message: string;
  secondsLeft?: number;
}

export default function UssdPushToolPage() {
  const [items, setItems] = useState<UssdCandidate[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PENDING' | 'LOST'>('ALL');
  const [methodFilter, setMethodFilter] = useState<'ALL' | 'MPESA' | 'EMOLA'>('ALL');

  const [phoneEdits, setPhoneEdits] = useState<Record<string, string>>({});
  const [methodEdits, setMethodEdits] = useState<Record<string, 'MPESA' | 'EMOLA'>>({});
  const [pushState, setPushState] = useState<Record<string, PushFeedback>>({});

  const fetchCandidates = useCallback(async () => {
    try {
      const res = await fetch('/api/tools/ussd-push', { cache: 'no-store' });
      if (res.ok) {
        const json = await res.json();
        return Array.isArray(json.items) ? (json.items as UssdCandidate[]) : [];
      }
    } catch (err) {
      console.error('Erro ao carregar clientes para Push USSD:', err);
    }
    return null;
  }, []);

  const loadCandidates = useCallback(async () => {
    setLoading(true);
    const list = await fetchCandidates();
    if (list) setItems(list);
    setLoading(false);
  }, [fetchCandidates]);

  useEffect(() => {
    let active = true;
    fetchCandidates().then((list) => {
      if (!active) return;
      if (list) setItems(list);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [fetchCandidates]);

  // Countdown tick and live polling for any order currently awaiting customer PIN
  useEffect(() => {
    const waitingIds = Object.entries(pushState)
      .filter(([, st]) => st.state === 'waiting_pin' && (st.secondsLeft || 0) > 0)
      .map(([id]) => id);

    if (waitingIds.length === 0) return;

    const timer = setInterval(() => {
      setPushState((prev) => {
        const next = { ...prev };
        for (const id of waitingIds) {
          const cur = next[id];
          if (!cur || cur.state !== 'waiting_pin') continue;
          const left = (cur.secondsLeft || 1) - 1;
          next[id] =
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
      for (const id of waitingIds) {
        try {
          const r = await fetch(`/api/checkout/status?ref=${encodeURIComponent(id)}`, {
            cache: 'no-store',
          });
          if (!r.ok) continue;
          const data = await r.json();
          if (data.status === 'APPROVED') {
            setPushState((prev) => ({
              ...prev,
              [id]: {
                state: 'approved',
                message: 'PIN confirmado! Venda aprovada com sucesso.',
              },
            }));
            window.dispatchEvent(new CustomEvent('orders_updated'));
            setTimeout(() => {
              loadCandidates();
            }, 1500);
          }
        } catch {}
      }
    }, 3000);

    return () => {
      clearInterval(timer);
      clearInterval(poller);
    };
  }, [pushState, loadCandidates]);

  const handleSendPush = async (item: UssdCandidate) => {
    const editedPhone = phoneEdits[item.id] ?? item.phoneNineDigits;
    const resolvedMethod =
      methodEdits[item.id] ??
      (editedPhone.startsWith('86') || editedPhone.startsWith('87')
        ? 'EMOLA'
        : editedPhone.startsWith('84') || editedPhone.startsWith('85')
        ? 'MPESA'
        : item.method);

    setPushState((prev) => ({
      ...prev,
      [item.id]: {
        state: 'sending',
        message: `A enviar pop-up USSD (${resolvedMethod}) para o telemóvel do cliente...`,
      },
    }));

    try {
      const res = await fetch('/api/tools/ussd-push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: item.id,
          phone: editedPhone,
          method: resolvedMethod,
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
        setTimeout(() => loadCandidates(), 1500);
        return;
      }

      setPushState((prev) => ({
        ...prev,
        [item.id]: {
          state: 'waiting_pin',
          secondsLeft: 60,
          message:
            data.message ||
            `Push ${resolvedMethod} enviado para +258 ${editedPhone}! A aguardar inserção do PIN...`,
        },
      }));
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
      if (statusFilter === 'PENDING' && item.status !== 'PENDING') return false;
      if (statusFilter === 'LOST' && item.status === 'PENDING') return false;
      const activeMethod = methodEdits[item.id] ?? item.method;
      if (methodFilter !== 'ALL' && activeMethod !== methodFilter) return false;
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
  }, [items, statusFilter, methodFilter, searchTerm, methodEdits]);

  const pendingCount = items.filter((i) => i.status === 'PENDING').length;
  const lostCount = items.filter((i) => i.status !== 'PENDING').length;
  const recoverableValue = items.reduce((s, i) => s + i.amount, 0);

  return (
    <div className="w-full max-w-[1600px] mx-auto space-y-6 pb-16">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-violet-600/10 border border-violet-500/25 text-violet-600 dark:text-violet-400 text-[11px] font-bold uppercase tracking-wider mb-2">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            Ferramentas • Cobrança Direta STK Push
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900 dark:text-[#F8FAFC] tracking-tight">
            Push USSD (M-Pesa & e-Mola)
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-[#94A3B8] mt-1 max-w-2xl">
            Dispare a notificação de PIN diretamente no telemóvel dos clientes que deixaram o pedido no carrinho ou esqueceram de confirmar — sem precisar mandar link novo.
          </p>
        </div>

        <button
          type="button"
          onClick={loadCandidates}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white dark:bg-[#121016] hover:bg-slate-50 dark:hover:bg-[#1A1820] border border-slate-200 dark:border-[#1E1B26] text-xs font-bold text-slate-700 dark:text-[#F8FAFC] transition-all cursor-pointer self-start md:self-auto shadow-sm"
        >
          <svg className={`w-4 h-4 ${loading ? 'animate-spin text-violet-500' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99" />
          </svg>
          <span>Atualizar Carrinhos</span>
        </button>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="otter-widget-card rounded-2xl p-5 border border-slate-200 dark:border-[#1E1B26]">
          <span className="text-xs font-semibold text-slate-500 dark:text-[#94A3B8]">Pendentes Ativos (até 72h)</span>
          <p className="text-3xl font-black text-amber-500 mt-1 font-mono">{pendingCount}</p>
          <p className="text-[11px] text-slate-500 dark:text-[#64748B] mt-1">Prontos para receber push imediato</p>
        </div>

        <div className="otter-widget-card rounded-2xl p-5 border border-slate-200 dark:border-[#1E1B26]">
          <span className="text-xs font-semibold text-slate-500 dark:text-[#94A3B8]">Expirados / Abandonados</span>
          <p className="text-3xl font-black text-rose-500 mt-1 font-mono">{lostCount}</p>
          <p className="text-[11px] text-slate-500 dark:text-[#64748B] mt-1">Recria sessão automaticamente ao disparar</p>
        </div>

        <div className="otter-widget-card rounded-2xl p-5 border border-slate-200 dark:border-[#1E1B26]">
          <span className="text-xs font-semibold text-slate-500 dark:text-[#94A3B8]">Valor Recuperável Total</span>
          <p className="text-3xl font-black text-emerald-600 dark:text-emerald-400 mt-1 font-mono">
            {formatMZN(recoverableValue)}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-[#64748B] mt-1">Soma dos pedidos elegíveis</p>
        </div>
      </div>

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

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | 'PENDING' | 'LOST')}
            className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#0F0E14] border border-slate-200 dark:border-[#1E1B26] text-xs font-semibold text-slate-800 dark:text-[#F8FAFC] focus:outline-none focus:border-violet-500"
          >
            <option value="ALL">Todos os Carrinhos ({items.length})</option>
            <option value="PENDING">Pendentes ({pendingCount})</option>
            <option value="LOST">Expirados / Perdidos ({lostCount})</option>
          </select>

          <select
            value={methodFilter}
            onChange={(e) => setMethodFilter(e.target.value as 'ALL' | 'MPESA' | 'EMOLA')}
            className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#0F0E14] border border-slate-200 dark:border-[#1E1B26] text-xs font-semibold text-slate-800 dark:text-[#F8FAFC] focus:outline-none focus:border-violet-500"
          >
            <option value="ALL">Todas Carteiras</option>
            <option value="MPESA">M-Pesa</option>
            <option value="EMOLA">e-Mola</option>
          </select>
        </div>

        <span className="text-xs text-slate-500 dark:text-[#94A3B8]">
          {filtered.length} {filtered.length === 1 ? 'cliente encontrado' : 'clientes encontrados'}
        </span>
      </div>

      {/* Candidate List */}
      {loading ? (
        <div className="otter-widget-card rounded-2xl p-12 text-center text-sm text-slate-500 dark:text-[#94A3B8] border border-slate-200 dark:border-[#1E1B26]">
          A carregar clientes com pagamento pendente ou abandonado...
        </div>
      ) : filtered.length === 0 ? (
        <div className="otter-widget-card rounded-2xl p-12 text-center border border-slate-200 dark:border-[#1E1B26] space-y-2">
          <p className="text-base font-bold text-slate-900 dark:text-[#F8FAFC]">
            Nenhum carrinho pendente ou abandonado encontrado
          </p>
          <p className="text-xs text-slate-500 dark:text-[#94A3B8]">
            Assim que algum cliente preencher o checkout e não confirmar o PIN, ele aparecerá aqui pronto para receber um novo Push USSD.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5">
          {filtered.map((item) => {
            const st = pushState[item.id];
            const editedPhone = phoneEdits[item.id] ?? item.phoneNineDigits;
            const currentMethod = methodEdits[item.id] ?? item.method;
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
                            item.status === 'PENDING'
                              ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/25'
                              : 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/25'
                          }`}
                        >
                          {item.status === 'PENDING'
                            ? 'Pendente'
                            : item.status === 'EXPIRED'
                            ? 'Expirado'
                            : item.status === 'CANCELLED'
                            ? 'Cancelado'
                            : 'Recusado'}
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
                          {new Date(item.createdAt).toLocaleString('pt-MZ', {
                            timeZone: 'Africa/Maputo',
                            day: '2-digit',
                            month: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Right: Phone edit + Method + Push trigger */}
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
                          if (v.startsWith('86') || v.startsWith('87')) {
                            setMethodEdits((prev) => ({ ...prev, [item.id]: 'EMOLA' }));
                          } else if (v.startsWith('84') || v.startsWith('85')) {
                            setMethodEdits((prev) => ({ ...prev, [item.id]: 'MPESA' }));
                          }
                        }}
                        className="w-24 px-2.5 py-2 bg-transparent text-xs font-mono font-bold text-slate-900 dark:text-white focus:outline-none"
                      />
                    </div>

                    <select
                      aria-label={`Método de pagamento de ${item.customerName}`}
                      value={currentMethod}
                      onChange={(e) =>
                        setMethodEdits((prev) => ({
                          ...prev,
                          [item.id]: e.target.value as 'MPESA' | 'EMOLA',
                        }))
                      }
                      className="px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-[#0F0E14] border border-slate-200 dark:border-[#1E1B26] text-xs font-bold text-slate-800 dark:text-white focus:outline-none"
                    >
                      <option value="MPESA">M-Pesa</option>
                      <option value="EMOLA">e-Mola</option>
                    </select>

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
  );
}
