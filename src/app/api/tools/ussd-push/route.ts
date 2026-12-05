import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import dbStore from '@/lib/store';
import { syncPendingOrdersLifecycle } from '@/lib/orderSync';
import {
  DEFAULT_ZENOFY_API_KEY,
  DEFAULT_ZENOFY_GATEWAY_PRODUCT_ID,
  zenofyProvider,
} from '@/services/payment/zenofy';
import { getActiveGatewayAsync } from '@/services/payment/gatewayManager';
import { dispatchAllApprovedOrderEvents } from '@/services/tracking/dispatcher';
import { requireAdminResponse } from '@/lib/security';
import {
  inferMozMethod,
  normalizeMozNineDigits,
  pushExistingOrder,
  resolveBaseUrl,
} from '@/lib/ussdPush';
import {
  classifyRecoverableOrders,
  computeAutoSchedule,
  getAutoPushSettings,
  getAutoPushState,
  recordPushAttempt,
} from '@/lib/ussdAutoPush';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET() {
  try {
    const unauthorized = await requireAdminResponse();
    if (unauthorized) return unauthorized;

    await syncPendingOrdersLifecycle();
    const [allOrders, allProducts, settings, state] = await Promise.all([
      dbStore.getOrders(),
      dbStore.getProducts(),
      getAutoPushSettings(),
      getAutoPushState(),
    ]);

    const nowMs = Date.now();
    const { pending, abandoned } = classifyRecoverableOrders(allOrders, nowMs);
    const items = [...pending, ...abandoned].map((item) => ({
      ...item,
      auto: computeAutoSchedule(item, settings, state, nowMs),
    }));

    const recoverableAmount = items.reduce((s, i) => s + i.amount, 0);

    return NextResponse.json({
      success: true,
      items,
      products: allProducts.map((p) => ({
        id: p.id,
        name: p.name,
        price: Number(p.price) || 0,
        imageUrl: p.imageUrl || null,
      })),
      summary: {
        total: items.length,
        pendingCount: pending.length,
        lostCount: abandoned.length,
        recoverableAmount,
      },
    });
  } catch (err) {
    console.error('[GET /api/tools/ussd-push] error:', err);
    return NextResponse.json({ error: 'Erro ao carregar pedidos para Push USSD.' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const unauthorized = await requireAdminResponse();
    if (unauthorized) return unauthorized;

    const body = await req.json().catch(() => ({}));
    const baseUrl = resolveBaseUrl(req);

    // =========================================================================
    // MODE B: PUSH FOR AN EXISTING CART / ORDER (EVEN IF EXPIRED OR LOST)
    // =========================================================================
    if (body.orderId) {
      const orderBefore = await dbStore.getOrderById(String(body.orderId)).catch(() => null);
      const originalCategory = orderBefore?.status === 'PENDING' ? 'pending' : 'abandoned';

      const result = await pushExistingOrder({
        orderId: String(body.orderId),
        phone: body.phone,
        method: body.method,
        baseUrl,
      });

      // Regista o envio manual para o motor automático respeitar o intervalo a partir daqui
      await recordPushAttempt({
        orderId: String(body.orderId),
        source: 'manual',
        status: result.ok ? result.status : 'ERROR',
        message: result.ok ? result.message : result.error,
        item: orderBefore
          ? {
              id: orderBefore.id,
              customerName: orderBefore.customerName || 'Cliente',
              phoneNineDigits: normalizeMozNineDigits(body.phone || orderBefore.customerPhone),
              amount: Number(orderBefore.amount) || 0,
              category: originalCategory,
            }
          : undefined,
      }).catch(() => {});

      if (!result.ok) {
        return NextResponse.json({ error: result.error }, { status: result.httpStatus });
      }
      return NextResponse.json({
        success: true,
        ...(result.status === 'PENDING' ? { pushed: true } : {}),
        status: result.status,
        orderId: result.orderId,
        phone: result.phone,
        method: result.method,
        checkoutUrl: result.checkoutUrl,
        message: result.message,
      });
    }

    const targetNineDigits = normalizeMozNineDigits(body.phone);
    const activeGateway = await getActiveGatewayAsync();
    const creds = activeGateway?.credentials || {};
    const apiKey = process.env.ZENOFY_API_KEY || creds.apiKey || DEFAULT_ZENOFY_API_KEY;

    // =========================================================================
    // MODE A: DIRECT PUSH TO ANY PHONE NUMBER (M-Pesa 84/85 or e-Mola 86/87)
    // =========================================================================
    {
      if (!/^8[4567]\d{7}$/.test(targetNineDigits)) {
        return NextResponse.json(
          { error: 'Número moçambicano inválido. Insira 9 dígitos começando por 84, 85 (M-Pesa) ou 86, 87 (e-Mola).' },
          { status: 400 }
        );
      }

      const resolvedMethod = inferMozMethod(targetNineDigits, body.method);
      const formattedPhone = `+258${targetNineDigits}`;

      const allProducts = await dbStore.getProducts();
      const requestedProduct = body.productId
        ? allProducts.find((p) => p.id === String(body.productId))
        : allProducts.find((p) => p.status === 'ACTIVE') || allProducts[0];

      if (!requestedProduct) {
        return NextResponse.json(
          { error: 'Crie ou selecione pelo menos um produto para associar ao Push USSD.' },
          { status: 400 }
        );
      }

      const customAmt = Number(body.amount);
      const amount = Number.isFinite(customAmt) && customAmt >= 1 ? Math.round(customAmt * 100) / 100 : requestedProduct.price;
      const customerName = String(body.customerName || '').trim() || 'Cliente Push USSD';
      const orderId = `OTF-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;

      const targetZenofyProd =
        process.env.ZENOFY_GATEWAY_PRODUCT_ID ||
        requestedProduct.zenofyProductId ||
        requestedProduct.checkoutSettings?.zenofyProductId ||
        creds.gatewayProductId ||
        DEFAULT_ZENOFY_GATEWAY_PRODUCT_ID;

      const [order, freshSession] = await Promise.all([
        dbStore.createOrder({
          id: orderId,
          productId: requestedProduct.id,
          customerName,
          customerPhone: formattedPhone,
          amount,
          paymentMethod: resolvedMethod,
        }),
        zenofyProvider.createCheckoutOrder({
          productId: targetZenofyProd,
          amount,
          reference: orderId,
          description: requestedProduct.name,
          customer: {
            name: customerName,
            phone: formattedPhone,
          },
          apiKey,
          successUrl: `${baseUrl}/pay/success?ref=${orderId}`,
          cancelUrl: `${baseUrl}/pay/cancel?ref=${orderId}`,
        }),
      ]);

      await dbStore
        .updateOrderTransaction(order.id, {
          status: 'PENDING',
          zenofyCheckoutId: freshSession.checkout_id,
          zenofyCheckoutUrl: freshSession.checkout_url,
          method: resolvedMethod,
        })
        .catch(() => {});

      const ussdResult = await zenofyProvider.triggerUssdPush(
        freshSession.checkout_id,
        formattedPhone,
        resolvedMethod,
        freshSession.checkout_url
      );

      let isPaid = Boolean(ussdResult.success);
      if (!isPaid) {
        const check = await zenofyProvider.getOrderStatus(freshSession.checkout_id);
        if (check.status === 'PAID') isPaid = true;
      }

      if (isPaid) {
        await dbStore.updateOrderTransaction(order.id, { status: 'APPROVED', method: resolvedMethod });
        try {
          await prisma.order.update({ where: { id: order.id }, data: { status: 'APPROVED' } });
          if (order.transaction?.id) {
            await prisma.transaction.update({
              where: { id: order.transaction.id },
              data: { status: 'APPROVED', method: resolvedMethod },
            });
          }
        } catch {}
        await dispatchAllApprovedOrderEvents(requestedProduct, { ...order, status: 'APPROVED' });
        await recordPushAttempt({
          orderId: order.id,
          source: 'manual',
          status: 'APPROVED',
          message: 'Pagamento confirmado e aprovado na hora!',
          item: {
            id: order.id,
            customerName,
            phoneNineDigits: targetNineDigits,
            amount,
            category: 'pending',
          },
        }).catch(() => {});

        return NextResponse.json({
          success: true,
          status: 'APPROVED',
          orderId: order.id,
          phone: formattedPhone,
          method: resolvedMethod,
          message: 'Pagamento confirmado e aprovado na hora!',
        });
      }

      const pendingMessage = `Pop-up ${resolvedMethod === 'EMOLA' ? 'e-Mola' : 'M-Pesa'} enviado para ${formattedPhone}. A aguardar confirmação do PIN...`;
      await recordPushAttempt({
        orderId: order.id,
        source: 'manual',
        status: 'PENDING',
        message: pendingMessage,
        item: {
          id: order.id,
          customerName,
          phoneNineDigits: targetNineDigits,
          amount,
          category: 'pending',
        },
      }).catch(() => {});

      return NextResponse.json({
        success: true,
        pushed: true,
        status: 'PENDING',
        orderId: order.id,
        phone: formattedPhone,
        method: resolvedMethod,
        checkoutUrl: freshSession.checkout_url,
        message: pendingMessage,
      });
    }

  } catch (error) {
    console.error('[POST /api/tools/ussd-push] error:', error);
    return NextResponse.json(
      { error: 'Não foi possível disparar o push USSD agora. Tente novamente em instantes.' },
      { status: 500 }
    );
  }
}
