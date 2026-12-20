import crypto from 'crypto';
import webpush from 'web-push';
import {
  formatSaleNotificationMessage,
  formatWithdrawalNotificationMessage,
  SALE_NOTIFICATION_TITLE,
  WITHDRAWAL_NOTIFICATION_TITLE,
} from '@/lib/utils';
import {
  buildFbcFromFbclid,
  splitUtmAndMetaContext,
  type MetaTrackingContext,
} from '@/lib/metaTracking';
import {
  getAllIntegrationsAsync,
  addWebhookLog,
  getPushSubscriptions,
  removePushSubscription,
} from './webhookConfig';

export const VAPID_PUBLIC_KEY =
  process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ||
  process.env.VAPID_PUBLIC_KEY ||
  '';

const VAPID_PRIVATE_KEY =
  process.env.VAPID_PRIVATE_KEY ||
  '';

const VAPID_SUBJECT =
  process.env.VAPID_SUBJECT || 'mailto:suporte@otterfy.co.mz';

let vapidConfigured = false;
function ensureVapidConfigured() {
  if (vapidConfigured) return;
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
    console.warn('[WebPush VAPID Warning]: Chaves VAPID não configuradas nas variáveis de ambiente.');
    return;
  }
  try {
    webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
    vapidConfigured = true;
  } catch (err) {
    console.warn('[WebPush VAPID Setup Warning]:', err);
  }
}

interface TrackingProduct {
  id: string;
  name: string;
  tracking?: {
    metaPixelId?: string;
    metaApiToken?: string;
    metaTestEventCode?: string;
    tiktokPixelId?: string;
    tiktokAccessToken?: string;
    utmifyPixelId?: string;
    utmifyToken?: string;
  };
  automation?: {
    webhookUrl?: string;
    webhookSecret?: string;
    webhookEvents?: string[];
  };
  checkoutSettings?: any;
}

export interface OrderData {
  id: string;
  amount: number;
  customerName: string;
  customerPhone: string;
  customerEmail?: string | null;
  paymentMethod?: string;
  status: string;
  hasOrderBump?: boolean;
  orderBumpTitle?: string;
  orderBumpAmount?: number;
  createdAt?: string;
  utmParams?: {
    source?: string;
    medium?: string;
    campaign?: string;
    content?: string;
    term?: string;
  };
  trackingContext?: MetaTrackingContext;
  [key: string]: any;
}

// In-memory idempotency guard to prevent duplicate webhook/push firing within the same instance
const dispatchedOrderEvents = new Set<string>();

function sha256(val: string): string {
  return crypto.createHash('sha256').update(val.trim().toLowerCase()).digest('hex');
}

