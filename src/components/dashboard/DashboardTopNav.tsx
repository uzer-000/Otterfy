'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import AwardsModal from './AwardsModal';
import NotificationStack from './NotificationStack';
import OtterTooltip from '@/components/ui/OtterTooltip';
import { applyThemeInstant } from '@/lib/theme';
import {
  formatMZN,
  formatProgressPercent,
  getProgressBarWidth,
  formatSaleNotificationMessage,
  formatWithdrawalNotificationMessage,
  SALE_NOTIFICATION_TITLE,
  WITHDRAWAL_NOTIFICATION_TITLE,
} from '@/lib/utils';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export default function DashboardTopNav({ isAdmin = false }: { isAdmin?: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const [theme, setTheme] = useState<'dark' | 'light'>('light');
  const [awardsModalOpen, setAwardsModalOpen] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [approvedOrders, setApprovedOrders] = useState<any[]>([]);
  const [totalRevenue, setTotalRevenue] = useState<number>(0);

  useEffect(() => {
    try {
      const cachedRev = Number(localStorage.getItem('otterfy_cached_total_revenue'));
      if (!isNaN(cachedRev) && cachedRev > 0) {
        setTotalRevenue((prev) => (prev === 0 ? cachedRev : prev));
      }
    } catch {}
  }, []);
  const [profileAvatar, setProfileAvatar] = useState<string>('');
  const [isSyncingAvatar, setIsSyncingAvatar] = useState(false);
  const topNavFileInputRef = useRef<HTMLInputElement | null>(null);

  const handleQuickAvatarUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !file.type.startsWith('image/')) return;

    setIsSyncingAvatar(true);
    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = async () => {
        try {
          const canvas = document.createElement('canvas');
          const maxDim = 400;
          let width = img.width;
          let height = img.height;
          if (width > height) {
            if (width > maxDim) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            }
          } else {
            if (height > maxDim) {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(img, 0, 0, width, height);
            const compressed = canvas.toDataURL('image/jpeg', 0.88);
            setProfileAvatar(compressed);
            localStorage.setItem('otterfy_profile_avatar', compressed);

            await fetch('/api/user/profile', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ avatarImage: compressed }),
            });

            window.dispatchEvent(new Event('profile_updated'));
            window.dispatchEvent(new Event('storage'));
          }
        } catch {
          // ignore
        } finally {
          setIsSyncingAvatar(false);
        }
      };
      img.src = event.target?.result as string;
    };
    reader.readAsDataURL(file);
  };

  // Synchronize avatar from localStorage & Cloud Database (Cross-device sync)
  useEffect(() => {
    const updateAvatarFromStorage = () => {
      const saved = localStorage.getItem('otterfy_profile_avatar');
      if (saved) setProfileAvatar(saved);
    };
    updateAvatarFromStorage();

    // Fetch from API to ensure cross-device persistence (e.g. updated on Mobile, viewed on PC)
    const syncProfileFromCloud = () => {
      fetch('/api/user/profile', { cache: 'no-store' })
        .then((r) => r.json())
        .then((d) => {
          const avatar =
            d.avatarImage !== undefined
              ? d.avatarImage
              : d.profile?.avatarImage !== undefined
              ? d.profile.avatarImage
              : d.user?.avatarImage;
          if (avatar && typeof avatar === 'string' && avatar.length > 10) {
            setProfileAvatar(avatar);
            localStorage.setItem('otterfy_profile_avatar', avatar);
          } else {
            const localSaved = localStorage.getItem('otterfy_profile_avatar');
            if (localSaved && localSaved.length > 10) {
              // Auto-push local device avatar to Cloud DB so PC & Mobile stay 100% synced
              setProfileAvatar(localSaved);
              fetch('/api/user/profile', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ avatarImage: localSaved }),
              }).catch(() => {});
            } else {
              setProfileAvatar('');
            }
          }
        })
        .catch(() => {});
    };

    // Initial sync once on mount; dynamic changes update via local events
    syncProfileFromCloud();

    window.addEventListener('profile_updated', updateAvatarFromStorage);
    window.addEventListener('storage', updateAvatarFromStorage);

    return () => {
      window.removeEventListener('profile_updated', updateAvatarFromStorage);
      window.removeEventListener('storage', updateAvatarFromStorage);
    };
  }, []);

  // Synchronize theme with DOM (Default: Light)
  useEffect(() => {
    const savedTheme = (localStorage.getItem('otterfy-theme') as 'dark' | 'light') || 'light';
    setTheme(savedTheme);
    document.documentElement.setAttribute('data-theme', savedTheme);
    document.documentElement.style.colorScheme = savedTheme;
    if (document.body) {
      document.body.style.backgroundColor = '';
      document.body.style.color = '';
    }
  }, [pathname]);

  const toggleTheme = () => {
    const nextTheme = theme === 'dark' ? 'light' : 'dark';
    setTheme(nextTheme);
    applyThemeInstant(nextTheme);
  };

  // Register Service Worker & Subscribe to Real Background Web Push (works when app/browser is closed!)
  const ensureWebPushSubscription = async () => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window)) {
      return;
    }
    try {
      const reg = await navigator.serviceWorker.register('/sw.js?v=2.3');
      try {
        await reg.update();
      } catch {}
      await navigator.serviceWorker.ready;

      if ('Notification' in window && Notification.permission === 'default') {
        try {
          await Notification.requestPermission();
        } catch {}
      }
      if ('Notification' in window && Notification.permission !== 'granted') {
        return;
      }

      let pubKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || '';
      if (!pubKey) {
        try {
          const res = await fetch('/api/push/subscribe', { cache: 'no-store' });
          if (res.ok) {
            const data = await res.json();
            pubKey = data.publicKey || '';
          }
        } catch {}
      }

      if (!pubKey) {
        return;
      }

      const currentKeyBytes = urlBase64ToUint8Array(pubKey);
      let sub = await reg.pushManager.getSubscription();

      // Check if existing subscription was created with a different/obsolete VAPID key
      if (sub && sub.options && sub.options.applicationServerKey) {
        const existingBytes = new Uint8Array(sub.options.applicationServerKey);
        let matches = existingBytes.length === currentKeyBytes.length;
        if (matches) {
          for (let i = 0; i < existingBytes.length; i++) {
            if (existingBytes[i] !== currentKeyBytes[i]) {
              matches = false;
              break;
            }
          }
        }
        if (!matches) {
          console.warn('[WebPush] Chave VAPID anterior desatualizada. Renovando subscrição push...');
          try {
            await sub.unsubscribe();
          } catch {}
          sub = null;
        }
      }

      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: currentKeyBytes.buffer as ArrayBuffer,
        });
      }

      if (sub) {
        await fetch('/api/push/subscribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ subscription: sub.toJSON() }),
        });
      }
    } catch (err) {
      console.warn('WebPush subscription setup warning:', err);
    }
  };

  useEffect(() => {
    void ensureWebPushSubscription();
    const onFirstClick = () => {
      void ensureWebPushSubscription();
    };
    window.addEventListener('click', onFirstClick, { once: true });
    return () => window.removeEventListener('click', onFirstClick);
  }, []);

  // Request browser/mobile push permissions
  const requestPushPermission = async () => {
    await ensureWebPushSubscription();
  };

  // Cross-platform push dispatcher (Mobile PWA/Android + Desktop Windows/Mac)
  const sendSystemPushNotification = async (title: string, body: string, tag: string) => {
    // 1. Mobile Chrome / PWA via Service Worker (MANDATORY on Android)
    if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
      try {
        const reg = await navigator.serviceWorker.ready;
        if (reg && 'showNotification' in reg) {
          await reg.showNotification(title, {
            body,
            icon: '/icon-192.png',
            badge: '/logo.png',
            tag,
            vibrate: [200, 100, 200, 100, 300],
            data: { url: '/dashboard' },
          } as any);
          return;
        }
      } catch (e) {
        console.warn('SW showNotification fallback:', e);
      }
    }

    // 2. Desktop Fallback: Window Notification API
    if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
      try {
        new Notification(title, {
          body,
          icon: '/icon-192.png',
          badge: '/logo.png',
          tag,
        });
      } catch (e) {
        console.warn('Window Notification fallback:', e);
      }
    }
  };

  const initialLoadedRef = useRef(false);
  const seenOrderIdsRef = useRef<Set<string>>(new Set());

  const isFetchingRef = useRef(false);
  const lastSummarySignatureRef = useRef<string | null>(null);

  // Fetch approved orders & handle real-time push alerts with auto-sync
  useEffect(() => {
    // Request permission once user interacts with dashboard
    requestPushPermission();

    let timeoutId: NodeJS.Timeout | null = null;
    let isCancelled = false;

    const getOrderEffectiveTs = (order: any) => {
      const updatedMs = order?.updatedAt ? new Date(order.updatedAt).getTime() : NaN;
      const createdMs = order?.createdAt ? new Date(order.createdAt).getTime() : NaN;
      if (Number.isFinite(updatedMs)) return updatedMs;
      if (Number.isFinite(createdMs)) return createdMs;
      return Date.now();
    };

    const pushOrderToStack = (order: any, liveNow = false) => {
      const saleMsg = formatSaleNotificationMessage(order.amount);
      const orderTs = liveNow ? Date.now() : getOrderEffectiveTs(order);
      if (window.NotifStack) {
        window.NotifStack.push({
          id: order.id,
          title: SALE_NOTIFICATION_TITLE,
          message: saleMsg,
          amount: Number(order.amount) || 0,
          customerName: order.customerName || 'Cliente',
          method: order.transaction?.method || 'M-Pesa',
          icon: '/logo.png',
          ts: orderTs,
        });
      }
    };

    async function checkOrdersAndAlert() {
      if (isCancelled || isFetchingRef.current) return;

      isFetchingRef.current = true;
      const controller = new AbortController();
      const abortTimer = setTimeout(() => controller.abort(), 6000);

      try {
        const res = await fetch('/api/payments?status=APPROVED', {
          signal: controller.signal,
          cache: 'no-store',
        });
        clearTimeout(abortTimer);
        if (!res.ok) return;

        const json = await res.json();
        const list = Array.isArray(json.data) ? json.data : [];

        setApprovedOrders((prev) => {
          if (prev.length === list.length && prev[0]?.id === list[0]?.id) {
            return prev;
          }
          return list;
        });

        const sum =
          typeof json.summary?.totalApprovedRevenue === 'number'
            ? json.summary.totalApprovedRevenue
            : list.reduce((acc: number, o: any) => acc + (Number(o.amount) || 0), 0);

        try {
          localStorage.setItem('otterfy_cached_total_revenue', String(sum));
        } catch {}

        setTotalRevenue((prev) => (prev !== sum ? sum : prev));

        let summaryChanged = false;
        if (json.summary) {
          const s = json.summary;
          const sig = `${s.totalApprovedCount ?? 0}|${s.totalApprovedRevenue ?? 0}|${s.pendingCount ?? 0}|${s.pendingAmount ?? 0}|${s.expiredCount ?? 0}|${s.expiredAmount ?? 0}|${s.refundedCount ?? 0}|${s.todaySalesCount ?? 0}|${s.weekSalesCount ?? 0}`;
          const prevSig = lastSummarySignatureRef.current;
          lastSummarySignatureRef.current = sig;
          if (prevSig !== null && prevSig !== sig) {
            summaryChanged = true;
          }
        }

        // Track already notified IDs in localStorage (para evitar push nativo duplicado entre abas)
        let storedNotified: string[] = [];
        try {
          storedNotified = JSON.parse(localStorage.getItem('otterfy_notified_orders') || '[]');
        } catch {}
        const notifiedSet = new Set<string>(Array.isArray(storedNotified) ? storedNotified : []);

        let hasLiveApprovedOrders = false;

        // On initial mount / first load, check if there are recent sales from the last 15 minutes not yet alerted
        if (!initialLoadedRef.current) {
          initialLoadedRef.current = true;
          const nowMs = Date.now();
          const recentFreshOrders = list
            .filter((o: any) => {
              if (notifiedSet.has(o.id)) return false;
              const orderTime = getOrderEffectiveTs(o);
              return nowMs - orderTime < 15 * 60 * 1000;
            })
            .sort((a: any, b: any) => getOrderEffectiveTs(a) - getOrderEffectiveTs(b));

          // Mark all existing orders as seen in this tab & in localStorage
          list.forEach((o: any) => {
            if (o?.id) {
              seenOrderIdsRef.current.add(o.id);
              notifiedSet.add(o.id);
            }
          });
          try {
            localStorage.setItem('otterfy_notified_orders', JSON.stringify(Array.from(notifiedSet)));
          } catch {}

          if (recentFreshOrders.length > 0) {
            recentFreshOrders.forEach((order: any, idx: number) => {
              const runAlert = () => {
                if (typeof window !== 'undefined' && 'vibrate' in navigator) {
                  try { navigator.vibrate([200, 100, 300]); } catch {}
                }
                const saleMsg = formatSaleNotificationMessage(order.amount);
                pushOrderToStack(order);
                sendSystemPushNotification(SALE_NOTIFICATION_TITLE, saleMsg, `sale-${order.id}`);
              };
              if (idx === 0) runAlert();
              else setTimeout(runAlert, idx * 260);
            });
          }
        } else {
          // Check for brand new approved orders unseen by this tab (funciona mesmo com várias abas abertas!)
          const newOrders = list
            .filter((o: any) => o?.id && !seenOrderIdsRef.current.has(o.id))
            .sort((a: any, b: any) => getOrderEffectiveTs(a) - getOrderEffectiveTs(b));

          if (newOrders.length > 0) {
            hasLiveApprovedOrders = true;
            newOrders.forEach((order: any, idx: number) => {
              seenOrderIdsRef.current.add(order.id);
              const shouldSystemPush = !notifiedSet.has(order.id);
              notifiedSet.add(order.id);

              const runLivePing = () => {
                // Feed visual iOS notification stack immediately (ts = Date.now() para garantir topo + "agora")
                pushOrderToStack(order, true);

                if (shouldSystemPush) {
                  if (typeof window !== 'undefined' && 'vibrate' in navigator) {
                    try { navigator.vibrate([200, 100, 300]); } catch {}
                  }
                  const saleMsg = formatSaleNotificationMessage(order.amount);
                  sendSystemPushNotification(SALE_NOTIFICATION_TITLE, saleMsg, `sale-${order.id}`);
                }
              };

              if (idx === 0) runLivePing();
              else setTimeout(runLivePing, idx * 260);
            });

            try {
              localStorage.setItem('otterfy_notified_orders', JSON.stringify(Array.from(notifiedSet)));
            } catch {}

            // Sincroniza e atualiza automaticamente os gráficos e KPIs da dashboard sem reload!
            try {
              router.refresh();
              if (typeof window !== 'undefined') {
                window.dispatchEvent(
                  new CustomEvent('orders_updated', {
                    detail: { ...json, source: 'top-nav-poller' },
                  })
                );
              }
            } catch {}
          }
        }

        if (summaryChanged && !hasLiveApprovedOrders && typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('orders_updated', {
              detail: { ...json, source: 'top-nav-poller' },
            })
          );
        }

        // ==========================================================
        // 23:00 DAILY CLOSURE PUSH (Trigger only if there are sales!)
        // ==========================================================
        const now = new Date();
        const currentHour = now.getHours();
        const todayDateKey = now.toISOString().split('T')[0];
        const lastSentDate = localStorage.getItem('otterfy_daily_closure_date');

        if (currentHour === 23 && lastSentDate !== todayDateKey) {
          const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
          const todaySales = list.filter((o: any) => new Date(o.createdAt) >= startOfToday);
          const todayTotal = todaySales.reduce((acc: number, o: any) => acc + (Number(o.amount) || 0), 0);

          // PINGA APENAS SE TIVER VENDAS NO DIA!
          if (todayTotal > 0) {
            localStorage.setItem('otterfy_daily_closure_date', todayDateKey);

            if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
              new Notification('📊 Fechamento do Dia — Otterfy', {
                body: `Total hoje: ${formatMZN(todayTotal)} em ${todaySales.length} venda(s) aprovada(s). Parabéns, Pedro!`,
                icon: '/logo.png',
                tag: `daily-closure-${todayDateKey}`,
              });
            }
          }
        }

      } catch {
        // Silently handle temporary connection glitches
      } finally {
        clearTimeout(abortTimer);
        isFetchingRef.current = false;
      }
    }

    async function poll() {
      if (isCancelled) return;
      await checkOrdersAndAlert();
      if (!isCancelled) {
        timeoutId = setTimeout(poll, 2500);
      }
    }

    poll();

    const handleVisibility = () => {
      if (!document.hidden && !isFetchingRef.current) {
        void checkOrdersAndAlert();
      }
    };

    const handleExternalOrdersUpdated = (e: Event) => {
      const customEvt = e as CustomEvent;
      if (customEvt.detail?.source === 'top-nav-poller') return;
      if (!isFetchingRef.current) {
        void checkOrdersAndAlert();
      }
    };

    const handleSwMessage = (event: MessageEvent) => {
      if (event.data?.type !== 'OTTERFY_LIVE_SALE' || !event.data?.sale) return;
      const sale = event.data.sale;
      if (sale.id && !seenOrderIdsRef.current.has(sale.id)) {
        seenOrderIdsRef.current.add(sale.id);
        try {
          const prevNotified = JSON.parse(localStorage.getItem('otterfy_notified_orders') || '[]');
          const set = new Set<string>(Array.isArray(prevNotified) ? prevNotified : []);
          set.add(sale.id);
          localStorage.setItem('otterfy_notified_orders', JSON.stringify(Array.from(set)));
        } catch {}
        if (window.NotifStack) {
          window.NotifStack.push({
            id: sale.id,
            title: sale.title || SALE_NOTIFICATION_TITLE,
            message: sale.message || formatSaleNotificationMessage(sale.amount),
            amount: Number(sale.amount) || 0,
            kind: sale.kind,
            icon: '/logo.png',
            ts: typeof sale.ts === 'number' ? sale.ts : Date.now(),
          });
        }
      }
      if (!isFetchingRef.current) {
        void checkOrdersAndAlert();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('orders_updated', handleExternalOrdersUpdated);
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleSwMessage);
    }

    return () => {
      isCancelled = true;
      if (timeoutId) clearTimeout(timeoutId);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('orders_updated', handleExternalOrdersUpdated);
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', handleSwMessage);
      }
    };
  }, [router]);

  // Background heartbeat for USSD Auto-Push + Withdrawal Release Push while dashboard is open (CEO/Admin only)
  useEffect(() => {
    if (!isAdmin) return;
    let cancelled = false;

    const checkWithdrawalReleasePush = async () => {
      if (cancelled) return;
      try {
        const res = await fetch('/api/withdrawals', { cache: 'no-store' });
        if (!res.ok || cancelled) return;
        const json = await res.json().catch(() => null);
        const bal = json?.balance;
        if (bal?.withdrawalPushJustDispatched && Number(bal.availableBalance) > 0) {
          const batchId = bal.withdrawalPushBatchId || `${Date.now()}`;
          const notifId = `withdrawal-${batchId}`;
          const title = bal.withdrawalPushTitle || WITHDRAWAL_NOTIFICATION_TITLE;
          const message =
            bal.withdrawalPushMessage || formatWithdrawalNotificationMessage(bal.availableBalance);

          if (typeof window !== 'undefined' && 'vibrate' in navigator) {
            try { navigator.vibrate([200, 100, 300]); } catch {}
          }
          if (window.NotifStack) {
            window.NotifStack.push({
              id: notifId,
              title,
              message,
              amount: Number(bal.availableBalance) || 0,
              icon: '/logo.png',
              ts: Date.now(),
              kind: 'WITHDRAWAL_AVAILABLE',
            } as any);
          }
          void sendSystemPushNotification(title, message, notifId);
        }
      } catch {}
    };

    const runTick = async () => {
      if (cancelled || document.hidden) return;
      try {
        const res = await fetch('/api/tools/ussd-push/auto', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'tick' }),
          cache: 'no-store',
        });
        if (!res.ok || cancelled) return;
        const json = await res.json().catch(() => null);
        if (json?.run?.approved > 0 && typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('orders_updated'));
        }
      } catch {}
      await checkWithdrawalReleasePush();
    };

    const initialWithdrawalCheck = setTimeout(() => {
      void checkWithdrawalReleasePush();
    }, 2200);
    const initialTimer = setTimeout(() => {
      void runTick();
    }, 8000);
    const intervalId = setInterval(() => {
      void runTick();
    }, 4.5 * 60 * 1000);

    return () => {
      cancelled = true;
      clearTimeout(initialWithdrawalCheck);
      clearTimeout(initialTimer);
      clearInterval(intervalId);
    };
  }, [isAdmin]);

  // Dynamic Milestone calculation (7 marcos oficiais Otterfy: 25K -> 10M)
  const getNextMilestone = (rev: number) => {
    if (rev < 25000) return { name: 'Grupo VIP WhatsApp', target: 25000, tag: '1/7', image: '/awards/whatsapp_25k.svg' };
    if (rev < 50000) return { name: 'Pulseiras Otterfy', target: 50000, tag: '2/7', image: '/awards/50k.png' };
    if (rev < 100000) return { name: 'Placa Prata', target: 100000, tag: '3/7', image: '/awards/100k.png' };
    if (rev < 500000) return { name: 'Placa Ouro', target: 500000, tag: '4/7', image: '/awards/500k.png' };
    if (rev < 1000000) return { name: 'Placa Diamante', target: 1000000, tag: '5/7', image: '/awards/1m.png' };
    if (rev < 5000000) return { name: 'Placa Black', target: 5000000, tag: '6/7', image: '/awards/5m.png' };
    return { name: 'Placa Titan', target: 10000000, tag: '7/7', image: '/awards/10m.png' };
  };
  const nextMilestone = getNextMilestone(totalRevenue);
  const milestoneProgressLabel = formatProgressPercent(totalRevenue, nextMilestone.target);
  const milestoneProgressWidth = getProgressBarWidth(totalRevenue, nextMilestone.target);
  const approvedCount = approvedOrders.length;

  const getPageTitle = (path: string) => {
    if (path === '/dashboard') return 'Painel Geral';
    if (path.startsWith('/dashboard/admin')) return 'Painel do Administrador';
    if (path.startsWith('/dashboard/awards')) return 'Premiações';
    if (path.startsWith('/dashboard/settings')) return 'Configurações da Conta';
    if (path.startsWith('/dashboard/metrics')) return 'Métricas & Relatórios';
    if (path.startsWith('/dashboard/products/new')) return 'Novo Produto';
    if (path.startsWith('/dashboard/products')) return 'Produtos';
    if (path.startsWith('/dashboard/finances')) return 'Finanças & Saldo';
    if (path.startsWith('/dashboard/gateways')) return 'Gateways de Pagamento';
    if (path.startsWith('/dashboard/integrations')) return 'Integrações';
    if (path.startsWith('/dashboard/affiliates')) return 'Afiliados';
    if (path.startsWith('/dashboard/campaigns')) return 'Campanhas UTM';
    if (path.startsWith('/dashboard/marketing')) return 'Marketing & Cupons';
    if (path.startsWith('/dashboard/refunds')) return 'Reembolsos';
    if (path.startsWith('/dashboard/developer')) return 'Desenvolvedor & APIs';
    if (path.startsWith('/dashboard/ussd-push')) return 'Push USSD (M-Pesa / e-Mola)';
    if (path.startsWith('/dashboard/automations')) return 'Automações';
    return 'Dashboard';
  };

  return (
    <>
      <header className="otter-topnav sticky top-0 z-30 border-b border-slate-200/70 dark:border-white/[0.07] px-3.5 sm:px-6 lg:px-8 2xl:px-10 py-3 transition-colors w-full max-w-full">
        <div className="w-full max-w-[2000px] 2xl:max-w-full mx-auto flex items-center justify-between gap-2.5 sm:gap-3 min-w-0">
          {/* Milestone Progress Bar (Visible in ALL TABS, direct link to /dashboard/awards) */}
          <Link
            href="/dashboard/awards"
            className="flex items-center gap-2.5 sm:gap-3 p-1.5 px-2.5 sm:px-3 rounded-xl bg-slate-50 dark:bg-[#121016] hover:bg-violet-50/70 dark:hover:bg-[#1A1820] border border-slate-200 dark:border-[#1E1B26] hover:border-violet-500/40 transition-all text-left group cursor-pointer shadow-sm flex-1 sm:flex-initial min-w-0 max-w-[340px] md:max-w-[440px]"
            title={`Meta: ${nextMilestone.name} (${nextMilestone.tag}). Clique para ver a jornada de conquistas completa.`}
          >
            {/* Award Badge */}
            <div className="relative w-8 h-8 rounded-lg bg-white dark:bg-[#171420] border border-amber-500/40 group-hover:border-amber-400 flex flex-col items-center justify-center shrink-0 overflow-hidden shadow-inner">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={nextMilestone.image}
                alt={nextMilestone.name}
                className="w-full h-full object-cover p-0 scale-125"
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                  const parent = e.currentTarget.parentElement;
                  if (parent && !parent.querySelector('.award-fallback-icon')) {
                    const fallback = document.createElement('div');
                    fallback.className = 'award-fallback-icon flex flex-col items-center justify-center';
                    fallback.innerHTML = '<span class="text-[10px] font-black text-amber-300 font-mono tracking-tight leading-none">🏆</span>';
                    parent.appendChild(fallback);
                  }
                }}
              />
            </div>

            <div className="flex-1 min-w-0 flex flex-col justify-center gap-1">
              <div className="flex items-center justify-between text-xs font-semibold gap-2">
                <span className="text-slate-600 dark:text-[#94A3B8] group-hover:text-violet-600 dark:group-hover:text-violet-400 transition-colors truncate">
                  {nextMilestone.name}: <span className="text-slate-900 dark:text-[#F8FAFC] font-bold">{formatMZN(totalRevenue)}</span> / {formatMZN(nextMilestone.target)}
                </span>
                <span className="text-violet-600 dark:text-violet-400 font-mono font-bold text-[11px] shrink-0">
                  {milestoneProgressLabel}
                </span>
              </div>

              <div className="w-full h-1.5 bg-slate-200 dark:bg-[#0F0E14] rounded-full overflow-hidden border border-slate-300/60 dark:border-[#1E1B26]">
                <div
                  className="h-full bg-gradient-to-r from-violet-600 via-fuchsia-500 to-emerald-400 rounded-full transition-all duration-500"
                  style={{ width: `${milestoneProgressWidth}%` }}
                />
              </div>
            </div>
          </Link>

          {/* Right: Notification Stack + Theme Switcher + Profile */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {/* Notification Stack (histórico de vendas aprovadas reais) */}
            <NotificationStack />

            {/* Dark / Light Theme Toggle (instant switch + skip-delay tooltip) */}
            <OtterTooltip label={`Tema ${theme === 'dark' ? 'Branco e Roxo' : 'Escuro'}`} side="bottom">
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={`Alternar para tema ${theme === 'dark' ? 'Claro' : 'Escuro'}`}
                className="w-9 h-9 rounded-xl bg-white dark:bg-[#121016] hover:bg-violet-50 dark:hover:bg-[#1A1820] border border-violet-200/80 dark:border-[#1E1B26] text-slate-600 dark:text-[#94A3B8] hover:text-violet-700 dark:hover:text-[#F8FAFC] flex items-center justify-center transition-colors cursor-pointer"
              >
                {theme === 'dark' ? (
                  <svg className="w-4 h-4 text-violet-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75} aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v2.25m6.364.386l-1.591 1.591M21 12h-2.25m-.386 6.364l-1.591-1.591M12 18.75V21m-4.773-4.227l-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0z" />
                  </svg>
                ) : (
                  <svg className="w-4 h-4 text-violet-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75} aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M21.752 15.002A9.718 9.718 0 0118 15.75c-5.385 0-9.75-4.365-9.75-9.75 0-1.33.266-2.597.748-3.752A9.753 9.753 0 003 11.25C3 16.635 7.365 21 12.75 21a9.753 9.753 0 009.002-5.998z" />
                  </svg>
                )}
              </button>
            </OtterTooltip>

            {/* Profile Avatar */}
            <OtterTooltip label="Perfil Administrador" side="bottom">
              <button
                type="button"
                onClick={() => setProfileModalOpen(true)}
                aria-label="Abrir perfil do utilizador"
                className="w-9 h-9 rounded-xl bg-gradient-to-br from-violet-600/15 to-violet-700/25 dark:from-violet-600/30 dark:to-violet-900/40 border border-violet-500/30 flex items-center justify-center text-xs font-black text-violet-700 dark:text-violet-300 hover:border-violet-500 transition-all cursor-pointer relative overflow-hidden"
              >
                {profileAvatar ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={profileAvatar} alt="Foto de perfil" className="w-full h-full object-cover" />
                ) : (
                  <span>AD</span>
                )}
                <span className="absolute bottom-0.5 right-0.5 w-2 h-2 rounded-full bg-emerald-500 border border-white dark:border-[#121016]" aria-hidden="true" />
              </button>
            </OtterTooltip>
          </div>
        </div>
      </header>

      {/* Awards Modal (Milestones & Trophies) */}
      <AwardsModal
        isOpen={awardsModalOpen}
        onClose={() => setAwardsModalOpen(false)}
        currentRevenue={totalRevenue}
      />

      {/* Simple Profile Modal */}
      {profileModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn" role="dialog" aria-modal="true" aria-label="Perfil do Utilizador">
          <div className="bg-[#121016] border border-[#1E1B26] rounded-2xl w-full max-w-sm p-6 space-y-4 shadow-2xl text-[#F8FAFC]">
            <div className="flex items-center justify-between pb-3 border-b border-[#1E1B26]">
              <h3 className="font-bold text-sm">Perfil do Usuário</h3>
              <button onClick={() => setProfileModalOpen(false)} aria-label="Fechar janela de perfil" className="text-[#94A3B8] hover:text-white text-xs">✕</button>
            </div>
            <div className="flex items-center gap-3.5">
              <div className="relative group shrink-0">
                <div className="w-13 h-13 sm:w-14 sm:h-14 rounded-2xl bg-violet-600/20 border border-violet-500/30 flex items-center justify-center text-sm font-bold text-violet-400 overflow-hidden shadow-inner">
                  {profileAvatar ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={profileAvatar} alt="Foto de perfil" className="w-full h-full object-cover" />
                  ) : (
                    <span>PH</span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => topNavFileInputRef.current?.click()}
                  disabled={isSyncingAvatar}
                  className="absolute -bottom-1 -right-1 w-6 h-6 rounded-lg bg-violet-600 hover:bg-violet-700 text-white flex items-center justify-center shadow-md cursor-pointer transition-transform group-hover:scale-110 active:scale-95 disabled:opacity-50"
                  title="Alterar foto de perfil"
                  aria-label="Alterar foto de perfil"
                >
                  {isSyncingAvatar ? (
                    <svg className="w-3 h-3 animate-spin" viewBox="0 0 24 24" fill="none">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth={4} />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                    </svg>
                  ) : (
                    <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M6.827 6.175A2.31 2.31 0 015.186 7.23c-.38.054-.757.112-1.134.175C2.999 7.58 2.25 8.507 2.25 9.574V18a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9.574c0-1.067-.75-1.994-1.802-2.169a47.865 47.865 0 00-1.134-.175 2.31 2.31 0 01-1.64-1.055l-.822-1.316a2.192 2.192 0 00-1.736-1.039 48.774 48.774 0 00-5.232 0 2.192 2.192 0 00-1.736 1.039l-.821 1.316z" />
                      <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 12.75a4.5 4.5 0 11-9 0 4.5 4.5 0 019 0zM18.75 10.5h.008v.008h-.008V10.5z" />
                    </svg>
                  )}
                </button>
                <input
                  ref={topNavFileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleQuickAvatarUpload}
                  className="hidden"
                />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between">
                  <p className="font-bold text-sm text-[#F8FAFC]">Pedro Hill</p>
                  <button
                    type="button"
                    onClick={() => topNavFileInputRef.current?.click()}
                    className="text-[11px] text-violet-400 hover:text-violet-300 font-semibold cursor-pointer underline"
                  >
                    Alterar foto
                  </button>
                </div>
                <p className="text-xs text-[#94A3B8]">nhacossfilipe@gmail.com</p>
                <span className="inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-violet-600/20 text-violet-300 border border-violet-500/30">
                  Produtor Verificado
                </span>
              </div>
            </div>
            <div className="pt-2 border-t border-[#1E1B26] flex flex-col gap-2">
              <Link
                href="/dashboard/settings"
                onClick={() => setProfileModalOpen(false)}
                className="w-full py-2.5 bg-violet-600 hover:bg-violet-700 text-white font-bold text-xs rounded-xl transition-colors text-center flex items-center justify-center gap-1.5"
              >
                <span>⚙️</span>
                <span>Configurações da Conta</span>
              </Link>
              <button
                type="button"
                onClick={() => setProfileModalOpen(false)}
                className="w-full py-2 bg-[#1A1820] hover:bg-[#231F2E] border border-[#1E1B26] text-xs font-semibold rounded-xl transition-colors"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
