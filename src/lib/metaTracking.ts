export interface CleanUtmParams {
  source?: string;
  medium?: string;
  campaign?: string;
  content?: string;
  term?: string;
}

export interface MetaTrackingContext {
  fbp?: string;
  fbc?: string;
  fbclid?: string;
  externalId?: string;
  eventSourceUrl?: string;
  clientIp?: string;
  userAgent?: string;
  initiateCheckoutEventId?: string;
}

export interface StoredOrderUtmPayload extends CleanUtmParams {
  _meta?: MetaTrackingContext;
}

const ATTRIBUTION_STORAGE_KEY = 'otterfy_attribution_v1';
const EXTERNAL_ID_STORAGE_KEY = 'otterfy_ext_id_v1';
const ATTRIBUTION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days (Meta click attribution window)

/**
 * Splits raw stored Order.utmParams JSON into clean UTM parameters (for webhooks/Utmify)
 * and Meta tracking context (_meta: fbp, fbc, fbclid, clientIp, userAgent, eventSourceUrl, externalId).
 */
export function splitUtmAndMetaContext(raw: unknown): {
  utmParams: CleanUtmParams | undefined;
  trackingContext: MetaTrackingContext | undefined;
} {
  if (!raw || typeof raw !== 'object') {
    return { utmParams: undefined, trackingContext: undefined };
  }
  const obj = raw as Record<string, unknown>;
  const clean: CleanUtmParams = {};
  if (typeof obj.source === 'string' && obj.source) clean.source = obj.source;
  if (typeof obj.medium === 'string' && obj.medium) clean.medium = obj.medium;
  if (typeof obj.campaign === 'string' && obj.campaign) clean.campaign = obj.campaign;
  if (typeof obj.content === 'string' && obj.content) clean.content = obj.content;
  if (typeof obj.term === 'string' && obj.term) clean.term = obj.term;

  const hasClean = Object.keys(clean).length > 0;
  const rawMeta = obj._meta;
  let trackingContext: MetaTrackingContext | undefined;
  if (rawMeta && typeof rawMeta === 'object') {
    const m = rawMeta as Record<string, unknown>;
    const ctx: MetaTrackingContext = {};
    if (typeof m.fbp === 'string' && m.fbp) ctx.fbp = m.fbp;
    if (typeof m.fbc === 'string' && m.fbc) ctx.fbc = m.fbc;
    if (typeof m.fbclid === 'string' && m.fbclid) ctx.fbclid = m.fbclid;
    if (typeof m.externalId === 'string' && m.externalId) ctx.externalId = m.externalId;
    if (typeof m.eventSourceUrl === 'string' && m.eventSourceUrl) ctx.eventSourceUrl = m.eventSourceUrl;
    if (typeof m.clientIp === 'string' && m.clientIp) ctx.clientIp = m.clientIp;
    if (typeof m.userAgent === 'string' && m.userAgent) ctx.userAgent = m.userAgent;
    if (typeof m.initiateCheckoutEventId === 'string' && m.initiateCheckoutEventId) {
      ctx.initiateCheckoutEventId = m.initiateCheckoutEventId;
    }
    if (Object.keys(ctx).length > 0) {
      trackingContext = ctx;
    }
  }

  return {
    utmParams: hasClean ? clean : undefined,
    trackingContext,
  };
}

export function buildStoredUtmPayload(
  utmParams?: CleanUtmParams | null,
  trackingContext?: MetaTrackingContext | null
): StoredOrderUtmPayload | undefined {
  const clean: StoredOrderUtmPayload = {};
  if (utmParams?.source) clean.source = utmParams.source;
  if (utmParams?.medium) clean.medium = utmParams.medium;
  if (utmParams?.campaign) clean.campaign = utmParams.campaign;
  if (utmParams?.content) clean.content = utmParams.content;
  if (utmParams?.term) clean.term = utmParams.term;

  if (trackingContext) {
    const meta: MetaTrackingContext = {};
    if (trackingContext.fbp) meta.fbp = trackingContext.fbp;
    if (trackingContext.fbc) meta.fbc = trackingContext.fbc;
    if (trackingContext.fbclid) meta.fbclid = trackingContext.fbclid;
    if (trackingContext.externalId) meta.externalId = trackingContext.externalId;
    if (trackingContext.eventSourceUrl) meta.eventSourceUrl = trackingContext.eventSourceUrl;
    if (trackingContext.clientIp) meta.clientIp = trackingContext.clientIp;
    if (trackingContext.userAgent) meta.userAgent = trackingContext.userAgent;
    if (trackingContext.initiateCheckoutEventId) {
      meta.initiateCheckoutEventId = trackingContext.initiateCheckoutEventId;
    }
    if (Object.keys(meta).length > 0) {
      clean._meta = meta;
    }
  }

  return Object.keys(clean).length > 0 ? clean : undefined;
}