function normalizeMetaName(val: string): string {
  return val
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function isUsableClientIp(ip?: string): boolean {
  if (!ip) return false;
  const trimmed = ip.trim();
  if (!trimmed || trimmed === 'unknown' || trimmed === '127.0.0.1' || trimmed === '::1') {
    return false;
  }
  return true;
}

function hmacSha256(secret: string, body: string): string {
  return crypto.createHmac('sha256', secret).update(body).digest('hex');
}

export function buildWebhookPayload(
  product: { id: string; name: string },
  event: string,
  order: OrderData
) {
  const numAmount = Number(order.amount) || 0;
  const cleanUtm = splitUtmAndMetaContext(order.utmParams).utmParams || {};
  const formattedAmt = new Intl.NumberFormat('pt-MZ', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(numAmount);

  return {
    event,
    timestamp: new Date().toISOString(),
    notification: {
      title: event === 'order.approved' ? SALE_NOTIFICATION_TITLE : `Pedido (${event})`,
      message: formatSaleNotificationMessage(numAmount),
    },
    productId: product.id,
    productName: product.name,
    product: {
      id: product.id,
      name: product.name,
    },
    order: {
      id: order.id,
      amount: numAmount,
      formattedAmount: `MT ${formattedAmt}`,
      currency: 'MZN',
      status: order.status,
      paymentMethod: order.paymentMethod || order.transaction?.method || 'MPESA',
      hasOrderBump: Boolean(order.hasOrderBump),
      orderBumpTitle: order.orderBumpTitle || null,
      orderBumpAmount: order.orderBumpAmount || null,
      customer: {
        name: order.customerName,
        phone: order.customerPhone,
        email: order.customerEmail || null,
      },
      utm: cleanUtm,
      createdAt: order.createdAt || new Date().toISOString(),
    },
  };
}

export async function sendSingleWebhook(
  url: string,
  event: string,
  payload: any,
  options?: {
    secret?: string;
    authHeader?: string;
    productId?: string;
    productName?: string;
    orderId?: string;
  }
) {
  const startTime = Date.now();
  const bodyStr = JSON.stringify(payload);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'Otterfy-Webhook-Engine/2.0',
    'X-Otterfy-Event': event,
    'X-Otterfy-Product-Id': options?.productId || payload.productId || 'global',
    'X-Otterfy-Delivery': `wh_${Date.now()}`,
  };

  if (options?.secret?.trim()) {
    const sig = hmacSha256(options.secret.trim(), bodyStr);
    headers['X-Otterfy-Signature'] = `sha256=${sig}`;
    headers['X-Signature'] = sig;
  }

  if (options?.authHeader?.trim()) {
    headers['Authorization'] = options.authHeader.trim();
  }

  let lastError = '';
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(url.trim(), {
        method: 'POST',
        headers,
        body: bodyStr,
        signal: AbortSignal.timeout(8000),
      });

      const durationMs = Date.now() - startTime;
      let responseText = '';
      try {
        responseText = (await res.text()).slice(0, 300);
      } catch {}

      if (!res.ok && res.status >= 500 && attempt === 1) {
        lastError = `HTTP ${res.status}`;
        await new Promise((r) => setTimeout(r, 400));
        continue;
      }

      await addWebhookLog({
        url: url.trim(),
        event,
        orderId: options?.orderId || payload.order?.id || 'ORDER',
        productName: options?.productName || payload.productName || 'Produto',
        status: res.status,
        ok: res.ok,
        durationMs,
        responsePreview: responseText,
      });

      console.log(`[Webhook Dispatch] ${url} (${event}) -> Status ${res.status} (${durationMs}ms)`);
      return {
        ok: res.ok,
        status: res.status,
        statusText: res.statusText,
        durationMs,
        responsePreview: responseText,
      };
    } catch (err: any) {
      lastError = err?.message || 'Erro de conexão com o endpoint';
      if (attempt === 1) {
        await new Promise((r) => setTimeout(r, 400));
        continue;
      }
    }
  }

  const durationMs = Date.now() - startTime;
  await addWebhookLog({
    url: url.trim(),
    event,
    orderId: options?.orderId || payload.order?.id || 'ORDER',
    productName: options?.productName || payload.productName || 'Produto',
    status: 0,
    ok: false,
    durationMs,
    error: lastError,
  });

  console.warn(`[Webhook Dispatch Error] to ${url}:`, lastError);
  return {
    ok: false,
    status: 0,
    statusText: 'Connection Failed',
    durationMs,
    error: lastError,
  };
}

/**
 * Dispatches real webhook payloads to:
 * 1) Product-specific webhook URL (if configured on the product)
 * 2) Global Webhook / n8n / Membership endpoints configured in /dashboard/integrations (persisted in Neon DB)
 */
