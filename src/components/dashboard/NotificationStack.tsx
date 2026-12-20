'use client';

import React, { useState, useEffect, useRef, useCallback, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { formatSaleNotificationMessage, SALE_NOTIFICATION_TITLE } from '@/lib/utils';

const subscribeNoop = () => () => {};

export interface NotifItem {
  id: string;
  title: string;
  message: string;
  amount?: number;
  customerName?: string;
  method?: string;
  kind?: string;
  icon?: string;
  ts: number;
}

declare global {
  interface Window {
    NotifStack?: {
      push: (n: {
        id?: string;
        title?: string;
        message?: string;
        amount?: number;
        customerName?: string;
        method?: string;
        kind?: string;
        icon?: string;
        ts?: number;
        openPanel?: boolean;
      }) => void;
      clear: () => void;
      open: () => void;
      close: () => void;
    };
  }
}

const STORAGE_KEY = 'notif_stack_v1';
const LEGACY_CLEARED_AT_KEY = 'notif_stack_cleared_at_v1';
const MAX_ITEMS = 100;
const CARD_H = 64; // altura compacta original
const GAP = 8;
const PEEK_VISIBLE = 3; // profundidade na visualização empilhada
const EXPANDED_TOP_PAD = 4;

function timeAgo(ts: number): string {
  const s = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (s < 60) return 'agora';
  if (s < 3600) return `${Math.floor(s / 60)}min`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

function makeFallbackId(ts: number, idx?: number): string {
  return `live-${ts}-${idx ?? Math.random().toString(36).slice(2, 7)}`;
}

function mapServerOrderToNotif(s: any, fallbackNow: number): NotifItem {
  const createdMs = s.createdAt ? new Date(s.createdAt).getTime() : NaN;
  const updatedMs = s.updatedAt ? new Date(s.updatedAt).getTime() : NaN;
  const effectiveTs = Number.isFinite(updatedMs)
    ? updatedMs
    : Number.isFinite(createdMs)
    ? createdMs
    : fallbackNow;
  return {
    id: String(s.id || makeFallbackId(effectiveTs)),
    title: SALE_NOTIFICATION_TITLE,
    message: formatSaleNotificationMessage(s.amount),
    amount: Number(s.amount) || 0,
    customerName: s.customerName || 'Cliente',
    method: s.transaction?.method || 'M-Pesa',
    icon: '/logo.png',
    ts: effectiveTs,
  };
}

function loadFromStorage(): NotifItem[] {
  try {
    try {
      localStorage.removeItem(LEGACY_CLEARED_AT_KEY);
    } catch {}
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    const fresh: NotifItem[] = [];
    raw.forEach((n: any, idx: number) => {
      if (!n || typeof n.ts !== 'number' || String(n.id || '').startsWith('seed-')) return;
      const id = String(n.id || makeFallbackId(n.ts, idx));
      if (seen.has(id)) return;
      seen.add(id);
      const isWithdrawalNotif =
        n.kind === 'WITHDRAWAL_AVAILABLE' || String(id).startsWith('withdrawal-');
      fresh.push({
        ...n,
        id,
        title: isWithdrawalNotif && n.title ? n.title : SALE_NOTIFICATION_TITLE,
        message: isWithdrawalNotif && n.message
          ? n.message
          : n.amount !== undefined
            ? formatSaleNotificationMessage(n.amount)
            : n.message || formatSaleNotificationMessage(0),
        icon: n.icon || '/logo.png',
        ts: n.ts,
      });
    });
    const sliced = fresh.slice(0, MAX_ITEMS);
    if (sliced.length !== raw.length) {
      saveToStorage(sliced);
    }
    return sliced;
  } catch {
    return [];
  }
}

function saveToStorage(list: NotifItem[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {}
}

export default function NotificationStack() {
  const [items, setItems] = useState<NotifItem[]>([]);
  const [panelOpen, setPanelOpen] = useState(false);
  const [rowOpen, setRowOpen] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>('light');
  const [enteringIds, setEnteringIds] = useState<Record<string, number>>({});
  const [bellPulseCount, setBellPulseCount] = useState(0);
  const [bellPulsing, setBellPulsing] = useState(false);
  const [, setTimeTick] = useState(0);
  const isClient = useSyncExternalStore(
    subscribeNoop,
    () => true,
    () => false
  );

  const widgetRef = useRef<HTMLDivElement>(null);
  const stackRef = useRef<HTMLDivElement>(null);
  const rowOpenRef = useRef(false);
  const initializedRef = useRef(false);
  const knownIdsRef = useRef<Set<string>>(new Set());
  const pingedIdsRef = useRef<Set<string>>(new Set());
  const recentLocalPushesRef = useRef<Map<string, NotifItem>>(new Map());
  const enterTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const bellTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    rowOpenRef.current = rowOpen;
  }, [rowOpen]);

  /* ── Limpeza de timers ao desmontar ── */
  useEffect(() => {
    const enterTimers = enterTimersRef.current;
    return () => {
      enterTimers.forEach((timer) => clearTimeout(timer));
      enterTimers.clear();
      if (bellTimerRef.current) clearTimeout(bellTimerRef.current);
    };
  }, []);

  /* ── Atualiza "agora / Xmin" em tempo real enquanto o painel está aberto ── */
  useEffect(() => {
    if (!panelOpen) return;
    const id = setInterval(() => setTimeTick((t) => t + 1), 30000);
    return () => clearInterval(id);
  }, [panelOpen]);

  /* ── Sincronização de tema (Dark / Light) ── */
  useEffect(() => {
    const readTheme = (): 'dark' | 'light' => {
      const docTheme = document.documentElement.getAttribute('data-theme') as 'dark' | 'light' | null;
      if (docTheme) return docTheme;
      const stored = localStorage.getItem('otterfy-theme') as 'dark' | 'light' | null;
      return stored || 'light';
    };

    const update = () => setTheme(readTheme());
    update();

    const obs = new MutationObserver(update);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    window.addEventListener('storage', update);
    window.addEventListener('themechange', update);

    return () => {
      obs.disconnect();
      window.removeEventListener('storage', update);
      window.removeEventListener('themechange', update);
    };
  }, []);

  const isLight = theme === 'light';

  /* ── Cálculo de altura da lista aberta a partir da viewport ── */
  const [viewportH, setViewportH] = useState<number>(800);
  const [panelTop, setPanelTop] = useState<number>(70);
  const [isAnimatingCollapse, setIsAnimatingCollapse] = useState(false);

  const computeHeight = useCallback((): number => {
    if (rowOpen) {
      const fullH = items.length * (CARD_H + GAP) + EXPANDED_TOP_PAD + 8;
      const available = viewportH - panelTop - 58;
      return Math.max(120, Math.min(fullH, available));
    }
    return items.length > 0 ? CARD_H + PEEK_VISIBLE * 10 + 18 : 0;
  }, [rowOpen, items.length, viewportH, panelTop]);

  const stackHeight = computeHeight();

  useEffect(() => {
    if (!isAnimatingCollapse) return;
    const timer = setTimeout(() => {
      setIsAnimatingCollapse(false);
    }, 450);
    return () => clearTimeout(timer);
  }, [isAnimatingCollapse]);

  const collapseRowSmoothly = useCallback(() => {
    if (!rowOpenRef.current) return;
    setIsAnimatingCollapse(true);
    if (stackRef.current && stackRef.current.scrollTop > 0) {
      try {
        stackRef.current.scrollTo({ top: 0, behavior: 'smooth' });
      } catch {
        stackRef.current.scrollTop = 0;
      }
    }
    setRowOpen(false);
  }, []);

  const closePanelSmoothly = useCallback(() => {
    if (rowOpenRef.current) {
      collapseRowSmoothly();
    }
    setPanelOpen(false);
  }, [collapseRowSmoothly]);

  /* ── Calcula a posição Y exata logo abaixo do header (cobre safe-area + barra dupla no mobile) ── */
  const computePanelTop = useCallback((): number => {
    if (typeof window === 'undefined') return 70;
    const headerEl = widgetRef.current?.closest('header');
    const isMobile = window.innerWidth < 768;
    const gap = isMobile ? 10 : 8;
    if (headerEl) {
      const rect = headerEl.getBoundingClientRect();
      if (rect.bottom > 0) {
        return Math.round(rect.bottom) + gap;
      }
    }
    if (widgetRef.current) {
      const rect = widgetRef.current.getBoundingClientRect();
      if (rect.bottom > 0) {
        return Math.round(rect.bottom) + (isMobile ? 16 : 14);
      }
    }
    return isMobile ? 134 : 70;
  }, []);

  /* ── Dispara animação iOS ao vivo para uma nova venda ── */
  const triggerLiveNotification = useCallback(
    (entry: NotifItem, openPanel = true) => {
      if (pingedIdsRef.current.has(entry.id)) {
        return;
      }

      pingedIdsRef.current.add(entry.id);
      knownIdsRef.current.add(entry.id);
      recentLocalPushesRef.current.set(entry.id, entry);

      // Remove referência local temporária depois de 30s (quando a BD já sincronizou)
      setTimeout(() => {
        recentLocalPushesRef.current.delete(entry.id);
      }, 30000);

      setItems((prev) => {
        const withoutDup = prev.filter((it) => it.id !== entry.id);
        const next = [entry, ...withoutDup].slice(0, MAX_ITEMS);
        saveToStorage(next);
        return next;
      });

      // Marca card recém-chegado para executar a animação iOS de entrada
      const animStamp = Date.now();
      setEnteringIds((prev) => ({ ...prev, [entry.id]: animStamp }));

      const existingTimer = enterTimersRef.current.get(entry.id);
      if (existingTimer) clearTimeout(existingTimer);
      const timer = setTimeout(() => {
        setEnteringIds((prev) => {
          if (!(entry.id in prev)) return prev;
          const next = { ...prev };
          delete next[entry.id];
          return next;
        });
        enterTimersRef.current.delete(entry.id);
      }, 950);
      enterTimersRef.current.set(entry.id, timer);

      // Pulso/badalada sutil no sino
      setBellPulseCount((c) => c + 1);
      setBellPulsing(true);
      if (bellTimerRef.current) clearTimeout(bellTimerRef.current);
      bellTimerRef.current = setTimeout(() => {
        setBellPulsing(false);
      }, 900);

      // Abre automaticamente o stack em row se estiver fechado (mantém rowOpen se já estiver aberto!)
      if (openPanel) {
        setPanelOpen(true);
      }

      // Se a lista completa estiver expandida e rolada para baixo, sobe suavemente para mostrar o novo ping
      if (rowOpenRef.current && stackRef.current && stackRef.current.scrollTop > 0) {
        try {
          stackRef.current.scrollTo({ top: 0, behavior: 'smooth' });
        } catch {
          stackRef.current.scrollTop = 0;
        }
      }
    },
    []
  );

  /* ── Reconciliação de lista vinda da API sem quebrar animações ao vivo ── */
  const syncServerList = useCallback(
    (rawList: any[], isInitialLoad: boolean) => {
      const now = Date.now();
      const serverMapped: NotifItem[] = rawList
        .filter((s: any) => s && (!s.status || s.status === 'APPROVED'))
        .map((s: any) => mapServerOrderToNotif(s, now));

      serverMapped.sort((a, b) => b.ts - a.ts);

      // Se já foi inicializado, detecta vendas aprovadas inéditas que ainda não pingaram
      const staggeredIds = new Set<string>();
      if (!isInitialLoad && initializedRef.current) {
        const unseen = serverMapped
          .filter((item) => !knownIdsRef.current.has(item.id) && !pingedIdsRef.current.has(item.id))
          .sort((a, b) => a.ts - b.ts); // mais antiga -> mais recente para empilhar na ordem real

        if (unseen.length > 0) {
          unseen.forEach((item, idx) => {
            const liveItem: NotifItem = {
              ...item,
              ts: Math.max(item.ts, Date.now() + idx),
            };
            if (idx === 0) {
              triggerLiveNotification(liveItem, true);
            } else {
              staggeredIds.add(item.id);
              setTimeout(() => triggerLiveNotification(liveItem, true), idx * 260);
            }
          });
        }
      }

      serverMapped.forEach((item) => knownIdsRef.current.add(item.id));
      if (isInitialLoad) {
        initializedRef.current = true;
      }

      setItems((prev) => {
        const serverById = new Map<string, NotifItem>();
        serverMapped.forEach((item) => {
          if (!staggeredIds.has(item.id)) {
            serverById.set(item.id, item);
          }
        });

        // Preserva notificações recém-empurradas ao vivo (ex: WebPush ou teste manual) enquanto ainda não vieram no fetch
        const pendingLive: NotifItem[] = [];
        recentLocalPushesRef.current.forEach((localItem, id) => {
          if (!serverById.has(id)) {
            pendingLive.push(localItem);
          }
        });

        // Preserva também notificações de saque disponível já recebidas
        const mergedMap = new Map<string, NotifItem>();
        pendingLive.forEach((it) => mergedMap.set(it.id, it));
        prev.forEach((it) => {
          if (it.kind === 'WITHDRAWAL_AVAILABLE' || it.id.startsWith('withdrawal-')) {
            if (!mergedMap.has(it.id)) {
              mergedMap.set(it.id, it);
            }
          }
        });
        serverById.forEach((it) => {
          // Mantém o timestamp local se acabou de pingar para evitar salto visual de tempo
          const prevMatch = prev.find((p) => p.id === it.id);
          if (prevMatch && pingedIdsRef.current.has(it.id)) {
            mergedMap.set(it.id, {
              ...it,
              ts: Math.max(it.ts, prevMatch.ts),
            });
          } else {
            mergedMap.set(it.id, it);
          }
        });

        const merged = Array.from(mergedMap.values())
          .sort((a, b) => b.ts - a.ts)
          .slice(0, MAX_ITEMS);

        saveToStorage(merged);
        return merged;
      });
    },
    [triggerLiveNotification]
  );

  /* ── Carregamento inicial e sincronização via orders_updated ── */
  useEffect(() => {
    let cancelled = false;

    async function fetchApprovedSales(isInitialLoad: boolean) {
      try {
        if (isInitialLoad) {
          const stored = loadFromStorage();
          if (stored.length > 0 && !cancelled) {
            stored.forEach((it) => knownIdsRef.current.add(it.id));
            setItems((prev) => (prev.length > 0 ? prev : stored));
          }
        }

        const res = await fetch('/api/payments?status=APPROVED&limit=100', {
          signal: AbortSignal.timeout(6000),
          cache: 'no-store',
        });
        if (res.ok && !cancelled) {
          const json = await res.json();
          const list = Array.isArray(json.data) ? json.data : [];
          syncServerList(list, isInitialLoad);
        } else if (isInitialLoad) {
          initializedRef.current = true;
        }
      } catch {
        if (isInitialLoad) {
          initializedRef.current = true;
        }
      }
    }

    const handleOrdersUpdated = (e: Event) => {
      const customEvt = e as CustomEvent;
      if (Array.isArray(customEvt.detail?.data)) {
        syncServerList(customEvt.detail.data, false);
      } else {
        void fetchApprovedSales(false);
      }
    };

    void fetchApprovedSales(true);
    window.addEventListener('orders_updated', handleOrdersUpdated);
    return () => {
      cancelled = true;
      window.removeEventListener('orders_updated', handleOrdersUpdated);
    };
  }, [syncServerList]);

  /* ── API pública window.NotifStack ── */
  useEffect(() => {
    window.NotifStack = {
      push(n) {
        const ts = typeof n.ts === 'number' && Number.isFinite(n.ts) ? n.ts : Date.now();
        const entry: NotifItem = {
          id: String(n.id || makeFallbackId(ts)),
          title: n.title || SALE_NOTIFICATION_TITLE,
          message: n.message || formatSaleNotificationMessage(n.amount),
          amount: n.amount,
          customerName: n.customerName,
          method: n.method,
          kind: (n as { kind?: string }).kind,
          icon: n.icon || '/logo.png',
          ts,
        };
        triggerLiveNotification(entry, n.openPanel !== false);
      },
      clear() {
        // Histórico permanente (até 100 vendas): limpeza manual desativada
      },
      open() {
        setPanelOpen(true);
        setRowOpen(false);
      },
      close() {
        closePanelSmoothly();
      },
    };
    return () => {
      delete window.NotifStack;
    };
  }, [triggerLiveNotification, closePanelSmoothly]);

  /* ── Recalcular posição vertical e altura no redimensionamento (NÃO fecha ao clicar fora — só fecha no sininho/botão fechar!) ── */
  useEffect(() => {
    const syncLayout = () => {
      setViewportH(window.innerHeight);
      setPanelTop(computePanelTop());
    };
    const raf = requestAnimationFrame(syncLayout);
    window.addEventListener('resize', syncLayout);
    window.addEventListener('orientationchange', syncLayout);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', syncLayout);
      window.removeEventListener('orientationchange', syncLayout);
    };
  }, [computePanelTop]);

  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      setPanelTop(computePanelTop());
    });
    return () => cancelAnimationFrame(raf);
  }, [panelOpen, rowOpen, items.length, computePanelTop]);

  return (
    <div ref={widgetRef} className="relative inline-flex flex-col items-end z-50">
      {/* ─ SINO ULTRA GLASS (Toggle abrir/fechar notificações) ─ */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          if (panelOpen) {
            closePanelSmoothly();
          } else {
            setPanelOpen(true);
          }
        }}
        aria-label="Notificações"
        aria-expanded={panelOpen}
        className={`relative w-9 h-9 rounded-xl border flex items-center justify-center transition-all cursor-pointer backdrop-blur-xl group ${
          panelOpen
            ? isLight
              ? 'bg-violet-50/90 border-violet-300/80 text-violet-700 shadow-[inset_0_1px_1px_rgba(255,255,255,0.95),0_2px_10px_rgba(124,58,237,0.14)]'
              : 'bg-violet-500/20 border-violet-400/40 text-violet-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.25),0_4px_18px_rgba(124,58,237,0.28)]'
            : isLight
            ? 'bg-white/70 hover:bg-white/90 border-white/80 text-slate-700 hover:text-slate-900 shadow-[inset_0_1px_1px_rgba(255,255,255,0.9),0_2px_8px_rgba(0,0,0,0.04)]'
            : 'bg-white/[0.08] hover:bg-white/[0.14] border-white/15 text-[#94A3B8] hover:text-[#F8FAFC] shadow-[inset_0_1px_0_rgba(255,255,255,0.2),0_4px_16px_rgba(0,0,0,0.3)]'
        }`}
        title={panelOpen ? 'Fechar notificações' : 'Notificações de vendas aprovadas'}
      >
        <svg
          key={bellPulseCount}
          className={`w-4 h-4 transition-colors ${
            bellPulsing ? 'otter-bell-ring ' : ''
          }${
            isLight
              ? 'text-slate-600 group-hover:text-violet-600'
              : 'text-violet-400 group-hover:text-violet-300'
          }`}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={1.85}
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M14.857 17.082a23.848 23.848 0 005.454-1.31A8.967 8.967 0 0118 9.75v-.7V9A6 6 0 006 9v.75a8.967 8.967 0 01-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 01-5.714 0m5.714 0a3 3 0 11-5.714 0"
          />
        </svg>
        {items.length > 0 && (
          <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-emerald-500 text-white text-[10px] font-black flex items-center justify-center shadow-lg shadow-emerald-500/30 leading-none">
            {bellPulsing && (
              <span className="absolute inset-0 rounded-full bg-emerald-400 animate-ping opacity-75 pointer-events-none" />
            )}
            <span className="relative">{items.length > 99 ? '99+' : items.length}</span>
          </span>
        )}
      </button>

      {/* ─ NOTIFICAÇÕES EM GLASS FLUTUANTE (ESTILO iOS STACKING AO VIVO, VIA PORTAL NO BODY) ─ */}
      {/* Renderizado via Portal em document.body para manter z-index acima de todos os widgets e preservar backdrop-filter blur real sem conflito com o header */}
      {isClient &&
        createPortal(
          <div
            aria-hidden={!panelOpen}
            className={`fixed left-0 right-0 mx-auto w-[calc(100vw-20px)] max-w-[360px] md:left-auto md:right-8 md:mx-0 md:w-[350px] md:max-w-[350px] origin-top md:origin-top-right ${
              panelOpen ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
            style={{
              top: `${panelTop}px`,
              zIndex: 90,
              opacity: panelOpen ? 1 : 0,
              transform: panelOpen ? 'translate3d(0, 0, 0) scale(1)' : 'translate3d(0, -10px, 0) scale(0.97)',
              visibility: panelOpen ? 'visible' : 'hidden',
              transition: panelOpen
                ? 'opacity 260ms cubic-bezier(0.22, 1, 0.36, 1), transform 340ms cubic-bezier(0.22, 1, 0.36, 1), visibility 0s linear 0s'
                : 'opacity 240ms cubic-bezier(0.22, 1, 0.36, 1), transform 280ms cubic-bezier(0.22, 1, 0.36, 1), visibility 0s linear 280ms',
              willChange: 'opacity, transform',
            }}
          >
            {/* Barra superior flutuante leve */}
            <div className="flex items-center justify-between gap-2 px-3 py-1 mb-2">
              <span
                className={`text-[11.5px] font-semibold px-2.5 py-0.5 rounded-full border backdrop-blur-xl ${
                  isLight
                    ? 'bg-white/85 border-slate-200/80 text-slate-600 shadow-sm'
                    : 'bg-[#120F1E]/85 border-white/15 text-slate-300 shadow-sm'
                }`}
              >
                {items.length} {items.length === 1 ? 'venda aprovada' : 'vendas aprovadas'}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    closePanelSmoothly();
                  }}
                  aria-label="Fechar notificações"
                  title="Fechar notificações"
                  className={`w-6 h-6 rounded-full border backdrop-blur-xl flex items-center justify-center transition-colors cursor-pointer ${
                    isLight
                      ? 'bg-white/85 hover:bg-white border-slate-200/80 text-slate-600 hover:text-slate-900 shadow-sm'
                      : 'bg-[#120F1E]/85 hover:bg-[#1B1630]/95 border-white/15 text-slate-300 hover:text-white'
                  }`}
                >
                  <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.4}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            </div>

            {/* Estado vazio */}
            {items.length === 0 ? (
              <div
                style={{
                  backdropFilter: 'blur(28px) saturate(165%)',
                  WebkitBackdropFilter: 'blur(28px) saturate(165%)',
                }}
                className={`py-8 text-center text-xs font-medium rounded-2xl border ${
                  isLight
                    ? 'bg-white/85 border-slate-200/80 text-slate-600 shadow-[0_8px_24px_rgba(0,0,0,0.08),inset_0_1px_1px_rgba(255,255,255,0.95)]'
                    : 'bg-[#120F1E]/82 border-white/15 text-[#94A3B8] shadow-[0_12px_32px_rgba(0,0,0,0.55),inset_0_1px_1px_rgba(255,255,255,0.16)]'
                }`}
              >
                Sem notificações recentes
              </div>
            ) : (
              /* Container da pilha: transição suave tanto ao abrir quanto ao retrair */
              <div
                ref={stackRef}
                onClick={(e) => {
                  e.stopPropagation();
                  if (!rowOpen) {
                    setIsAnimatingCollapse(false);
                    setRowOpen(true);
                  }
                }}
                style={{
                  height: `${stackHeight}px`,
                  transition: 'height 0.42s cubic-bezier(0.22, 1, 0.36, 1)',
                  scrollbarWidth: 'none',
                }}
                className={`relative ${
                  rowOpen
                    ? 'otter-rubber-scroll overflow-y-auto overflow-x-hidden cursor-default'
                    : isAnimatingCollapse
                    ? 'overflow-hidden cursor-pointer'
                    : 'overflow-visible cursor-pointer'
                } [&::-webkit-scrollbar]:hidden`}
              >
                {items.map((n, i) => {
                  const zIdx = items.length - i;
                  let tx: string;
                  let op: number;
                  const isBehind = !rowOpen && i > 0;
                  const isEntering = Boolean(enteringIds[n.id]);
                  const useBlur = rowOpen || i < PEEK_VISIBLE + 1;

                  if (rowOpen) {
                    tx = `translate3d(0, ${EXPANDED_TOP_PAD + i * (CARD_H + GAP)}px, 0) scale(1)`;
                    op = 1;
                  } else if (i < PEEK_VISIBLE) {
                    tx = `translate3d(0, ${i * 10}px, 0) scale(${1 - i * 0.045})`;
                    op = 1 - i * 0.28;
                  } else {
                    tx = `translate3d(0, ${PEEK_VISIBLE * 10}px, 0) scale(${1 - PEEK_VISIBLE * 0.045})`;
                    op = 0;
                  }

                  return (
                    <div
                      key={n.id}
                      onClick={(e) => {
                        if (rowOpen && i === 0) {
                          e.stopPropagation();
                          collapseRowSmoothly();
                        }
                      }}
                      style={{
                        transform: tx,
                        opacity: op,
                        zIndex: zIdx,
                        height: `${CARD_H}px`,
                        pointerEvents: !rowOpen && i >= PEEK_VISIBLE ? 'none' : 'auto',
                        willChange: 'transform, opacity',
                        transition:
                          'transform 0.42s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.30s cubic-bezier(0.22, 1, 0.36, 1)',
                      }}
                      className={`absolute inset-x-2.5 top-0 ${
                        rowOpen && i === 0 ? 'cursor-pointer' : ''
                      }`}
                    >
                      {/* Superfície interna do card: vidro fosco blur forte para bloquear conteúdo atrás */}
                      <div
                        style={
                          useBlur
                            ? {
                                backdropFilter: 'blur(28px) saturate(165%)',
                                WebkitBackdropFilter: 'blur(28px) saturate(165%)',
                              }
                            : undefined
                        }
                        className={`w-full h-full rounded-2xl px-3 py-2.5 flex items-center gap-3 border transition-shadow duration-500 ${
                          isEntering
                            ? rowOpen
                              ? 'otter-ios-notif-enter-expanded '
                              : 'otter-ios-notif-enter '
                            : ''
                        }${
                          isLight
                            ? isEntering
                              ? 'bg-white/90 border-emerald-400/70 text-slate-900 shadow-[0_10px_28px_-4px_rgba(16,185,129,0.24),inset_0_1px_1px_rgba(255,255,255,0.95)]'
                              : 'bg-white/85 border-slate-200/80 text-slate-900 shadow-[0_10px_26px_-4px_rgba(15,23,42,0.12),inset_0_1px_1px_rgba(255,255,255,0.95)]'
                            : isEntering
                            ? 'bg-[#171229]/90 border-emerald-400/60 text-[#F8FAFC] shadow-[0_12px_32px_-4px_rgba(16,185,129,0.32),inset_0_1px_1px_rgba(255,255,255,0.22)]'
                            : 'bg-[#120F1E]/82 border-white/15 text-[#F8FAFC] shadow-[0_12px_28px_-4px_rgba(0,0,0,0.55),inset_0_1px_1px_rgba(255,255,255,0.16)]'
                        }`}
                      >
                        {/* Conteúdo com opacidade 0 nos cards de trás na fileira para evitar texto fantasma */}
                        <div
                          className={`w-full h-full flex items-center gap-3 transition-opacity duration-200 ${
                            isBehind ? 'opacity-0' : 'opacity-100'
                          }`}
                        >
                          {/* Logo Otterfy Oficial */}
                          <div
                            className={`w-[36px] h-[36px] rounded-xl flex items-center justify-center shrink-0 p-1 shadow-sm backdrop-blur-md ${
                              isLight
                                ? 'bg-violet-50/90 border border-violet-200/70'
                                : 'bg-violet-950/60 border border-violet-400/25'
                            }`}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src="/logo.png"
                              alt="Otterfy"
                              className="w-full h-full object-contain"
                            />
                          </div>

                          {/* Dados da notificação */}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className={`text-[12.5px] font-bold truncate ${
                                  isLight ? 'text-slate-900' : 'text-[#F8FAFC]'
                                }`}
                              >
                                {n.title}
                              </span>
                              <span className="text-[10px] font-semibold shrink-0 text-slate-400">
                                {timeAgo(n.ts)}
                              </span>
                            </div>
                            <p
                              className={`text-[11px] font-medium mt-0.5 ${
                                rowOpen ? 'whitespace-normal' : 'truncate'
                              } ${isLight ? 'text-slate-600' : 'text-slate-300'}`}
                            >
                              {n.message}
                            </p>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>,
          document.body
        )}
    </div>
  );
}