function readCookie(name: string): string | undefined {
  if (typeof document === 'undefined') return undefined;
  try {
    const cookies = document.cookie ? document.cookie.split('; ') : [];
    for (const part of cookies) {
      const idx = part.indexOf('=');
      if (idx === -1) continue;
      const k = part.slice(0, idx).trim();
      if (k === name) {
        const val = decodeURIComponent(part.slice(idx + 1).trim());
        return val || undefined;
      }
    }
  } catch {
    // ignore
  }
  return undefined;
}

function writeCookie(name: string, value: string, maxAgeSeconds: number) {
  if (typeof document === 'undefined') return;
  try {
    const secure = typeof window !== 'undefined' && window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${maxAgeSeconds}; SameSite=Lax${secure}`;
  } catch {
    // ignore
  }
}

export function getOrCreateExternalId(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    const existing = localStorage.getItem(EXTERNAL_ID_STORAGE_KEY);
    if (existing && existing.length >= 6) return existing;
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `otf_${crypto.randomUUID().replace(/-/g, '')}`
        : `otf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(EXTERNAL_ID_STORAGE_KEY, generated);
    return generated;
  } catch {
    return undefined;
  }
}

export function buildFbcFromFbclid(fbclid: string, timestampMs: number = Date.now()): string {
  const clean = fbclid.trim();
  if (!clean) return '';
  if (clean.startsWith('fb.')) return clean;
  // Meta specification: fb.1.<creation_time_millis>.<fbclid>
  return `fb.1.${timestampMs}.${clean}`;
}

/**
 * Captures and persists UTMs, fbclid, _fbp, _fbc, externalId and eventSourceUrl on the client.
 * Survives page refreshes and cross-navigation within the checkout funnel.
 */
export function captureAndGetBrowserAttribution(): {
  utmParams: CleanUtmParams;
  trackingContext: MetaTrackingContext;
} {
  if (typeof window === 'undefined') {
    return { utmParams: {}, trackingContext: {} };
  }

  const now = Date.now();
  let stored: {
    utmParams?: CleanUtmParams;
    fbclid?: string;
    fbc?: string;
    fbp?: string;
    eventSourceUrl?: string;
    savedAt?: number;
  } = {};

  try {
    const raw = localStorage.getItem(ATTRIBUTION_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.savedAt && now - parsed.savedAt < ATTRIBUTION_TTL_MS) {
        stored = parsed;
      }
    }
  } catch {
    // ignore
  }

  const params = new URLSearchParams(window.location.search);
  const urlUtms: CleanUtmParams = {
    source: params.get('utm_source') || params.get('src') || undefined,
    medium: params.get('utm_medium') || undefined,
    campaign: params.get('utm_campaign') || undefined,
    content: params.get('utm_content') || undefined,
    term: params.get('utm_term') || undefined,
  };

  const urlFbclid = params.get('fbclid') || undefined;
  const urlFbc = params.get('fbc') || params.get('_fbc') || undefined;
  const urlFbp = params.get('fbp') || params.get('_fbp') || undefined;

  const cookieFbp = readCookie('_fbp');
  const cookieFbc = readCookie('_fbc');

  const fbclid = urlFbclid || stored.fbclid;
  let fbc = cookieFbc || urlFbc || stored.fbc;
  if (!fbc && fbclid) {
    fbc = buildFbcFromFbclid(fbclid, now);
    if (fbc) {
      writeCookie('_fbc', fbc, 90 * 24 * 60 * 60);
    }
  } else if (urlFbc && !cookieFbc) {
    writeCookie('_fbc', urlFbc, 90 * 24 * 60 * 60);
  }

  const fbp = cookieFbp || urlFbp || stored.fbp;
  if (urlFbp && !cookieFbp) {
    writeCookie('_fbp', urlFbp, 90 * 24 * 60 * 60);
  }

  const utmParams: CleanUtmParams = {
    source: urlUtms.source || stored.utmParams?.source,
    medium: urlUtms.medium || stored.utmParams?.medium,
    campaign: urlUtms.campaign || stored.utmParams?.campaign,
    content: urlUtms.content || stored.utmParams?.content,
    term: urlUtms.term || stored.utmParams?.term,
  };

  const eventSourceUrl = window.location.href || stored.eventSourceUrl;
  const externalId = getOrCreateExternalId();

  try {
    localStorage.setItem(
      ATTRIBUTION_STORAGE_KEY,
      JSON.stringify({
        utmParams,
        fbclid,
        fbc,
        fbp,
        eventSourceUrl,
        savedAt: now,
      })
    );
  } catch {
    // ignore
  }

  return {
    utmParams,
    trackingContext: {
      fbp,
      fbc,
      fbclid,
      externalId,
      eventSourceUrl,
    },
  };
}
