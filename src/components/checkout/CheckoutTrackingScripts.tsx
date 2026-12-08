'use client';

import { useEffect, useState } from 'react';
import Script from 'next/script';
import { getCookieConsent, COOKIE_CONSENT_CHANGED_EVENT } from '@/lib/legal';
import { captureAndGetBrowserAttribution, getOrCreateExternalId } from '@/lib/metaTracking';

export interface MetaAdvancedMatching {
  em?: string;
  ph?: string;
  fn?: string;
  ln?: string;
  external_id?: string;
  country?: string;
}

interface Props {
  metaPixelId?: string;
  utmifyPixelId?: string;
  advancedMatching?: MetaAdvancedMatching;
}

declare global {
  interface Window {
    fbq?: ((...args: unknown[]) => void) & {
      callMethod?: (...args: unknown[]) => void;
      queue?: unknown[];
      push?: (...args: unknown[]) => void;
      loaded?: boolean;
      version?: string;
    };
    _fbq?: unknown;
    __otterfyMetaInitialized?: Record<string, boolean>;
  }
}

export function ensureFbqStub(): void {
  if (typeof window === 'undefined') return;
  if (window.fbq) return;
  const n: NonNullable<Window['fbq']> = function (...args: unknown[]) {
    if (n.callMethod) {
      n.callMethod(...args);
    } else {
      n.queue?.push(args);
    }
  };
  n.push = n;
  n.loaded = true;
  n.version = '2.0';
  n.queue = [];
  window.fbq = n;
  if (!window._fbq) window._fbq = n;
}

export default function CheckoutTrackingScripts({
  metaPixelId,
  utmifyPixelId,
  advancedMatching,
}: Props) {
  const [marketingAllowed, setMarketingAllowed] = useState(false);

  // Strictly sanitize Pixel ID to digits/alphanumeric only
  const safeMetaPixelId = metaPixelId ? metaPixelId.replace(/[^a-zA-Z0-9_-]/g, '') : '';
  const hasUtmify = Boolean(utmifyPixelId && utmifyPixelId.trim().length > 0);

  useEffect(() => {
    // Capture fbclid / _fbc / _fbp / UTMs immediately on page load
    captureAndGetBrowserAttribution();

    const checkConsent = () => {
      const consent = getCookieConsent();
      // Load by default unless the buyer explicitly opted out of marketing cookies
      setMarketingAllowed(consent ? Boolean(consent.marketing) : true);
    };

    checkConsent();
    window.addEventListener(COOKIE_CONSENT_CHANGED_EVENT, checkConsent);
    return () => {
      window.removeEventListener(COOKIE_CONSENT_CHANGED_EVENT, checkConsent);
    };
  }, []);

  useEffect(() => {
    if (!marketingAllowed || !safeMetaPixelId || typeof window === 'undefined') return;

    ensureFbqStub();
    window.__otterfyMetaInitialized = window.__otterfyMetaInitialized || {};
    if (window.__otterfyMetaInitialized[safeMetaPixelId]) return;
    window.__otterfyMetaInitialized[safeMetaPixelId] = true;

    const extId = advancedMatching?.external_id || getOrCreateExternalId();
    const userData: Record<string, string> = {
      country: advancedMatching?.country || 'mz',
    };
    if (extId) userData.external_id = extId;
    if (advancedMatching?.em) userData.em = advancedMatching.em.trim().toLowerCase();
    if (advancedMatching?.ph) userData.ph = advancedMatching.ph.replace(/\D/g, '');
    if (advancedMatching?.fn) userData.fn = advancedMatching.fn.trim().toLowerCase();
    if (advancedMatching?.ln) userData.ln = advancedMatching.ln.trim().toLowerCase();

    try {
      window.fbq?.('init', safeMetaPixelId, userData);
      window.fbq?.('track', 'PageView');
    } catch {
      // ignore
    }
  }, [marketingAllowed, safeMetaPixelId, advancedMatching]);

  if (!marketingAllowed) {
    return null;
  }

  return (
    <>
      {safeMetaPixelId && (
        <Script
          id="fb-pixel-consented"
          strategy="afterInteractive"
          src="https://connect.facebook.net/en_US/fbevents.js"
        />
      )}

      {hasUtmify && (
        <Script
          id="utmify-script-consented"
          strategy="afterInteractive"
          src="https://cdn.utmify.com.br/scripts/utms/latest.js"
          data-utmify-prevent-subids
        />
      )}
    </>
  );
}

export { CheckoutTrackingScripts };
