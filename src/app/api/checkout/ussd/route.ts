import { NextResponse, after } from 'next/server';
import dbStore from '@/lib/store';
import { zenofyProvider } from '@/services/payment/zenofy';
import { approveOrderAndDispatch } from '@/lib/orderApproval';
import { clientIp, enforceRateLimit, rateLimitResponse } from '@/lib/security';

export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    const ipLimit = await enforceRateLimit(`checkout-ussd:ip:${clientIp(req)}`, {
      limit: 12,
      windowMs: 60_000,
    });
    if (!ipLimit.success) return rateLimitResponse(ipLimit.reset);

    const body = await req.json().catch(() => ({}));
    const orderId = String(body.orderId || body.ref || '').trim();

    if (!orderId) {
      return NextResponse.json({ error: 'ID da encomenda obrigatório.' }, { status: 400 });
    }

    const orderLimit = await enforceRateLimit(`checkout-ussd:order:${orderId}`, {
      limit: 6,
      windowMs: 300_000,
    });
    if (!orderLimit.success) return rateLimitResponse(orderLimit.reset);

    const order = await dbStore.getOrderById(orderId);
    if (!order) {
      return NextResponse.json({ error: 'Encomenda não encontrada.' }, { status: 404 });
    }

    const product = await dbStore.getProductById(order.productId);
    const configuredUpsellUrl =
      product?.checkoutSettings?.postPurchase?.upsellUrl?.trim() ||
      product?.checkoutSettings?.upsellUrl?.trim();

    if (order.status === 'APPROVED') {
      return NextResponse.json({
        success: true,
        status: 'APPROVED',
        orderId: order.id,
        upsellUrl: configuredUpsellUrl,
      });
    }

    if (order.status !== 'PENDING') {
      return NextResponse.json(
        { error: 'Este pedido já não está pendente para pagamento via checkout.' },
        { status: 409 }
      );
    }

    const zenofyCheckoutId = order.transaction?.zenofyCheckoutId;
    if (!zenofyCheckoutId) {
      return NextResponse.json(
        { error: 'Sessão Zenofy não encontrada para esta encomenda.' },
        { status: 400 }
      );
    }

    const ussdResult = await zenofyProvider.triggerUssdPush(
      zenofyCheckoutId,
      order.customerPhone,
      (order.transaction?.method as 'MPESA' | 'EMOLA') || 'MPESA',
      order.transaction?.zenofyCheckoutUrl
    );

    // Check if the USSD push completed and was paid
    let isPaid = ussdResult.success;
    if (!isPaid) {
      const check = await zenofyProvider.getOrderStatus(zenofyCheckoutId);
      if (check.status === 'PAID') {
        isPaid = true;
      }
    }

    if (isPaid) {
      await approveOrderAndDispatch({
        orderId: order.id,
        product,
        transactionId: order.transaction?.id,
        existingOrder: order,
      });

      return NextResponse.json({
        success: true,
        status: 'APPROVED',
        orderId: order.id,
        upsellUrl: configuredUpsellUrl,
      });
    }

    // Background follow-up checks so even if the buyer closes the tab after entering PIN,
    // the sale is approved, pinged via Web Push, and sent to Meta CAPI within seconds.
    after(async () => {
      try {
        for (const delayMs of [10_000, 14_000]) {
          await new Promise((r) => setTimeout(r, delayMs));
          const latest = await dbStore.getOrderById(order.id).catch(() => null);
          if (!latest || latest.status !== 'PENDING') break;
          const check = await zenofyProvider.getOrderStatus(zenofyCheckoutId).catch(() => null);
          if (check?.status === 'PAID') {
            await approveOrderAndDispatch({
              orderId: order.id,
              product,
              transactionId: latest.transaction?.id,
              existingOrder: latest,
            });
            break;
          }
        }
      } catch (err) {
        console.warn('[USSD background check warning]:', err);
      }
    });

    return NextResponse.json({
      success: false,
      status: 'PENDING',
      orderId: order.id,
      message: ussdResult.message || 'Aguardando confirmação do PIN no telemóvel.',
      checkoutUrl: order.transaction?.zenofyCheckoutUrl || `https://pay.zenofy.io/o/${zenofyCheckoutId}`,
    });
  } catch (error) {
    console.error('[USSD Push Route Error]:', error);
    return NextResponse.json(
      { error: 'Erro ao disparar pedido USSD no telemóvel.' },
      { status: 500 }
    );
  }
}
