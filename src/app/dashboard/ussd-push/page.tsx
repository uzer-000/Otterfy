'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import Image from 'next/image';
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

function detectMethodFromDigits(digits: string): 'MPESA' | 'EMOLA' | null {
  if (digits.startsWith('86') || digits.startsWith('87')) return 'EMOLA';
  if (digits.startsWith('84') || digits.startsWith('85')) return 'MPESA';
  return null;
}

export default function UssdPushToolPage() {
  const [items, setItems] = useState<UssdCandidate[]>([]);
  const [products, setProducts] = useState<CatalogProductOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PENDING' | 'LOST'>('ALL');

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
    const data = await fetchCandidates();
    if (data) applyFetched(data);
    setLoading(false);
  }, [fetchCandidates, applyFetched]);

  useEffect(() => {
    let active = true;
    fetchCandidates().then((data) => {
      if (!active) return;
      if (data) applyFetched(data);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [fetchCandidates, applyFetched]);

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
  }, [pushState, directPushKey, loadCandidates]);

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
        setTimeout(() => loadCandidates(), 1200);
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
            `Push ${autoMethod === 'EMOLA' ? 'e-Mola' : 'M-Pesa'} enviado para +258 ${editedPhone}! A aguardar inserção do PIN...`,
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
  }, [items, statusFilter, searchTerm]);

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
            Dispare a notificação de PIN diretamente no telemóvel para qualquer número ou para pedidos no carrinho (mesmo expirados) sem precisar enviar link novo.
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
          <p className="text-[11px] text-slate-500 dark:text-[#64748B] mt-1">Prontos para receber push imediato</p>
        </div>

        <div className="otter-widget-card rounded-2xl p-5 border border-slate-200 dark:border-[#1E1B26]">
          <span className="text-xs font-semibold text-slate-500 dark:text-[#94A3B8]">Expirados / Abandonados</span>
          <p className="text-3xl font-black text-rose-500 mt-1 font-mono">{lostCount}</p>
          <p className="text-[11px] text-slate-500 dark:text-[#64748B] mt-1">Cria nova sessão e dispara na hora</p>
        </div>

        <div className="otter-widget-card rounded-2xl p-5 border border-slate-200 dark:border-[#1E1B26]">
          <span className="text-xs font-semibold text-slate-500 dark:text-[#94A3B8]">Valor Recuperável Total</span>
          <p className="text-3xl font-black text-emerald-600 dark:text-emerald-400 mt-1 font-mono">
            {formatMZN(recoverableValue)}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-[#64748B] mt-1">Soma dos pedidos no carrinho</p>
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
            Nenhum carrinho encontrado
          </p>
          <p className="text-xs text-slate-500 dark:text-[#94A3B8]">
            Use o disparo direto acima ou aguarde novos pedidos iniciados no checkout.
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
  );
}
