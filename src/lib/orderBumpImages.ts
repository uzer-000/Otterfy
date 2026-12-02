export interface BumpProductRef {
  id: string;
  name: string;
  imageUrl?: string | null;
}

export interface CheckoutOrderBumpSetting {
  enabled: boolean;
  title: string;
  price: number;
  description?: string;
  productId?: string;
  imageUrl?: string | null;
}

export interface CheckoutExtraOfferSetting {
  id?: string;
  productId?: string;
  title: string;
  price: number;
  description?: string;
  imageUrl?: string | null;
}

export interface CheckoutSettingsWithBumps {
  coupons?: Array<{ code: string; discountPercent: number; active?: boolean }>;
  orderBump?: CheckoutOrderBumpSetting;
  extraOffers?: CheckoutExtraOfferSetting[];
  customCheckout?: {
    enabled?: boolean;
    themeColor?: string;
    guaranteeDays?: number;
    urgencyTimer?: boolean;
    timerMinutes?: number;
    timerText?: string;
    bannerUrl?: string;
    zenofyProductId?: string;
  };
  whatsappSupport?: {
    enabled: boolean;
    phone: string;
    message?: string;
  };
  postPurchase?: {
    upsellUrl?: string;
    downsellUrl?: string;
  };
  upsellUrl?: string;
  downsellUrl?: string;
  zenofyProductId?: string;
}

function resolveBumpImage(
  offer: { productId?: string; title?: string; imageUrl?: string | null },
  byId: Map<string, BumpProductRef>,
  byName: Map<string, BumpProductRef>
): string | null {
  if (offer.productId) {
    const matched = byId.get(offer.productId);
    if (matched?.imageUrl) return matched.imageUrl;
  }

  if (offer.imageUrl && String(offer.imageUrl).trim()) {
    return String(offer.imageUrl).trim();
  }

  if (offer.title && offer.title.trim()) {
    const matchedByName = byName.get(offer.title.trim().toLowerCase());
    if (matchedByName?.imageUrl) return matchedByName.imageUrl;
  }

  return null;
}

/**
 * Ensures every Order Bump / extra offer in checkoutSettings carries the
 * real product imageUrl from the linked catalog product (with title fallback
 * for previously saved offers).
 */
export function enrichCheckoutSettingsWithBumpImages<T extends CheckoutSettingsWithBumps | undefined>(
  checkoutSettings: T,
  catalogProducts: BumpProductRef[]
): T {
  if (!checkoutSettings) return checkoutSettings;

  const byId = new Map<string, BumpProductRef>();
  const byName = new Map<string, BumpProductRef>();

  for (const p of catalogProducts) {
    if (!p?.id) continue;
    byId.set(p.id, p);
    const key = (p.name || '').trim().toLowerCase();
    if (key && !byName.has(key)) {
      byName.set(key, p);
    }
  }

  const enrichedExtraOffers = checkoutSettings.extraOffers?.map((offer) => ({
    ...offer,
    imageUrl: resolveBumpImage(offer, byId, byName),
  }));

  const enrichedOrderBump = checkoutSettings.orderBump
    ? {
        ...checkoutSettings.orderBump,
        imageUrl: resolveBumpImage(checkoutSettings.orderBump, byId, byName),
      }
    : undefined;

  return {
    ...checkoutSettings,
    ...(enrichedExtraOffers !== undefined ? { extraOffers: enrichedExtraOffers } : {}),
    ...(enrichedOrderBump !== undefined ? { orderBump: enrichedOrderBump } : {}),
  } as T;
}
