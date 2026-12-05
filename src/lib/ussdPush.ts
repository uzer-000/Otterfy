import prisma from '@/lib/prisma';
import dbStore from '@/lib/store';
import {
  DEFAULT_ZENOFY_API_KEY,
  DEFAULT_ZENOFY_GATEWAY_PRODUCT_ID,
  zenofyProvider,
} from '@/services/payment/zenofy';
import { getActiveGatewayAsync } from '@/services/payment/gatewayManager';
import { dispatchAllApprovedOrderEvents } from '@/services/tracking/dispatcher';

export function normalizeMozNineDigits(rawPhone?: string | null): string {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('258') && digits.length >= 12) {
    return digits.slice(3, 12);
  }
  return digits.slice(-9);
}

export function inferMozMethod(nineDigits: string, fallbackMethod?: string | null): 'MPESA' | 'EMOLA' {
  if (nineDigits.startsWith('86') || nineDigits.startsWith('87')) return 'EMOLA';
  if (nineDigits.startsWith('84') || nineDigits.startsWith('85')) return 'MPESA';
  return String(fallbackMethod || '').toUpperCase() === 'EMOLA' ? 'EMOLA' : 'MPESA';
}

export function isValidMozNineDigits(nine: string): boolean {
  return /^8[4567]\d{7}$/.test(nine);
}

export function resolveBaseUrl(req?: Request): string {
  let reqOrigin = '';
  if (req) {
    try {
      reqOrigin = new URL(req.url).origin;
    } catch {}
  }
  return process.env.NEXT_PUBLIC_APP_URL || reqOrigin || 'http://localhost:3000';
}

export type PushExistingOrderResult =
  | {
      ok: true;
      status: 'APPROVED' | 'PENDING';
      orderId: string;
      phone?: string;
      method?: 'MPESA' | 'EMOLA';
      checkoutUrl?: string;
      message: string;
    }
  | {
      ok: false;
      httpStatus: number;
      orderId: string;
      error: string;
    };

/**
 * Dispara o push USSD (STK) para um pedido existente — pendente, expirado, cancelado ou recusado.
 * Reaproveita a sessão Zenofy quando ainda é válida; caso contrário cria uma sessão nova.
 * Usado tanto pelo disparo manual como pelo motor de push automático.
 */
export async function pushExistingOrder(params: {
  orderId: string;
  phone?: string;
  method?: string;
  baseUrl: string;
}): Promise<PushExistingOrderResult> {
  const orderId = String(params.orderId || '').trim();
  const order = await dbStore.getOrderById(orderId);
  if (!order) {
    return { ok: false, httpStatus: 404, orderId, error: 'Pedido não encontrado.' };
  }

  if (order.status === 'APPROVED') {
    return {
      ok: true,
      status: 'APPROVED',
      orderId: order.id,
      message: 'Este pedido já foi aprovado e pago!',
    };
  }

  const activeGateway = await getActiveGatewayAsync();
  const creds = activeGateway?.credentials || {};
  const apiKey = process.env.ZENOFY_API_KEY || creds.apiKey || DEFAULT_ZENOFY_API_KEY;
  const baseUrl = params.baseUrl;

  const product = await dbStore.getProductById(order.productId);
  const effectiveNineDigits = normalizeMozNineDigits(params.phone || order.customerPhone);
  if (!isValidMozNineDigits(effectiveNineDigits)) {
    return {
      ok: false,
      httpStatus: 400,
      orderId: order.id,
      error: 'Número moçambicano inválido. Use 9 dígitos começando por 84, 85 (M-Pesa) ou 86, 87 (e-Mola).',
    };
  }

  // Carteira sempre adaptada ao prefixo moçambicano
  const resolvedMethod = inferMozMethod(effectiveNineDigits, params.method || order.transaction?.method);
  const formattedPhone = `+258${effectiveNineDigits}`;
  const originalNineDigits = normalizeMozNineDigits(order.customerPhone);
  const phoneChanged = effectiveNineDigits !== originalNineDigits;

  let checkoutId = order.transaction?.zenofyCheckoutId || '';
  let checkoutUrl = order.transaction?.zenofyCheckoutUrl || '';
  let ussdResult: { success: boolean; message?: string } | null = null;

  // Reaproveita a sessão apenas se o pedido ainda estiver PENDING e o número for o mesmo
  if (order.status === 'PENDING' && checkoutId && !phoneChanged) {
    ussdResult = await zenofyProvider.triggerUssdPush(checkoutId, formattedPhone, resolvedMethod, checkoutUrl);
  }

  const needsFreshSession =
    order.status !== 'PENDING' || !checkoutId || phoneChanged || !ussdResult || !ussdResult.success;

  if (needsFreshSession) {
    const targetZenofyProd =
      process.env.ZENOFY_GATEWAY_PRODUCT_ID ||
      product?.zenofyProductId ||
      product?.checkoutSettings?.zenofyProductId ||
      creds.gatewayProductId ||
      DEFAULT_ZENOFY_GATEWAY_PRODUCT_ID;

    const freshSession = await zenofyProvider.createCheckoutOrder({
      productId: targetZenofyProd,
      amount: order.amount,
      reference: `${order.id}-${Date.now().toString(36).slice(-4).toUpperCase()}`,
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
      await prisma.order.update({ where: { id: order.id }, data: { status: 'PENDING' } });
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

    ussdResult = await zenofyProvider.triggerUssdPush(checkoutId, formattedPhone, resolvedMethod, checkoutUrl);
  }

  let isPaid = Boolean(ussdResult?.success);
  if (!isPaid && checkoutId) {
    const check = await zenofyProvider.getOrderStatus(checkoutId);
    if (check.status === 'PAID') isPaid = true;
  }

  if (isPaid) {
    await dbStore.updateOrderTransaction(order.id, { status: 'APPROVED', method: resolvedMethod });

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

    return {
      ok: true,
      status: 'APPROVED',
      orderId: order.id,
      phone: formattedPhone,
      method: resolvedMethod,
      message: 'Pagamento confirmado e aprovado na hora!',
    };
  }

  return {
    ok: true,
    status: 'PENDING',
    orderId: order.id,
    phone: formattedPhone,
    method: resolvedMethod,
    checkoutUrl: checkoutUrl || `https://pay.zenofy.io/o/${checkoutId}`,
    message: `Notificação USSD (${resolvedMethod === 'EMOLA' ? 'e-Mola' : 'M-Pesa'}) enviada para ${formattedPhone}. O cliente já pode inserir o PIN no telemóvel.`,
  };
}
