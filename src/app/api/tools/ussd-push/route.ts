import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import dbStore from '@/lib/store';
import { syncPendingOrdersLifecycle } from '@/lib/orderSync';
import { isLostOrderStatus } from '@/lib/orderLifecycle';
import {
  DEFAULT_ZENOFY_API_KEY,
  DEFAULT_ZENOFY_GATEWAY_PRODUCT_ID,
  zenofyProvider,
} from '@/services/payment/zenofy';
import { getActiveGatewayAsync } from '@/services/payment/gatewayManager';
import { dispatchAllApprovedOrderEvents } from '@/services/tracking/dispatcher';
import { requireAdminResponse } from '@/lib/security';

export const maxDuration = 60;

function normalizeMozNineDigits(rawPhone?: string | null): string {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('258') && digits.length >= 12) {
    return digits.slice(3, 12);
  }
  return digits.slice(-9);
}

function inferMozMethod(nineDigits: string, fallbackMethod?: string | null): 'MPESA' | 'EMOLA' {
  if (nineDigits.startsWith('86') || nineDigits.startsWith('87')) return 'EMOLA';
  if (nineDigits.startsWith('84') || nineDigits.startsWith('85')) return 'MPESA';
  return String(fallbackMethod || '').toUpperCase() === 'EMOLA' ? 'EMOLA' : 'MPESA';
}