export async function dispatchProductWebhook(
  product: TrackingProduct,
  event: string,
  order: OrderData
) {
  const dedupeKey = `wh:${order.id}:${event}`;
  if (dispatchedOrderEvents.has(dedupeKey)) {
    return [];
  }
  dispatchedOrderEvents.add(dedupeKey);

  const targets: Array<{
    url: string;
    secret?: string;
    authHeader?: string;
  }> = [];

  // 1. Product-level webhook
  const prodAuto = product.automation || product.checkoutSettings?._automation;
  const prodUrl = prodAuto?.webhookUrl?.trim();
  if (prodUrl && prodUrl.startsWith('http')) {
    const prodEvents = prodAuto?.webhookEvents || ['order.approved'];
    // Always fire on order.approved if a product webhook URL is configured, or if event is in prodEvents
    if (event === 'order.approved' || prodEvents.length === 0 || prodEvents.includes(event)) {
      targets.push({
        url: prodUrl,
        secret: prodAuto?.webhookSecret,
      });
    }
  }

  // 2. Global Integrations (Webhook, n8n, Membership) from Neon DB + env fallback
  try {
    const integrations = await getAllIntegrationsAsync();
    for (const integ of integrations) {
      const hasUrl = Boolean(integ.fields?.webhookUrl?.startsWith('http') || integ.fields?.apiUrl?.startsWith('http'));
      if (integ.status !== 'Ativo' && !hasUrl) continue;

      if (integ.id === 'webhook' && integ.fields?.webhookUrl?.startsWith('http')) {
        const allowedEvents =
          integ.events && integ.events.length > 0
            ? integ.events
            : ['order.approved', 'order.created', 'order.declined', 'order.refunded'];
        if (event === 'order.approved' || allowedEvents.includes(event)) {
          targets.push({
            url: integ.fields.webhookUrl.trim(),
            secret: integ.fields.secret,
          });
        }
      } else if (integ.id === 'n8n' && integ.fields?.webhookUrl?.startsWith('http')) {
        const allowedEvents =
          integ.events && integ.events.length > 0
            ? integ.events
            : ['order.approved', 'order.created', 'order.declined', 'order.refunded'];
        if (event === 'order.approved' || allowedEvents.includes(event)) {
          targets.push({
            url: integ.fields.webhookUrl.trim(),
            authHeader: integ.fields.authHeader,
          });
        }
      } else if (integ.id === 'membership' && event === 'order.approved' && integ.fields?.apiUrl?.startsWith('http')) {
        targets.push({
          url: integ.fields.apiUrl.trim(),
        });
      }
    }
  } catch (e) {
    console.warn('Error reading global integrations for webhook dispatch:', e);
  }

  // Deduplicate by URL
  const uniqueTargets = targets.filter(
    (t, index, self) => index === self.findIndex((x) => x.url === t.url)
  );

  if (uniqueTargets.length === 0) return [];

  const payload = buildWebhookPayload(product, event, order);

  const results = await Promise.allSettled(
    uniqueTargets.map((target) =>
      sendSingleWebhook(target.url, event, payload, {
        secret: target.secret,
        authHeader: target.authHeader,
        productId: product.id,
        productName: product.name,
        orderId: order.id,
      })
    )
  );

  return results;
}

/**
 * Sends Web Push notifications to all registered seller devices (Mobile PWA / Android / iOS / Desktop)
 * Works even when the browser or app is completely closed!
 */
export async function dispatchSaleWebPush(order: OrderData, product?: { id?: string; name?: string }) {
  const pushKey = `push:${order.id}`;
  if (dispatchedOrderEvents.has(pushKey)) return;
  dispatchedOrderEvents.add(pushKey);

  try {
    ensureVapidConfigured();
    const subs = await getPushSubscriptions();
    if (!subs || subs.length === 0) return;

    const amount = Number(order.amount) || 0;
    const pushPayload = JSON.stringify({
      title: SALE_NOTIFICATION_TITLE,
      body: formatSaleNotificationMessage(amount),
      icon: '/icon-192.png',
      badge: '/logo.png',
      tag: `sale-${order.id}`,
      orderId: order.id,
      amount,
      productName: product?.name || 'Produto Otterfy',
      url: '/dashboard',
    });

    await Promise.allSettled(
      subs.map(async (sub) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: sub.keys,
            },
            pushPayload,
            { TTL: 86400, urgency: 'high' }
          );
        } catch (err: any) {
          if (err?.statusCode === 404 || err?.statusCode === 410 || err?.statusCode === 403) {
            await removePushSubscription(sub.endpoint);
          } else {
            console.warn('[WebPush Send Error]:', err?.statusCode || err?.message);
          }
        }
      })
    );
  } catch (err) {
    console.warn('[WebPush Dispatch Warning]:', err);
  }
}

