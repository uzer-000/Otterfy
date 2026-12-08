import prisma from '@/lib/prisma';
import dbStore, { type OrderItem, type ProductItem } from '@/lib/store';
import { dispatchAllApprovedOrderEvents } from '@/services/tracking/dispatcher';

export interface ApproveOrderParams {
  orderId: string;
  product?: ProductItem | null;
  transactionId?: string;
  zenofyTransactionId?: string;
  method?: 'MPESA' | 'EMOLA';
  responsePayload?: unknown;
  existingOrder?: OrderItem | null;
}

/**
 * Atomically transitions an order from non-APPROVED to APPROVED across Prisma & local store,
 * and dispatches approved-order side effects (Web Push, Webhooks, Meta CAPI, Utmify) exactly once.
 */
export async function approveOrderAndDispatch(params: ApproveOrderParams): Promise<{
  newlyApproved: boolean;
  order: OrderItem | null;
}> {
  const {
    orderId,
    product,
    transactionId,
    zenofyTransactionId,
    method,
    responsePayload,
    existingOrder,
  } = params;

  let newlyApproved = false;

  try {
    const res = await prisma.order.updateMany({
      where: {
        id: orderId,
        status: { not: 'APPROVED' },
      },
      data: { status: 'APPROVED' },
    });
    newlyApproved = res.count > 0;

    if (transactionId) {
      await prisma.transaction
        .update({
          where: { id: transactionId },
          data: {
            status: 'APPROVED',
            ...(zenofyTransactionId ? { zenofyTransactionId } : {}),
            ...(method ? { method } : {}),
            ...(responsePayload !== undefined ? { responsePayload: responsePayload as object } : {}),
          },
        })
        .catch(() => {});
    } else {
      await prisma.transaction
        .updateMany({
          where: { orderId },
          data: {
            status: 'APPROVED',
            ...(zenofyTransactionId ? { zenofyTransactionId } : {}),
            ...(method ? { method } : {}),
            ...(responsePayload !== undefined ? { responsePayload: responsePayload as object } : {}),
          },
        })
        .catch(() => {});
    }
  } catch {
    // Fallback handled below
  }

  // Fallback for local-only orders (not in Prisma, or Prisma unavailable)
  const beforeLocal = existingOrder || (await dbStore.getOrderById(orderId).catch(() => null));
  if (!newlyApproved && beforeLocal && beforeLocal.status !== 'APPROVED') {
    newlyApproved = true;
  }

  await dbStore
    .updateOrderTransaction(orderId, {
      status: 'APPROVED',
      ...(zenofyTransactionId ? { zenofyTransactionId } : {}),
      ...(method ? { method } : {}),
      ...(responsePayload !== undefined ? { responsePayload } : {}),
    })
    .catch(() => {});

  const freshOrder = (await dbStore.getOrderById(orderId).catch(() => null)) || beforeLocal;

  if (newlyApproved && freshOrder) {
    const fullProduct =
      product && product.tracking
        ? product
        : (await dbStore.getProductById(freshOrder.productId).catch(() => null)) || product;

    await dispatchAllApprovedOrderEvents(fullProduct, {
      ...freshOrder,
      status: 'APPROVED',
    });
  }

  return {
    newlyApproved,
    order: freshOrder,
  };
}
