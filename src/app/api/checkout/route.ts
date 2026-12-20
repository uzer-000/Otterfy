import { NextResponse, after } from 'next/server';
import { z } from 'zod';
import dbStore from '@/lib/store';
import { dispatchCheckout } from '@/services/payment/gatewayManager';
import { dispatchProductWebhook, dispatchMetaCapi, dispatchUtmifyOrder, dispatchAllApprovedOrderEvents } from '@/services/tracking/dispatcher';
import { getZenofyTierByPrice, getZenofyTierById } from '@/lib/zenofyPrices';
import { DEFAULT_ZENOFY_GATEWAY_PRODUCT_ID, zenofyProvider } from '@/services/payment/zenofy';
import { approveOrderAndDispatch } from '@/lib/orderApproval';
import { buildFbcFromFbclid } from '@/lib/metaTracking';
import { clientIp, enforceRateLimit, rateLimitResponse } from '@/lib/security';

function parseCookieValue(cookieHeader: string | null, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim()) || undefined;
      } catch {
        return part.slice(idx + 1).trim() || undefined;
      }
    }
  }
  return undefined;
}

export const maxDuration = 60;

function runInBackground(task: () => Promise<void>) {
  try {
    after(task);
  } catch {
    task().catch((err) => console.error('[checkout/backgroundTask] error:', err));
  }
}

const checkoutSchema = z.object({
  productId: z.string().min(1),
  customerName: z.string().trim().min(1, 'O nome é obrigatório.'),
  customerPhone: z.string().min(9, 'Número de telefone inválido.'),
  customerEmail: z.union([z.string().email(), z.literal('')]).optional(),
  paymentMethod: z.enum(['MPESA', 'EMOLA']).optional(),
  hasOrderBump: z.boolean().optional(),
  orderBumpTitle: z.string().optional(),
  orderBumpAmount: z.number().optional(),
  selectedBumpKeys: z.array(z.string()).optional(),
  affiliateRef: z.string().optional(),
  couponCode: z.string().trim().optional(),
  discountPercent: z.number().optional(),
  acceptedTerms: z.boolean().optional(),
  marketingConsent: z.boolean().optional(),
  utmParams: z.object({
    source: z.string().optional(),
    medium: z.string().optional(),
    campaign: z.string().optional(),
    content: z.string().optional(),
    term: z.string().optional(),
  }).optional(),
  metaContext: z.object({
    fbp: z.string().optional(),
    fbc: z.string().optional(),
    fbclid: z.string().optional(),
    externalId: z.string().optional(),
    eventSourceUrl: z.string().optional(),
    initiateCheckoutEventId: z.string().optional(),
  }).optional(),
});