/**
 * Sends Web Push notification informing the seller that a withdrawal / available balance
 * has been released and is on the way.
 */
export async function dispatchWithdrawalWebPush(amount: number, releaseId: string) {
  const safeAmount = Math.max(0, Number(amount) || 0);
  const title = WITHDRAWAL_NOTIFICATION_TITLE;
  const body = formatWithdrawalNotificationMessage(safeAmount);
  const tag = `withdrawal-${releaseId}`;
  let sentCount = 0;
  let totalSubs = 0;

  try {
    ensureVapidConfigured();
    const subs = await getPushSubscriptions();
    totalSubs = subs?.length || 0;

    if (subs && subs.length > 0 && VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY) {
      const pushPayload = JSON.stringify({
        title,
        body,
        icon: '/icon-192.png',
        badge: '/logo.png',
        tag,
        orderId: releaseId,
        amount: safeAmount,
        kind: 'WITHDRAWAL_AVAILABLE',
        url: '/dashboard/finances',
      });

      await Promise.allSettled(
        subs.map(async (sub) => {
          try {
            await webpush.sendNotification(
              {
                endpoint: sub.endpoint,
                keys: sub.keys,
              },
              pushPayload,
              { TTL: 86400, urgency: 'high' }
            );
            sentCount += 1;
          } catch (err: any) {
            if (err?.statusCode === 404 || err?.statusCode === 410 || err?.statusCode === 403) {
              await removePushSubscription(sub.endpoint);
            } else {
              console.warn('[WebPush Withdrawal Error]:', err?.statusCode || err?.message);
            }
          }
        })
      );
    }
  } catch (err) {
    console.warn('[WebPush Withdrawal Warning]:', err);
  }

  return {
    title,
    body,
    amount: safeAmount,
    tag,
    sentCount,
    totalSubs,
  };
}

/**
 * Dispatches server-to-server Meta Conversions API (CAPI) event
 * with full browser attribution (fbp, fbc/fbclid, clientIp, userAgent, eventSourceUrl, external_id).
 */
