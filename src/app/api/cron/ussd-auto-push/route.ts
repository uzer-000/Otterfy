import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { resolveBaseUrl } from '@/lib/ussdPush';
import { runUssdAutoPushCycle } from '@/lib/ussdAutoPush';
import { syncPendingOrdersLifecycle } from '@/lib/orderSync';
import { checkAndDispatchWithdrawalAvailablePush } from '@/lib/withdrawalStore';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function isAuthorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const header = req.headers.get('authorization') || '';
  const expected = `Bearer ${secret}`;
  const a = Buffer.from(header);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Endpoint chamado pelo agendador externo (GitHub Actions / Vercel Cron) a cada ~15 min.
 * Cada pedido só recebe push quando o intervalo configurado (ex: 2h) já passou.
 * Protegido por `Authorization: Bearer <CRON_SECRET>`.
 */
async function handle(req: Request) {
  if (!process.env.CRON_SECRET) {
    return NextResponse.json({ error: 'CRON_SECRET não configurado no servidor.' }, { status: 503 });
  }
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 });
  }
  try {
    // Always reconcile pending orders with Zenofy even if auto-push is disabled or in quiet hours
    await syncPendingOrdersLifecycle({ force: true });
    const [summary, withdrawalPush] = await Promise.all([
      runUssdAutoPushCycle({ baseUrl: resolveBaseUrl(req), trigger: 'cron' }),
      checkAndDispatchWithdrawalAvailablePush(),
    ]);
    return NextResponse.json({ success: true, run: summary, withdrawalPush });
  } catch (err) {
    console.error('[cron ussd-auto-push] error:', err);
    return NextResponse.json({ error: 'Falha no ciclo automático.' }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