export async function GET() {
  try {
    const unauthorized = await requireAdminResponse();
    if (unauthorized) return unauthorized;

    await syncPendingOrdersLifecycle();
    const allOrders = await dbStore.getOrders();

    const recoverable = allOrders.filter(
      (o) => o.status === 'PENDING' || isLostOrderStatus(o.status)
    );

    const items = recoverable.map((o) => {
      const nine = normalizeMozNineDigits(o.customerPhone);
      const method = inferMozMethod(nine, o.transaction?.method);
      return {
        id: o.id,
        productId: o.productId,
        productName: o.product?.name || 'Produto Digital',
        productImageUrl: o.product?.imageUrl || null,
        customerName: o.customerName || 'Cliente',
        customerPhone: o.customerPhone || '',
        phoneNineDigits: nine,
        customerEmail: o.customerEmail || null,
        amount: Number(o.amount) || 0,
        status: o.status,
        method,
        hasOrderBump: Boolean(o.hasOrderBump),
        orderBumpTitle: o.orderBumpTitle || null,
        zenofyCheckoutId: o.transaction?.zenofyCheckoutId || null,
        zenofyCheckoutUrl: o.transaction?.zenofyCheckoutUrl || null,
        createdAt: o.createdAt,
        updatedAt: o.updatedAt,
      };
    });

    const pendingCount = items.filter((i) => i.status === 'PENDING').length;
    const lostCount = items.filter((i) => isLostOrderStatus(i.status)).length;
    const recoverableAmount = items.reduce((s, i) => s + i.amount, 0);

    return NextResponse.json({
      success: true,
      items,
      summary: {
        total: items.length,
        pendingCount,
        lostCount,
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
    const orderId = String(body.orderId || '').trim();

    if (!orderId) {
      return NextResponse.json({ error: 'ID do pedido é obrigatório.' }, { status: 400 });
    }

    const order = await dbStore.getOrderById(orderId);
    if (!order) {
      return NextResponse.json({ error: 'Pedido não encontrado.' }, { status: 404 });
    }

    if (order.status === 'APPROVED') {
      return NextResponse.json({
        success: true,
        status: 'APPROVED',
        orderId: order.id,
        message: 'Este pedido já foi aprovado e pago!',
      });
    }

    const product = await dbStore.getProductById(order.productId);
    const targetNineDigits = normalizeMozNineDigits(body.phone || order.customerPhone);
    if (!/^8[4567]\d{7}$/.test(targetNineDigits)) {
      return NextResponse.json(
        { error: 'Número moçambicano inválido. Use 9 dígitos começando por 84, 85 (M-Pesa) ou 86, 87 (e-Mola).' },
        { status: 400 }
      );
    }

    const resolvedMethod: 'MPESA' | 'EMOLA' =
      body.method === 'MPESA' || body.method === 'EMOLA'
        ? body.method
        : inferMozMethod(targetNineDigits, order.transaction?.method);

    const formattedPhone = `+258${targetNineDigits}`;
    const originalNineDigits = normalizeMozNineDigits(order.customerPhone);
    const phoneChanged = targetNineDigits !== originalNineDigits;

    let checkoutId = order.transaction?.zenofyCheckoutId || '';
    let checkoutUrl = order.transaction?.zenofyCheckoutUrl || '';
    let ussdResult: { success: boolean; message?: string } | null = null;

    // 1. Try existing Zenofy checkout session first if number did not change
    if (checkoutId && !phoneChanged) {
      ussdResult = await zenofyProvider.triggerUssdPush(
        checkoutId,
        formattedPhone,
        resolvedMethod,
        checkoutUrl
      );
    }

    const sessionUnavailable =
      !checkoutId ||
      phoneChanged ||
      (ussdResult &&
        !ussdResult.success &&
        /não encontrado|expirad|inválid/i.test(ussdResult.message || ''));

    // 2. If session expired / missing / phone changed, spin up a fresh Zenofy session and trigger STK Push
    if (sessionUnavailable) {
      const activeGateway = await getActiveGatewayAsync();
      const creds = activeGateway?.credentials || {};
      const apiKey = process.env.ZENOFY_API_KEY || creds.apiKey || DEFAULT_ZENOFY_API_KEY;
      const targetZenofyProd =
        process.env.ZENOFY_GATEWAY_PRODUCT_ID ||
        product?.zenofyProductId ||
        product?.checkoutSettings?.zenofyProductId ||
        creds.gatewayProductId ||
        DEFAULT_ZENOFY_GATEWAY_PRODUCT_ID;

      let reqOrigin = 'http://localhost:3000';
      try {
        reqOrigin = new URL(req.url).origin;
      } catch {}
      const baseUrl = process.env.NEXT_PUBLIC_APP_URL || reqOrigin || 'http://localhost:3000';

      const freshSession = await zenofyProvider.createCheckoutOrder({
        productId: targetZenofyProd,
        amount: order.amount,
        reference: `${order.id}-${Date.now().toString(36).slice(-3).toUpperCase()}`,
        description: product?.name || 'Pedido Otterfy',
        customer: {
          name: order.customerName || 'Cliente Otterfy',
          phone: formattedPhone,
          email: order.customerEmail || undefined,
        },
        apiKey,
        successUrl: `${baseUrl}/pay/success?ref=${order.id}`,
        cancelUrl: `${baseUrl}/pay/cancel?ref=${order.id}`,
      });

      checkoutId = freshSession.checkout_id;
      checkoutUrl = freshSession.checkout_url;

      await dbStore
        .updateOrderTransaction(order.id, {
          status: 'PENDING',
          zenofyCheckoutId: checkoutId,
          zenofyCheckoutUrl: checkoutUrl,
          method: resolvedMethod,
        })
        .catch(() => {});

      try {
        await prisma.order.update({
          where: { id: order.id },
          data: { status: 'PENDING' },
        });
        if (order.transaction?.id) {
          await prisma.transaction.update({
            where: { id: order.transaction.id },
            data: {
              status: 'PENDING',
              zenofyCheckoutId: checkoutId,
              zenofyCheckoutUrl: checkoutUrl,
              method: resolvedMethod,
            },
          });
        }
      } catch {}

      ussdResult = await zenofyProvider.triggerUssdPush(
        checkoutId,
        formattedPhone,
        resolvedMethod,
        checkoutUrl
      );
    }

    // Re-check status immediately in case customer authorized quickly
    let isPaid = Boolean(ussdResult?.success);
    if (!isPaid && checkoutId) {
      const check = await zenofyProvider.getOrderStatus(checkoutId);
      if (check.status === 'PAID') {
        isPaid = true;
      }
    }

    if (isPaid) {
      await dbStore.updateOrderTransaction(order.id, {
        status: 'APPROVED',
        method: resolvedMethod,
      });

      if (order.transaction?.id) {
        try {
          await prisma.$transaction([
            prisma.order.update({ where: { id: order.id }, data: { status: 'APPROVED' } }),
            prisma.transaction.update({
              where: { id: order.transaction.id },
              data: { status: 'APPROVED', method: resolvedMethod },
            }),
          ]);
        } catch {}
      }

      await dispatchAllApprovedOrderEvents(product, { ...order, status: 'APPROVED' });

      return NextResponse.json({
        success: true,
        status: 'APPROVED',
        orderId: order.id,
        phone: formattedPhone,
        method: resolvedMethod,
        message: 'Pagamento confirmado e aprovado na hora!',
      });
    }

    return NextResponse.json({
      success: true,
      pushed: true,
      status: 'PENDING',
      orderId: order.id,
      phone: formattedPhone,
      method: resolvedMethod,
      checkoutUrl: checkoutUrl || `https://pay.zenofy.io/o/${checkoutId}`,
      message:
        ussdResult?.message ||
        `Notificação USSD (${resolvedMethod}) enviada para ${formattedPhone}. O cliente já pode inserir o PIN no telemóvel.`,
    });
  } catch (error) {
    console.error('[POST /api/tools/ussd-push] error:', error);
    return NextResponse.json(
      { error: 'Não foi possível disparar o push USSD agora. Tente novamente em instantes.' },
      { status: 500 }
    );
  }
}