export async function dispatchMetaCapi(
  product: TrackingProduct,
  eventName: 'Purchase' | 'InitiateCheckout',
  order: OrderData,
  clientIp?: string,
  userAgent?: string
) {
  const tracking = product.tracking || product.checkoutSettings?._tracking;
  let pixelId = tracking?.metaPixelId?.trim() || '';
  let token = tracking?.metaApiToken?.trim() || '';
  let testEventCode = tracking?.metaTestEventCode?.trim() || '';

  // Fallback to global Meta integration configured in /dashboard/integrations (or env vars)
  if (!pixelId || !token) {
    try {
      const allIntegs = await getAllIntegrationsAsync();
      const metaGlobal = allIntegs.find(
        (i) =>
          i.id === 'meta' &&
          (i.status === 'Ativo' || i.fields?.pixelId?.trim() || i.fields?.apiToken?.trim())
      );
      if (metaGlobal) {
        if (!pixelId && metaGlobal.fields?.pixelId?.trim()) {
          pixelId = metaGlobal.fields.pixelId.trim();
        }
        if (!token && metaGlobal.fields?.apiToken?.trim()) {
          token = metaGlobal.fields.apiToken.trim();
        }
        if (!testEventCode && metaGlobal.fields?.testEventCode?.trim()) {
          testEventCode = metaGlobal.fields.testEventCode.trim();
        }
      }
    } catch {}
  }

  if (!pixelId || !token) return;

  const capiKey = `capi:${order.id}:${eventName}`;
  if (dispatchedOrderEvents.has(capiKey)) return;
  dispatchedOrderEvents.add(capiKey);

  const storedContext =
    order.trackingContext || splitUtmAndMetaContext(order.utmParams).trackingContext;
  const resolvedIp = isUsableClientIp(clientIp)
    ? clientIp!.trim()
    : isUsableClientIp(storedContext?.clientIp)
    ? storedContext!.clientIp!.trim()
    : undefined;
  const resolvedUa =
    userAgent?.trim() ||
    storedContext?.userAgent?.trim() ||
    'Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';

  const userData: Record<string, any> = {
    client_user_agent: resolvedUa,
    country: [sha256('mz')],
  };

  if (resolvedIp) {
    userData.client_ip_address = resolvedIp;
  }

  // Browser ID (_fbp) & Click ID (_fbc / fbclid) — MUST NOT be hashed per Meta CAPI spec
  if (storedContext?.fbp) {
    userData.fbp = storedContext.fbp;
  }
  const orderCreatedMs = order.createdAt ? new Date(order.createdAt).getTime() : Date.now();
  const resolvedFbc =
    storedContext?.fbc ||
    (storedContext?.fbclid
      ? buildFbcFromFbclid(
          storedContext.fbclid,
          Number.isFinite(orderCreatedMs) ? orderCreatedMs : Date.now()
        )
      : undefined);
  if (resolvedFbc) {
    userData.fbc = resolvedFbc;
  }

  if (order.customerEmail && order.customerEmail.includes('@')) {
    userData.em = [sha256(order.customerEmail)];
  }

  if (order.customerPhone) {
    const digitsOnly = order.customerPhone.replace(/\D/g, '');
    if (digitsOnly.length >= 9) {
      const e164Digits = digitsOnly.startsWith('258') ? digitsOnly : `258${digitsOnly.slice(-9)}`;
      userData.ph = [sha256(e164Digits)];
    }
  }

  if (order.customerName) {
    const parts = order.customerName.trim().split(/\s+/);
    const fnNorm = parts[0] ? normalizeMetaName(parts[0]) : '';
    const lnNorm = parts.length > 1 ? normalizeMetaName(parts[parts.length - 1]) : '';
    if (fnNorm) userData.fn = [sha256(fnNorm)];
    if (lnNorm) userData.ln = [sha256(lnNorm)];
  }

  const extIds = Array.from(
    new Set(
      [storedContext?.externalId, order.id]
        .filter((v): v is string => Boolean(v && v.trim()))
        .map((v) => sha256(v))
    )
  );
  if (extIds.length > 0) {
    userData.external_id = extIds;
  }

  const baseAppUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://otterfy.vercel.app';
  const eventSourceUrl = storedContext?.eventSourceUrl || `${baseAppUrl}/pay/${product.id}`;
  const resolvedEventId =
    eventName === 'InitiateCheckout' && storedContext?.initiateCheckoutEventId
      ? storedContext.initiateCheckoutEventId
      : `${eventName}_${order.id}`;

  const payload: Record<string, any> = {
    data: [
      {
        event_name: eventName,
        event_time: Math.floor(Date.now() / 1000),
        event_id: resolvedEventId,
        event_source_url: eventSourceUrl,
        action_source: 'website',
        user_data: userData,
        custom_data: {
          currency: 'MZN',
          value: Number(order.amount),
          content_ids: [product.id],
          content_type: 'product',
          content_name: product.name,
          num_items: 1,
          order_id: order.id,
        },
      },
    ],
  };

  if (testEventCode) {
    payload.test_event_code = testEventCode;
  }

  const startTime = Date.now();
  try {
    const endpoint = `https://graph.facebook.com/v21.0/${encodeURIComponent(pixelId)}/events?access_token=${encodeURIComponent(token)}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(7000),
    });

    const durationMs = Date.now() - startTime;
    const json = await res.json().catch(() => ({}));
    const hasMetaError = !res.ok || Boolean(json?.error);

    console.log(`[Meta CAPI Dispatch] Pixel ${pixelId} (${eventName}) ->`, json);

    await addWebhookLog({
      url: `meta-capi://pixel/${pixelId}`,
      event: `Meta.${eventName}`,
      orderId: order.id,
      productName: product.name,
      status: res.status,
      ok: !hasMetaError,
      durationMs,
      responsePreview: JSON.stringify(json).slice(0, 300),
      ...(hasMetaError && json?.error?.message ? { error: String(json.error.message).slice(0, 200) } : {}),
    }).catch(() => {});
  } catch (err: any) {
    const durationMs = Date.now() - startTime;
    console.warn(`[Meta CAPI Error]:`, err.message);
    await addWebhookLog({
      url: `meta-capi://pixel/${pixelId}`,
      event: `Meta.${eventName}`,
      orderId: order.id,
      productName: product.name,
      status: 0,
      ok: false,
      durationMs,
      error: err?.message || 'Erro de conexão com Meta Graph API',
    }).catch(() => {});
  }
}

