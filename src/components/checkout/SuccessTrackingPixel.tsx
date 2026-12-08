'use client';

import { useEffect, useRef } from 'react';
import CheckoutTrackingScripts, {
  ensureFbqStub,
  type MetaAdvancedMatching,
} from '@/components/checkout/CheckoutTrackingScripts';
import { getCookieConsent } from '@/lib/legal';

interface SuccessTrackingPixelProps {
  metaPixelId?: string;
  utmifyPixelId?: string;
  orderId: string;
  productId: string;
  productName: string;
  amount: number;
  advancedMatching?: MetaAdvancedMatching;
  redirectUrl?: string;
}

export default function SuccessTrackingPixel({
  metaPixelId,
  utmifyPixelId,
  orderId,
  productId,
  productName,
  amount,
  advancedMatching,
  redirectUrl,
}: SuccessTrackingPixelProps) {
  const firedRef = useRef(false);

  useEffect(() => {
    if (firedRef.current) return;
    firedRef.current = true;

    const consent = getCookieConsent();
    const marketingAllowed = consent ? Boolean(consent.marketing) : true;

    if (marketingAllowed && metaPixelId && typeof window !== 'undefined') {
      const storageKey = `otterfy_px_purchase_${orderId}`;
      let alreadyTracked = false;
      try {
        alreadyTracked = sessionStorage.getItem(storageKey) === '1';
      } catch {}

      if (!alreadyTracked) {
        try {
          ensureFbqStub();
          window.fbq?.(
            'track',
            'Purchase',
            {
              content_name: productName,
              content_ids: [productId],
              content_type: 'product',
              value: Number(amount) || 0,
              currency: 'MZN',
              num_items: 1,
              order_id: orderId,
            },
            { eventID: `Purchase_${orderId}` }
          );
          try {
            sessionStorage.setItem(storageKey, '1');
          } catch {}
        } catch {
          // ignore
        }
      }
    }

    if (redirectUrl) {
      const timer = setTimeout(() => {
        window.location.replace(redirectUrl);
      }, 500);
      return () => clearTimeout(timer);
    }
  }, [metaPixelId, orderId, productId, productName, amount, redirectUrl]);

  return (
    <CheckoutTrackingScripts
      metaPixelId={metaPixelId}
      utmifyPixelId={utmifyPixelId}
      advancedMatching={advancedMatching}
    />
  );
}
