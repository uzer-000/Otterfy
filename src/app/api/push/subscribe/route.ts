import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  savePushSubscription,
  removePushSubscription,
  getPushSubscriptions,
} from '@/services/tracking/webhookConfig';
import { VAPID_PUBLIC_KEY } from '@/services/tracking/dispatcher';
import { requireSessionResponse } from '@/lib/security';

export const dynamic = 'force-dynamic';

const subscriptionSchema = z.object({
  endpoint: z.string().url().max(2048),
  expirationTime: z.number().nullable().optional(),
  keys: z.object({
    p256dh: z.string().min(10).max(512),
    auth: z.string().min(6).max(256),
  }),
});

export async function GET() {
  const authRes = await requireSessionResponse();
  if (authRes.error) return authRes.error;

  const subs = await getPushSubscriptions();
  return NextResponse.json({
    publicKey: VAPID_PUBLIC_KEY,
    subscribedCount: subs.length,
    vapidConfigured: Boolean(process.env.VAPID_PRIVATE_KEY),
  });
}

export async function POST(req: Request) {
  const authRes = await requireSessionResponse();
  if (authRes.error) return authRes.error;

  try {
    const body = await req.json();
    const rawSub = body.subscription || body;
    const parsed = subscriptionSchema.safeParse(rawSub);

    if (!parsed.success) {
      return NextResponse.json({ error: 'Subscrição Web Push inválida.' }, { status: 400 });
    }

    const sub = parsed.data;
    const all = await savePushSubscription({
      endpoint: sub.endpoint,
      expirationTime: sub.expirationTime ?? null,
      keys: {
        p256dh: sub.keys.p256dh,
        auth: sub.keys.auth,
      },
      userAgent: req.headers.get('user-agent') || undefined,
      updatedAt: new Date().toISOString(),
    });

    return NextResponse.json({
      success: true,
      subscribedCount: all.length,
    });
  } catch (err) {
    console.error('[Push Subscribe Error]:', err);
    return NextResponse.json({ error: 'Erro ao registar subscrição push.' }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  const authRes = await requireSessionResponse();
  if (authRes.error) return authRes.error;

  try {
    const body = await req.json().catch(() => ({}));
    if (typeof body.endpoint === 'string' && body.endpoint.trim()) {
      await removePushSubscription(body.endpoint.trim());
    }
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ success: false }, { status: 500 });
  }
}