/**
 * Dispatches conversion event to Utmify API
 */
export async function dispatchUtmifyOrder(
  product: TrackingProduct,
  order: OrderData
) {
  const tracking = product.tracking || product.checkoutSettings?._tracking;
  let pixelId = tracking?.utmifyPixelId;
  let token = tracking?.utmifyToken;

  // Fallback to global Utmify integration if configured in /dashboard/integrations
  if (!pixelId && !token) {
    try {
      const allIntegs = await getAllIntegrationsAsync();
      const utmifyGlobal = allIntegs.find((i) => i.id === 'utmify' && (i.status === 'Ativo' || i.fields?.apiToken));
      if (utmifyGlobal) {
        pixelId = utmifyGlobal.fields?.pixelId;
        token = utmifyGlobal.fields?.apiToken;
      }
    } catch {}
  }

  if (!pixelId && !token) return;

  const utmKey = `utmify:${order.id}:${order.status}`;
  if (dispatchedOrderEvents.has(utmKey)) return;
  dispatchedOrderEvents.add(utmKey);

  const cleanUtm = splitUtmAndMetaContext(order.utmParams).utmParams;
  const payload = {
    pixel_id: pixelId,
    token: token,
    order_id: order.id,
    product_id: product.id,
    product_name: product.name,
    amount: order.amount,
    currency: 'MZN',
    status: order.status === 'APPROVED' ? 'paid' : 'waiting_payment',
    customer_phone: order.customerPhone,
    customer_email: order.customerEmail || '',
    utm_source: cleanUtm?.source,
    utm_medium: cleanUtm?.medium,
    utm_campaign: cleanUtm?.campaign,
    utm_content: cleanUtm?.content,
    utm_term: cleanUtm?.term,
  };

  try {
    const res = await fetch('https://api.utmify.com.br/api/v1/orders', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: token ? `Bearer ${token}` : '',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(6000),
    });

    console.log(`[Utmify Dispatch] -> Status ${res.status}`);
  } catch (err: any) {
    console.warn(`[Utmify Dispatch Error]:`, err.message);
  }
}

/**
 * Unified helper to fire all approved-order side effects (Webhooks, Web Push, Meta CAPI, Utmify)
 * and await them before the serverless function returns.
 */
export async function dispatchAllApprovedOrderEvents(
  product: TrackingProduct | null | undefined,
  order: OrderData
) {
  const safeProduct: TrackingProduct = product || {
    id: order.productId || 'otterfy_product',
    name: 'Produto Otterfy',
  };
  const approvedOrder: OrderData = { ...order, status: 'APPROVED' };

  await Promise.allSettled([
    dispatchSaleWebPush(approvedOrder, safeProduct),
    dispatchProductWebhook(safeProduct, 'order.approved', approvedOrder),
    dispatchMetaCapi(safeProduct, 'Purchase', approvedOrder),
    dispatchUtmifyOrder(safeProduct, approvedOrder),
  ]);
}