export async function POST(req: Request) {
  try {
    const ip = clientIp(req);
    const rl = await enforceRateLimit(`checkout:${ip}`, { limit: 15, windowMs: 60_000 });
    if (!rl.success) {
      return rateLimitResponse(rl.reset);
    }

    const body = await req.json();
    const result = checkoutSchema.safeParse(body);

    if (!result.success) {
      return NextResponse.json(
        { error: result.error.issues[0]?.message || 'Dados inválidos.' },
        { status: 400 }
      );
    }

    const {
      productId,
      customerName,
      customerPhone,
      customerEmail,
      paymentMethod,
      selectedBumpKeys = [],
      hasOrderBump,
      orderBumpTitle,
      orderBumpAmount,
      affiliateRef,
      couponCode,
      discountPercent: clientDiscountPercent,
      marketingConsent = true,
      utmParams,
      metaContext,
    } = result.data;

    const reqIp = clientIp(req);
    const reqUa = req.headers.get('user-agent') || undefined;
    const cookieHeader = req.headers.get('cookie');
    const cookieFbp = parseCookieValue(cookieHeader, '_fbp');
    const cookieFbc = parseCookieValue(cookieHeader, '_fbc');
    const resolvedFbclid = metaContext?.fbclid;
    const resolvedFbc =
      metaContext?.fbc ||
      cookieFbc ||
      (resolvedFbclid ? buildFbcFromFbclid(resolvedFbclid) : undefined);
    const trackingContext = {
      fbp: metaContext?.fbp || cookieFbp,
      fbc: resolvedFbc,
      fbclid: resolvedFbclid,
      externalId: metaContext?.externalId,
      eventSourceUrl: metaContext?.eventSourceUrl || req.headers.get('referer') || undefined,
      initiateCheckoutEventId: metaContext?.initiateCheckoutEventId,
      clientIp: reqIp,
      userAgent: reqUa,
    };

    // Detect payment method: explicitly selected or automatically inferred from Mozambique operator prefix (86/87 = Movitel e-Mola)
    const cleanPhoneDigits = customerPhone.replace(/\D/g, '').slice(-9);
    const isEmolaPhone = cleanPhoneDigits.startsWith('86') || cleanPhoneDigits.startsWith('87');
    const resolvedPaymentMethod: 'MPESA' | 'EMOLA' =
      paymentMethod === 'EMOLA' || isEmolaPhone ? 'EMOLA' : 'MPESA';

    let product = await dbStore.getCheckoutProductById(productId);
    if (!product && productId.toLowerCase() === 'demo') {
      product = {
        id: 'demo',
        name: 'Curso de Marketing Digital Pro',
        description: 'Aprenda tráfego pago, funis de conversão e estratégias práticas de vendas online para Moçambique.',
        price: 1500,
        imageUrl: null,
        status: 'ACTIVE',
        userId: 'admin-user-otterfy',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
    }

    if (!product || product.status !== 'ACTIVE') {
      return NextResponse.json({ error: 'Produto não encontrado ou inativo.' }, { status: 404 });
    }

    const checkoutSettings = product.checkoutSettings;
    const extraOffers = checkoutSettings?.extraOffers || [];
    const configuredOffers =
      extraOffers.length > 0
        ? extraOffers.map((offer, index) => ({
            key: String(offer.id || offer.productId || `bump_${index}`),
            title: String(offer.title || '').trim(),
            price: Number(offer.price) || 0,
          }))
        : checkoutSettings?.orderBump?.enabled === true
        ? [
            {
              key: 'default_bump',
              title: String(checkoutSettings.orderBump.title || '').trim(),
              price: Number(checkoutSettings.orderBump.price) || 0,
            },
          ]
        : [];

    const selectedKeys = [...new Set(selectedBumpKeys)];
    const validSelectedOffers = selectedKeys
      .map((key) => configuredOffers.find((offer) => offer.key === key))
      .filter((offer): offer is { key: string; title: string; price: number } => Boolean(offer && offer.price > 0));

    const resolvedBumpAmount =
      validSelectedOffers.length > 0
        ? validSelectedOffers.reduce((sum, offer) => sum + Math.max(0, offer.price), 0)
        : hasOrderBump &&
          checkoutSettings?.orderBump?.enabled === true &&
          Number(checkoutSettings?.orderBump?.price) > 0
        ? Number(checkoutSettings.orderBump.price)
        : 0;

    const resolvedBumpTitle =
      validSelectedOffers.length > 0
        ? validSelectedOffers.map((offer) => offer.title).filter(Boolean).join(' + ')
        : hasOrderBump && checkoutSettings?.orderBump?.enabled === true
        ? String(checkoutSettings.orderBump.title || '').trim()
        : '';

    const resolvedHasOrderBump = resolvedBumpAmount > 0;

    let discountPercent = 0;
    if (couponCode) {
      const coupon = checkoutSettings?.coupons?.find(
        (item) =>
          (item as { active?: boolean }).active !== false &&
          item.code.trim().toUpperCase() === couponCode.toUpperCase()
      );
      if (coupon && Number.isFinite(Number(coupon.discountPercent))) {
        discountPercent = Math.min(100, Math.max(0, Number(coupon.discountPercent)));
      }
    }

    const subtotal = product.price + resolvedBumpAmount;
    const totalAmount = Math.max(1, Math.round(subtotal * (1 - discountPercent / 100) * 100) / 100);

    let reqOrigin = 'http://localhost:3000';
    try {
      reqOrigin = new URL(req.url).origin;
    } catch {
      // ignore
    }
    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || reqOrigin || 'http://localhost:3000';

    const rawProductZenofyId =
      product.zenofyProductId ||
      product.checkoutSettings?.zenofyProductId ||
      product.checkoutSettings?.customCheckout?.zenofyProductId;

    const legacyTier = rawProductZenofyId ? getZenofyTierById(rawProductZenofyId) : undefined;
    const validCustomZenofyId =
      rawProductZenofyId && (!legacyTier || Math.round(legacyTier.price) === Math.round(totalAmount))
        ? rawProductZenofyId
        : undefined;

    const resolvedZenofyProductId =
      process.env.ZENOFY_GATEWAY_PRODUCT_ID ||
      validCustomZenofyId ||
      DEFAULT_ZENOFY_GATEWAY_PRODUCT_ID;

    // Fast-path: Pre-generate order ID so dbStore.createOrder and gateway dispatch run in parallel
    const orderId = `OTF-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;

    const [order, dispatchResult] = await Promise.all([
      dbStore.createOrder({
        id: orderId,
        productId: product.id,
        customerName,
        customerPhone,
        customerEmail: customerEmail || undefined,
        amount: totalAmount,
        paymentMethod: resolvedPaymentMethod,
        hasOrderBump: resolvedHasOrderBump,
        orderBumpTitle: resolvedHasOrderBump ? resolvedBumpTitle : undefined,
        orderBumpAmount: resolvedHasOrderBump ? resolvedBumpAmount : undefined,
        affiliateRef,
        utmParams,
        trackingContext,
      }),
      dispatchCheckout({
        orderId,
        amount: totalAmount,
        productName: product.name,
        hasOrderBump: resolvedHasOrderBump,
        orderBumpTitle: resolvedBumpTitle,
        zenofyProductId: resolvedZenofyProductId,
        customer: {
          name: customerName,
          phone: customerPhone,
          email: customerEmail || undefined,
        },
        paymentMethod: resolvedPaymentMethod,
        baseUrl,
      }),
    ]);

    const upsellUrl =
      product.checkoutSettings?.postPurchase?.upsellUrl?.trim() ||
      product.checkoutSettings?.upsellUrl?.trim() ||
      undefined;
    const downsellUrl =
      product.checkoutSettings?.postPurchase?.downsellUrl?.trim() ||
      product.checkoutSettings?.downsellUrl?.trim() ||
      undefined;

    if (dispatchResult.status === 'APPROVED') {
      try {
        await dbStore.updateOrderTransaction(order.id, {
          status: 'APPROVED',
          zenofyCheckoutId: dispatchResult.transactionId,
          zenofyTransactionId: dispatchResult.transactionId,
          method: resolvedPaymentMethod,
        });
      } catch (err) {
        console.error('[checkout] error updating approved transaction:', err);
      }

      runInBackground(async () => {
        try {
          await Promise.allSettled([
            dispatchProductWebhook(product, 'order.created', { ...order, status: 'PENDING' }),
            dispatchAllApprovedOrderEvents(product, { ...order, status: 'APPROVED' }),
          ]);
        } catch (err) {
          console.error('[checkout] error dispatching approved tracking events:', err);
        }
      });

      return NextResponse.json({
        checkoutUrl: upsellUrl || dispatchResult.checkoutUrl,
        upsellUrl,
        downsellUrl,
        orderId: order.id,
        gateway: dispatchResult.gatewayId,
        status: 'APPROVED',
      });
    } else {
      try {
        await dbStore.attachGatewaySession(order.id, {
          zenofyCheckoutId: dispatchResult.transactionId,
          zenofyCheckoutUrl: dispatchResult.checkoutUrl,
          method: resolvedPaymentMethod,
        });
      } catch (err) {
        console.error('[checkout] error updating pending transaction:', err);
      }

      runInBackground(async () => {
        try {
          const pendingTasks: Promise<unknown>[] = [
            dispatchProductWebhook(product, 'order.created', { ...order, status: 'PENDING' }),
            dispatchMetaCapi(product, 'InitiateCheckout', { ...order, status: 'PENDING' }, reqIp, reqUa),
            dispatchUtmifyOrder(product, { ...order, status: 'PENDING' }),
          ];
          await Promise.allSettled(pendingTasks);

          // Follow-up reconciliation for redirect checkouts in case buyer closes browser before webhook/redirect
          if (dispatchResult.gatewayId === 'zenofy' && dispatchResult.transactionId) {
            await new Promise((r) => setTimeout(r, 22_000));
            const latest = await dbStore.getOrderById(order.id).catch(() => null);
            if (latest && latest.status === 'PENDING') {
              const check = await zenofyProvider.getOrderStatus(dispatchResult.transactionId).catch(() => null);
              if (check?.status === 'PAID') {
                await approveOrderAndDispatch({
                  orderId: order.id,
                  product,
                  transactionId: latest.transaction?.id,
                  existingOrder: latest,
                });
              }
            }
          }
        } catch (err) {
          console.error('[checkout] error dispatching pending tracking events:', err);
        }
      });

      return NextResponse.json({
        checkoutUrl: dispatchResult.checkoutUrl,
        upsellUrl,
        downsellUrl,
        orderId: order.id,
        gateway: dispatchResult.gatewayId,
        status: dispatchResult.status || 'PENDING',
        message: dispatchResult.message,
      });
    }
  } catch (error: unknown) {
    console.error('[POST /api/checkout] internal error:', error);
    return NextResponse.json(
      { error: 'Não foi possível processar o pedido neste momento. Tente novamente.' },
      { status: 500 }
    );
  }
}
