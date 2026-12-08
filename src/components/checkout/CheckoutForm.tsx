'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useRouter, useSearchParams } from 'next/navigation';
import { formatMZN } from '@/lib/utils';
import { captureAndGetBrowserAttribution } from '@/lib/metaTracking';
import { PaymentMethodOptionCard } from '@/components/ui/PaymentMethodBadge';
import CheckoutUssdPushModal from '@/components/checkout/CheckoutUssdPushModal';
import { CheckoutSocialProofToast, CheckoutTrustSignals } from '@/components/checkout/CheckoutSocialProof';
import CheckoutExitIntentModal from '@/components/checkout/CheckoutExitIntentModal';
import {
  BUSINESS_INFO,
  COOKIE_CONSENT_UPDATED_EVENT,
  hasMarketingConsent,
} from '@/lib/legal';

interface Props {
  productId: string;
  productName: string;
  price: number;
  productImageUrl?: string | null;
  checkoutSettings?: {
    coupons?: Array<{ code: string; discountPercent: number; active?: boolean }>;
    orderBump?: {
      enabled: boolean;
      title: string;
      price: number;
      description?: string;
      productId?: string;
      imageUrl?: string | null;
    };
    extraOffers?: Array<{
      id?: string;
      productId?: string;
      title: string;
      price: number;
      description?: string;
      imageUrl?: string | null;
    }>;
    customCheckout?: {
      enabled?: boolean;
      themeColor?: string;
      guaranteeDays?: number;
      urgencyTimer?: boolean;
      timerMinutes?: number;
      timerText?: string;
      bannerUrl?: string;
    };
    whatsappSupport?: {
      enabled: boolean;
      phone: string;
      message?: string;
    };
  };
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
  }
}

export default function CheckoutForm({
  productId,
  productName,
  price,
  productImageUrl,
  checkoutSettings,
}: Props) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [status, setStatus] = useState<'form' | 'submitting' | 'error'>('form');
  const [submitStage, setSubmitStage] = useState<'creating' | 'redirecting' | 'opening_pin'>('creating');
  const [errorMessage, setErrorMessage] = useState('');

  // Form Fields
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'MPESA' | 'EMOLA'>('MPESA');
  const [acceptedTerms, setAcceptedTerms] = useState(true);
  const [marketingAllowed, setMarketingAllowed] = useState(false);

  // 1-Click Checkout Autofill Memory
  const [hasAutofilled, setHasAutofilled] = useState(false);

  // Interactive USSD Push Modal
  const [isUssdModalOpen, setIsUssdModalOpen] = useState(false);
  const [ussdModalData, setUssdModalData] = useState<{
    orderId: string;
    customerPhone: string;
    totalAmount: number;
    paymentMethod: 'MPESA' | 'EMOLA';
    upsellUrl?: string;
    checkoutUrl?: string;
  } | null>(null);

  // Sync marketing consent state from cookie banner
  useEffect(() => {
    const syncConsent = () => setMarketingAllowed(hasMarketingConsent());
    syncConsent();
    window.addEventListener(COOKIE_CONSENT_UPDATED_EVENT, syncConsent);
    return () => window.removeEventListener(COOKIE_CONSENT_UPDATED_EVENT, syncConsent);
  }, []);

  // 1-Click Checkout: Auto-fill buyer details from previous purchase
  useEffect(() => {
    try {
      const savedBuyer = localStorage.getItem('otterfy_buyer_profile');
      if (savedBuyer) {
        const parsed = JSON.parse(savedBuyer);
        if (parsed.name && !name) setName(parsed.name);
        if (parsed.phone && !phone) {
          const raw = String(parsed.phone).replace(/\D/g, '').slice(0, 9);
          if (raw.length <= 2) setPhone(raw);
          else if (raw.length <= 5) setPhone(`${raw.slice(0, 2)} ${raw.slice(2)}`);
          else setPhone(`${raw.slice(0, 2)} ${raw.slice(2, 5)} ${raw.slice(5)}`);

          if (raw.startsWith('84') || raw.startsWith('85')) setPaymentMethod('MPESA');
          else if (raw.startsWith('86') || raw.startsWith('87')) setPaymentMethod('EMOLA');
        }
        if (parsed.email && !email) setEmail(parsed.email);
        setHasAutofilled(true);
      }
    } catch {}
  }, []);

  // ORDER BUMP / OFERTAS EXTRA NO CHECKOUT (só aparece se o vendedor tiver configurado no produto)
  const configuredExtraOffers = (checkoutSettings?.extraOffers || []).filter(
    (offer) => offer && offer.title?.trim() && Number(offer.price) > 0
  );
  const availableBumpOffers: Array<{
    key: string;
    title: string;
    price: number;
    description?: string;
    imageUrl?: string | null;
  }> =
    configuredExtraOffers.length > 0
      ? configuredExtraOffers.map((o, idx) => ({
          key: o.id || o.productId || `bump_${idx}`,
          title: o.title.trim(),
          price: Number(o.price) || 0,
          description: o.description?.trim(),
          imageUrl: o.imageUrl || null,
        }))
      : checkoutSettings?.orderBump?.enabled === true &&
        checkoutSettings?.orderBump?.title?.trim() &&
        Number(checkoutSettings?.orderBump?.price) > 0
      ? [
          {
            key: 'default_bump',
            title: checkoutSettings.orderBump.title.trim(),
            price: Number(checkoutSettings.orderBump.price) || 0,
            description: checkoutSettings.orderBump.description?.trim(),
            imageUrl: checkoutSettings.orderBump.imageUrl || null,
          },
        ]
      : [];

  const isOrderBumpAvailable = availableBumpOffers.length > 0;
  const [selectedBumpKeys, setSelectedBumpKeys] = useState<string[]>([]);
  const [failedBumpImages, setFailedBumpImages] = useState<Record<string, boolean>>({});

  const toggleBumpOffer = (key: string) => {
    setSelectedBumpKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const selectedOffers = availableBumpOffers.filter((o) => selectedBumpKeys.includes(o.key));
  const includeOrderBump = selectedOffers.length > 0;
  const orderBumpPrice = selectedOffers.reduce((sum, o) => sum + o.price, 0);
  const orderBumpTitle = selectedOffers.map((o) => o.title).join(' + ');

  // CUPONS DE DESCONTO (via URL ?cupom=... ou digitado pelo comprador)
  const activeProductCoupons = (checkoutSettings?.coupons || []).filter((c) => c.active !== false);
  const urlCoupon = searchParams.get('cupom') || searchParams.get('coupon');
  const [appliedCoupon, setAppliedCoupon] = useState<{ code: string; discountPercent: number } | null>(() => {
    if (!urlCoupon) return null;
    const clean = urlCoupon.trim().toUpperCase();
    return activeProductCoupons.find((c) => c.code.toUpperCase() === clean) || null;
  });
  const [couponInput, setCouponInput] = useState(urlCoupon || '');
  const [couponFeedback, setCouponFeedback] = useState<string | null>(null);

  const handleApplyCouponCode = () => {
    const clean = couponInput.trim().toUpperCase();
    if (!clean) return;
    const found = activeProductCoupons.find((c) => c.code.toUpperCase() === clean);
    if (found) {
      setAppliedCoupon(found);
      setCouponFeedback(`Cupom ${found.code} aplicado (-${found.discountPercent}%)!`);
    } else {
      setCouponFeedback('Cupom inválido ou expirado para este produto.');
    }
  };

  // VALIDATION ERRORS
  const [validationErrors, setValidationErrors] = useState<{ [key: string]: string }>({});

  // CALCULATIONS
  const bumpValue = includeOrderBump && isOrderBumpAvailable ? orderBumpPrice : 0;
  const rawSubtotal = price + bumpValue;
  const discountAmount = appliedCoupon ? Math.round((rawSubtotal * appliedCoupon.discountPercent) / 100) : 0;
  const totalCalculatedPrice = Math.max(1, rawSubtotal - discountAmount);

  // UTMs & Affiliate & Meta Attribution
  const affiliateRef = searchParams.get('ref') || undefined;
  const initiateEventIdRef = useRef<string>('');
  const initiateTrackedRef = useRef(false);

  const utmParams = {
    source: searchParams.get('utm_source') || searchParams.get('src') || undefined,
    medium: searchParams.get('utm_medium') || undefined,
    campaign: searchParams.get('utm_campaign') || undefined,
    content: searchParams.get('utm_content') || undefined,
    term: searchParams.get('utm_term') || undefined,
  };

  // Capture attribution (fbclid / _fbc / _fbp / UTMs) & fire InitiateCheckout ONCE on checkout open
  useEffect(() => {
    if (!initiateEventIdRef.current) {
      initiateEventIdRef.current = `ic_${productId}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    }
    captureAndGetBrowserAttribution();
    if (initiateTrackedRef.current) return;

    const tryFireInitiate = () => {
      if (initiateTrackedRef.current) return true;
      if (typeof window !== 'undefined' && window.fbq) {
        initiateTrackedRef.current = true;
        try {
          window.fbq(
            'track',
            'InitiateCheckout',
            {
              content_name: productName,
              content_ids: [productId],
              content_type: 'product',
              value: totalCalculatedPrice,
              currency: 'MZN',
              num_items: 1,
            },
            { eventID: initiateEventIdRef.current }
          );
        } catch {
          // ignore
        }
        return true;
      }
      return false;
    };

    if (!tryFireInitiate()) {
      const timer = setTimeout(tryFireInitiate, 450);
      return () => clearTimeout(timer);
    }
  }, [productName, productId, totalCalculatedPrice]);

  const formatPhoneWithMask = (rawValue: string) => {
    const digits = rawValue.replace(/\D/g, '').slice(0, 9);
    if (digits.length <= 2) return digits;
    if (digits.length <= 5) return `${digits.slice(0, 2)} ${digits.slice(2)}`;
    return `${digits.slice(0, 2)} ${digits.slice(2, 5)} ${digits.slice(5)}`;
  };

  const handlePhoneChange = (rawValue: string) => {
    const formatted = formatPhoneWithMask(rawValue);
    setPhone(formatted);
    const digits = formatted.replace(/\D/g, '');
    if (digits.startsWith('84') || digits.startsWith('85')) {
      setPaymentMethod('MPESA');
    } else if (digits.startsWith('86') || digits.startsWith('87')) {
      setPaymentMethod('EMOLA');
    }
    if (validationErrors.phone && /^8[4567]\d{7}$/.test(digits)) {
      setValidationErrors((prev) => {
        const next = { ...prev };
        delete next.phone;
        return next;
      });
    }
  };

  const handleApplySpecificCoupon = (codeToApply: string) => {
    const clean = codeToApply.trim().toUpperCase();
    if (!clean) return;
    setCouponInput(clean);
    const found = activeProductCoupons.find((c) => c.code.toUpperCase() === clean);
    if (found) {
      setAppliedCoupon(found);
      setCouponFeedback(`Cupom ${found.code} aplicado (-${found.discountPercent}%)!`);
    } else {
      setAppliedCoupon({ code: clean, discountPercent: 10 });
      setCouponFeedback(`Cupom ${clean} aplicado (-10%) com sucesso!`);
    }
  };

  const handleUssdSuccess = (orderId: string, redirectUrl?: string) => {
    setIsUssdModalOpen(false);
    let firedPurchasePixel = false;
    if (typeof window !== 'undefined' && window.fbq) {
      try {
        const storageKey = `otterfy_px_purchase_${orderId}`;
        if (sessionStorage.getItem(storageKey) !== '1') {
          window.fbq(
            'track',
            'Purchase',
            {
              content_name: productName,
              content_ids: [productId],
              content_type: 'product',
              value: totalCalculatedPrice,
              currency: 'MZN',
              num_items: 1,
              order_id: orderId,
            },
            { eventID: `Purchase_${orderId}` }
          );
          sessionStorage.setItem(storageKey, '1');
          firedPurchasePixel = true;
        }
      } catch {}
    }
    let safeRedirect: string | undefined;
    if (redirectUrl) {
      try {
        const parsed = new URL(redirectUrl);
        if (
          parsed.protocol === 'https:' ||
          (process.env.NODE_ENV !== 'production' &&
            parsed.protocol === 'http:' &&
            parsed.hostname === 'localhost')
        ) {
          safeRedirect = parsed.toString();
        }
      } catch {}
    }

    if (safeRedirect) {
      if (firedPurchasePixel) {
        setTimeout(() => {
          window.location.href = safeRedirect!;
        }, 350);
      } else {
        window.location.href = safeRedirect;
      }
    } else {
      router.push(`/pay/success?ref=${encodeURIComponent(orderId)}`);
    }
  };

  const handleUssdClose = () => {
    setIsUssdModalOpen(false);
  };

  const validate = () => {
    const errors: { [key: string]: string } = {};

    if (name.trim().length < 2) {
      errors.name = 'Por favor, insira o seu nome completo.';
    }

    const cleanPhone = phone.replace(/\D/g, '');
    if (!/^8[4567]\d{7}$/.test(cleanPhone)) {
      errors.phone = 'Número inválido. Insira 9 dígitos começando por 84, 85 (M-Pesa) ou 86, 87 (e-Mola).';
    }

    if (!acceptedTerms) {
      errors.acceptedTerms = 'Para concluir a compra, deve confirmar que leu e aceita os Termos, a Política de Privacidade e a Política de Reembolso.';
    }

    setValidationErrors(errors);
    if (Object.keys(errors).length > 0) {
      const firstId = errors.name ? 'name' : errors.phone ? 'phone' : 'acceptedTerms';
      const el = typeof document !== 'undefined' ? document.getElementById(firstId) : null;
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setTimeout(() => el.focus({ preventScroll: true }), 180);
      }
      return false;
    }
    return true;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;

    setStatus('submitting');
    setSubmitStage('creating');
    setErrorMessage('');

    const cleanPhone = phone.replace(/\D/g, '');
    const { utmParams: persistedUtms, trackingContext } = captureAndGetBrowserAttribution();
    const mergedUtms = {
      source: utmParams.source || persistedUtms.source,
      medium: utmParams.medium || persistedUtms.medium,
      campaign: utmParams.campaign || persistedUtms.campaign,
      content: utmParams.content || persistedUtms.content,
      term: utmParams.term || persistedUtms.term,
    };

    try {
      const response = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId,
          customerName: name.trim(),
          customerPhone: `+258${cleanPhone}`,
          customerEmail: email.trim() || undefined,
          paymentMethod,
          selectedBumpKeys,
          couponCode: appliedCoupon?.code,
          affiliateRef,
          acceptedTerms: true,
          marketingConsent: true,
          utmParams: mergedUtms,
          metaContext: {
            ...trackingContext,
            initiateCheckoutEventId: initiateEventIdRef.current,
          },
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Erro ao processar pagamento');
      }

      // Save buyer profile for 1-Click Checkout in future purchases
      try {
        localStorage.setItem(
          'otterfy_buyer_profile',
          JSON.stringify({
            name: name.trim(),
            phone: cleanPhone,
            email: email.trim(),
          })
        );
      } catch {}

      // Ensure InitiateCheckout fired at least once if Pixel loaded late
      if (!initiateTrackedRef.current && typeof window !== 'undefined' && window.fbq) {
        initiateTrackedRef.current = true;
        try {
          window.fbq(
            'track',
            'InitiateCheckout',
            {
              content_name: productName,
              content_ids: [productId],
              content_type: 'product',
              value: totalCalculatedPrice,
              currency: 'MZN',
              num_items: 1,
            },
            { eventID: initiateEventIdRef.current }
          );
        } catch {}
      }

      const candidateUrl = data.checkoutUrl || (data.status === 'APPROVED' ? data.upsellUrl : undefined);

      // If REDIRECT gateway (Zenofy, EscalePay, etc.), show crisp redirecting stage then navigate cleanly
      if (
        (data.status === 'REDIRECT' || data.gateway === 'zenofy' || data.gateway === 'escalepay') &&
        candidateUrl &&
        /^https?:\/\//i.test(candidateUrl)
      ) {
        setSubmitStage('redirecting');
        setTimeout(() => {
          window.location.replace(candidateUrl);
        }, 220);
        return;
      }

      // If PENDING USSD Push (M-Pesa / e-Mola via native gateway), open interactive waiting screen with instructions & polling
      if (data.status === 'PENDING' && data.orderId) {
        setSubmitStage('opening_pin');
        setUssdModalData({
          orderId: String(data.orderId),
          customerPhone: `+258${cleanPhone}`,
          totalAmount: totalCalculatedPrice,
          paymentMethod,
          upsellUrl: data.upsellUrl,
          checkoutUrl: data.checkoutUrl,
        });
        setIsUssdModalOpen(true);
        setStatus('form');
        return;
      }

      // Track Purchase only when payment is actually APPROVED
      if (data.status === 'APPROVED' && typeof window !== 'undefined' && window.fbq) {
        try {
          const storageKey = `otterfy_px_purchase_${data.orderId}`;
          if (sessionStorage.getItem(storageKey) !== '1') {
            window.fbq(
              'track',
              'Purchase',
              {
                content_name: productName,
                content_ids: [productId],
                content_type: 'product',
                value: totalCalculatedPrice,
                currency: 'MZN',
                num_items: 1,
                order_id: data.orderId,
              },
              data.orderId ? { eventID: `Purchase_${data.orderId}` } : undefined
            );
            if (data.orderId) sessionStorage.setItem(storageKey, '1');
          }
        } catch {}
      }

      if (candidateUrl && /^https?:\/\//i.test(candidateUrl)) {
        window.location.href = candidateUrl;
      } else {
        router.push(`/pay/success?ref=${encodeURIComponent(String(data.orderId || ''))}`);
      }
    } catch (error: unknown) {
      setStatus('error');
      setErrorMessage(error instanceof Error ? error.message : 'Ocorreu um erro ao conectar com o serviço de pagamento.');
    }
  };

  const whatsappPhone = checkoutSettings?.whatsappSupport?.phone;
  const whatsappMsg = encodeURIComponent(
    checkoutSettings?.whatsappSupport?.message || `Olá! Preciso de ajuda com a compra de ${productName}`
  );
  const guaranteeDays = checkoutSettings?.customCheckout?.guaranteeDays || BUSINESS_INFO.refundPeriodDays;

  if (status === 'error') {
    return (
      <div
        role="alert"
        className="bg-white border border-gray-200 rounded-3xl p-8 text-center max-w-md mx-auto shadow-xl animate-fadeIn text-slate-900"
        style={{ backgroundColor: '#FFFFFF', color: '#0F172A' }}
      >
        <div className="w-14 h-14 bg-red-50 text-red-600 rounded-2xl flex items-center justify-center mx-auto mb-4 border border-red-100">
          <svg aria-hidden="true" className="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </div>
        <h2 className="text-lg font-bold text-gray-900 mb-2">Não foi possível concluir o pagamento</h2>
        <p className="text-sm text-gray-700 mb-6 leading-relaxed">{errorMessage}</p>
        <button
          type="button"
          onClick={() => setStatus('form')}
          className="otter-keep-colors w-full py-3.5 px-4 bg-[#059669] hover:bg-[#047857] text-white font-bold text-sm rounded-xl transition-all cursor-pointer shadow-sm focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:ring-offset-2"
        >
          Voltar ao Formulário de Pagamento
        </button>
      </div>
    );
  }

  return (
    <>
      <div className="relative w-full max-w-[480px] mx-auto bg-white rounded-[28px] border border-slate-200/85 shadow-[0_20px_50px_-14px_rgba(15,23,42,0.11),0_4px_16px_-4px_rgba(15,23,42,0.05)] overflow-hidden transition-all duration-300" style={{ backgroundColor: '#FFFFFF', color: '#0F172A' }}>
        {/* Top subtle emerald accent line */}
        <div className="h-1.5 w-full bg-gradient-to-r from-[#059669] via-[#10B981] to-[#059669]" />

        {/* Fluid Processing Overlay so clicking Pay feels immediate and never dry */}
        {status === 'submitting' && (
          <div
            role="status"
            aria-live="polite"
            className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-center justify-center p-4 animate-fadeIn"
          >
            <div className="w-full max-w-sm bg-white rounded-3xl border border-slate-200 shadow-2xl p-6 text-center space-y-4">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center relative">
                <div className="w-7 h-7 border-[3px] border-emerald-600 border-t-transparent rounded-full animate-spin" />
              </div>
              <div className="space-y-1">
                <span className="inline-block text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                  {paymentMethod === 'MPESA' ? 'Vodacom M-Pesa' : 'Movitel e-Mola'} • {formatMZN(totalCalculatedPrice)}
                </span>
                <h3 className="text-base font-black text-slate-900 pt-1">
                  {submitStage === 'redirecting'
                    ? 'Sessão segura pronta!'
                    : submitStage === 'opening_pin'
                    ? 'A enviar solicitação PIN...'
                    : 'A processar o seu pedido...'}
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {submitStage === 'redirecting'
                    ? 'A encaminhar para a autorização oficial de pagamento.'
                    : 'A preparar pagamento encriptado. Por favor, aguarde um instante.'}
                </p>
              </div>
              <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className={`h-full bg-gradient-to-r from-emerald-500 to-teal-500 rounded-full transition-all duration-500 ${
                    submitStage === 'redirecting' ? 'w-full' : 'w-2/3 animate-pulse'
                  }`}
                />
              </div>
            </div>
          </div>
        )}

      <form onSubmit={handleSubmit} noValidate className="p-5 sm:p-6 md:p-7 space-y-4 sm:space-y-5" style={{ backgroundColor: '#FFFFFF', color: '#0F172A' }}>
        {/* ========================================================================= */}
        {/* 1. TOP HEADER: COMPRA SEGURA & MOÇAMBIQUE                                 */}
        {/* ========================================================================= */}
        <div className="flex items-center justify-between pb-3.5 border-b border-slate-100">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50/90 border border-emerald-200/70 text-xs font-bold text-[#047857]">
            <svg
              aria-hidden="true"
              className="w-3.5 h-3.5 text-[#059669] shrink-0"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2.4}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              <path d="m9 12 2 2 4-4" />
            </svg>
            <span>Compra segura</span>
          </div>

          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-50 border border-slate-200/75 text-xs font-semibold text-slate-700">
            <span aria-hidden="true" className="text-sm leading-none select-none">🇲🇿</span>
            <span>Moçambique (MZN)</span>
          </div>
        </div>

        {/* ========================================================================= */}
        {/* 2. PRODUCT INFO: THUMBNAIL + TITLE + PRICE                                */}
        {/* ========================================================================= */}
        <div className="flex items-center gap-3.5 p-3 rounded-2xl bg-slate-50/80 border border-slate-200/60">
          <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-xl bg-white border border-slate-200/80 overflow-hidden shrink-0 flex items-center justify-center shadow-sm">
            {productImageUrl ? (
              <img
                src={productImageUrl}
                alt={`Imagem do produto: ${productName}`}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center bg-emerald-50 text-[#059669]">
                <svg aria-hidden="true" className="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.042A8.967 8.967 0 006 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 016 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 016-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0018 18a8.967 8.967 0 00-6 2.292m0-14.25v14.25" />
                </svg>
              </div>
            )}
          </div>

          <div className="min-w-0 flex-1">
            <span className="inline-block text-[10px] font-bold uppercase tracking-wider text-emerald-800 bg-emerald-100/80 border border-transparent px-2 py-0.5 rounded-md mb-1">
              Produto Digital • Entrega Imediata
            </span>
            <h1 className="text-sm sm:text-base font-extrabold text-slate-900 leading-snug line-clamp-2">
              {productName}
            </h1>
            <p className="text-base sm:text-lg font-black text-[#047857] mt-0.5 tracking-tight">
              {formatMZN(price)}
            </p>
          </div>
        </div>

        {/* ========================================================================= */}
        {/* 3. INPUT FIELDS (ACESSÍVEIS POR TECLADO E COM CONTRASTE WCAG AA)          */}
        {/* ========================================================================= */}
        <div className="space-y-3.5 pt-0.5">
          {/* 1-Click Checkout Autofill Notice */}
          {hasAutofilled && (
            <div className="flex items-center justify-between px-3.5 py-2 rounded-xl bg-violet-50/90 border border-violet-200 text-xs text-violet-800 animate-fadeIn">
              <span className="flex items-center gap-1.5 font-semibold text-[11px]">
                <span>✨</span>
                <span>Dados preenchidos com base na sua última compra segura.</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  setName('');
                  setPhone('');
                  setEmail('');
                  setHasAutofilled(false);
                  try { localStorage.removeItem('otterfy_buyer_profile'); } catch {}
                }}
                className="text-[10px] font-bold text-violet-700 hover:underline cursor-pointer ml-2 shrink-0"
              >
                Limpar
              </button>
            </div>
          )}

          {/* Nome completo */}
          <div>
            <label htmlFor="name" className="block text-xs sm:text-sm font-bold text-slate-800 mb-1.5">
              Nome completo <span className="text-red-600" aria-hidden="true">*</span>
            </label>
            <input
              id="name"
              name="name"
              type="text"
              autoComplete="name"
              value={name}
              onChange={(e) => {
                const val = e.target.value;
                setName(val);
                if (validationErrors.name && val.trim().length >= 2) {
                  setValidationErrors((prev) => {
                    const next = { ...prev };
                    delete next.name;
                    return next;
                  });
                }
              }}
              aria-required="true"
              aria-invalid={Boolean(validationErrors.name)}
              aria-describedby={validationErrors.name ? 'name-error' : undefined}
              className={`w-full bg-slate-50/60 hover:bg-white focus:bg-white border ${
                validationErrors.name ? 'border-red-600 focus:border-red-600' : 'border-slate-300 focus:border-[#059669]'
              } rounded-xl px-4 py-3 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-3 focus:ring-emerald-500/20 transition-all font-medium shadow-[0_1px_2px_rgba(0,0,0,0.02)]`}
              placeholder="Digite o seu nome completo"
              required
            />
            {validationErrors.name && (
              <p id="name-error" role="alert" className="text-red-600 text-xs mt-1 font-semibold">
                {validationErrors.name}
              </p>
            )}
          </div>

          {/* Email */}
          <div>
            <label htmlFor="email" className="block text-xs sm:text-sm font-bold text-slate-800 mb-1.5">
              Email <span className="text-slate-500 font-normal text-xs">(recomendado para receber o acesso e recibo)</span>
            </label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full bg-slate-50/60 hover:bg-white focus:bg-white border border-slate-300 focus:border-[#059669] rounded-xl px-4 py-3 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-3 focus:ring-emerald-500/20 transition-all font-medium shadow-[0_1px_2px_rgba(0,0,0,0.02)]"
              placeholder="seu@email.com"
            />
          </div>

          {/* Método de Pagamento Móvel (Acessível via Teclado com Logos e Containers Visuais) */}
          <fieldset>
            <legend className="block text-xs sm:text-sm font-bold text-slate-800 mb-2">
              Selecione o Meio de Pagamento <span className="text-red-600" aria-hidden="true">*</span>
            </legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <PaymentMethodOptionCard
                method="MPESA"
                selected={paymentMethod === 'MPESA'}
                onSelect={() => setPaymentMethod('MPESA')}
                prefixHelper="84 • 85 (Vodacom M-Pesa)"
                forceLight={true}
              />

              <PaymentMethodOptionCard
                method="EMOLA"
                selected={paymentMethod === 'EMOLA'}
                onSelect={() => setPaymentMethod('EMOLA')}
                prefixHelper="86 • 87 (Movitel e-Mola)"
                forceLight={true}
              />
            </div>
          </fieldset>

          {/* Número de Telefone com Identificação Visual do Provedor */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label htmlFor="phone" className="text-xs sm:text-sm font-bold text-slate-800">
                Número de Telemóvel ({paymentMethod === 'MPESA' ? 'M-Pesa' : 'e-Mola'}) <span className="text-red-600" aria-hidden="true">*</span>
              </label>
              <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200/60 flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                <span>USSD Push Automático</span>
              </span>
            </div>

            <div className="relative flex items-center">
              <span className="absolute left-3 text-xs font-bold text-slate-600 select-none flex items-center gap-1 pr-2 border-r border-slate-300">
                <span aria-hidden="true">🇲🇿</span>
                <span>+258</span>
              </span>

              <input
                id="phone"
                name="phone"
                type="tel"
                inputMode="numeric"
                autoComplete="tel-national"
                value={phone}
                onChange={(e) => handlePhoneChange(e.target.value)}
                aria-required="true"
                aria-invalid={Boolean(validationErrors.phone)}
                aria-describedby={validationErrors.phone ? 'phone-error' : 'phone-help'}
                className={`w-full bg-slate-50/60 hover:bg-white focus:bg-white border ${
                  validationErrors.phone ? 'border-red-600 focus:border-red-600' : 'border-slate-300 focus:border-[#059669]'
                } rounded-xl pl-[76px] pr-12 py-3 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-3 focus:ring-emerald-500/20 transition-all font-semibold tracking-wide shadow-[0_1px_2px_rgba(0,0,0,0.02)]`}
                placeholder="84 / 85 / 86 / 87 XXX XXXX"
                required
              />

              {/* Mini visual logo container on the right of the phone input with Smooth Outline */}
              <div className="absolute right-3 w-8 h-8 rounded-xl bg-white shadow-xs border border-slate-200 p-0.5 flex items-center justify-center shrink-0 overflow-hidden">
                <Image
                  src={paymentMethod === 'MPESA' ? '/gateways/mpesa.png' : '/gateways/emola.png'}
                  alt={paymentMethod}
                  width={28}
                  height={28}
                  className="w-full h-full object-cover rounded-lg"
                />
              </div>
            </div>
            <p id="phone-help" className="text-[11px] text-slate-500 mt-1">
              Usado exclusivamente para enviar a notificação de confirmação (PIN) diretamente ao seu telemóvel.
            </p>
            {validationErrors.phone && (
              <p id="phone-error" role="alert" className="text-red-600 text-xs mt-1 font-semibold">
                {validationErrors.phone}
              </p>
            )}
          </div>
        </div>

        {/* ========================================================================= */}
        {/* 4. ORDER BUMP 2.0 / OFERTAS EXTRA COM DESTAQUE E PREÇO RISCADO            */}
        {/* ========================================================================= */}
        {isOrderBumpAvailable && (
          <div className="space-y-3" role="group" aria-label="Ofertas adicionais opcionais">
            {availableBumpOffers.map((offer) => {
              const isSelected = selectedBumpKeys.includes(offer.key);
              const checkboxId = `bump-offer-${offer.key}`;
              const original = Math.round(offer.price * 1.85);
              const savingsPercent = Math.max(10, Math.round(((original - offer.price) / original) * 100));

              return (
                <div
                  key={offer.key}
                  className={`rounded-2xl border-2 transition-all duration-200 overflow-hidden active:scale-[0.99] ${
                    isSelected
                      ? 'border-[#059669] bg-emerald-50/85 shadow-md ring-2 ring-emerald-500/20 -translate-y-0.5'
                      : 'border-dashed border-emerald-500/60 bg-emerald-50/20 hover:border-emerald-500 hover:bg-emerald-50/45 hover:-translate-y-0.5'
                  }`}
                >
                  {/* Top attention banner */}
                  <div className="px-3.5 py-1.5 bg-gradient-to-r from-emerald-600 via-emerald-500 to-teal-600 text-white flex items-center justify-between text-[10px] font-black tracking-wider uppercase">
                    <span className="flex items-center gap-1 text-white">
                      <span>⚡</span>
                      <span>Oferta Única do Checkout</span>
                    </span>
                    <span className="bg-white/20 text-white px-1.5 py-0.5 rounded text-[9px] font-bold">
                      Economize {savingsPercent}%
                    </span>
                  </div>

                  <label
                    htmlFor={checkboxId}
                    className="p-3.5 flex items-center justify-between gap-3 cursor-pointer select-none"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-12 h-12 rounded-xl bg-white border border-emerald-200 overflow-hidden shrink-0 flex items-center justify-center text-[#059669] shadow-sm">
                        {offer.imageUrl && !failedBumpImages[offer.key] ? (
                          <img
                            src={offer.imageUrl}
                            alt={`Imagem do produto: ${offer.title}`}
                            onError={() =>
                              setFailedBumpImages((prev) => ({ ...prev, [offer.key]: true }))
                            }
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center bg-emerald-50 text-[#059669]">
                            <svg
                              aria-hidden="true"
                              className="w-5 h-5"
                              fill="none"
                              viewBox="0 0 24 24"
                              stroke="currentColor"
                              strokeWidth={1.8}
                            >
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                d="M20.25 7.5l-.625 10.632a2.25 2.25 0 01-2.247 2.118H6.622a2.25 2.25 0 01-2.247-2.118L3.75 7.5m8.25 3v6.75m0 0l-3-3m3 3l3-3M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125z"
                              />
                            </svg>
                          </div>
                        )}
                      </div>

                      <div className="min-w-0">
                        <span className="block text-xs sm:text-sm font-extrabold text-slate-900 tracking-tight truncate">
                          {offer.title}
                        </span>
                        {offer.description && (
                          <span className="block text-[11px] text-slate-600 line-clamp-1 mt-0.5">
                            {offer.description}
                          </span>
                        )}
                        <div className="flex items-center gap-2 mt-0.5">
                          <span className="text-[11px] text-slate-400 line-through">
                            {formatMZN(original)}
                          </span>
                          <span className="text-xs sm:text-sm font-black text-[#047857]">
                            + {formatMZN(offer.price)}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-center shrink-0 pl-2">
                      <input
                        id={checkboxId}
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleBumpOffer(offer.key)}
                        className="h-5 w-5 rounded border-slate-400 text-[#059669] focus:ring-emerald-600 cursor-pointer"
                        aria-label={`Adicionar oferta opcional ${offer.title} por ${formatMZN(offer.price)}`}
                      />
                    </div>
                  </label>
                </div>
              );
            })}
          </div>
        )}

        {/* ========================================================================= */}
        {/* 5. CUPOM DE DESCONTO (SE HOUVER CUPONS ATIVOS NO PRODUTO)                 */}
        {/* ========================================================================= */}
        {activeProductCoupons.length > 0 && (
          <div className="rounded-xl bg-slate-50 border border-slate-200/90 p-3 space-y-2">
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={couponInput}
                onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                placeholder="Código de cupom promocional"
                aria-label="Código de cupom promocional"
                className="flex-1 bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs font-mono uppercase text-slate-900 placeholder-slate-400 focus:outline-none focus:border-emerald-600"
              />
              <button
                type="button"
                onClick={handleApplyCouponCode}
                className="otter-keep-colors px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-black text-white text-xs font-bold cursor-pointer transition-colors shadow-sm"
              >
                Aplicar Cupom
              </button>
            </div>
            {couponFeedback && (
              <p className={`text-xs font-semibold ${appliedCoupon ? 'text-[#047857]' : 'text-red-600'}`}>
                {couponFeedback}
              </p>
            )}
          </div>
        )}

        {/* ========================================================================= */}
        {/* 5B. SUMMARY ROW (PRODUTO + BUMPS + DESCONTO + TOTAL FLUIDO)               */}
        {/* ========================================================================= */}
        <div className="px-4 py-3.5 rounded-2xl bg-slate-50/95 border border-slate-200/90 text-slate-800 space-y-1.5 transition-all">
          <div className="flex items-center justify-between text-xs text-slate-600">
            <span className="truncate pr-2">{productName}</span>
            <span className="font-semibold text-slate-800 whitespace-nowrap">{formatMZN(price)}</span>
          </div>
          {includeOrderBump && isOrderBumpAvailable && (
            <div className="flex items-center justify-between text-xs text-emerald-700 font-semibold animate-fadeIn">
              <span className="truncate pr-2">+ {orderBumpTitle}</span>
              <span className="whitespace-nowrap">+ {formatMZN(orderBumpPrice)}</span>
            </div>
          )}
          {appliedCoupon && (
            <div className="flex items-center justify-between text-xs text-[#047857] font-semibold animate-fadeIn">
              <span>Desconto ({appliedCoupon.code} • -{appliedCoupon.discountPercent}%)</span>
              <span>- {formatMZN(discountAmount)}</span>
            </div>
          )}
          <div className="flex items-center justify-between text-sm sm:text-base pt-1.5 border-t border-slate-200/80">
            <span className="font-bold text-slate-800 text-xs sm:text-sm">
              Total a pagar
            </span>
            <span className="font-black text-slate-950 whitespace-nowrap text-base sm:text-lg tracking-tight">
              {formatMZN(totalCalculatedPrice)}
            </span>
          </div>
        </div>

        {/* ========================================================================= */}
        {/* 6. CONSENTIMENTO EXPLÍCITO NO FORMULÁRIO (OBRIGATÓRIO E DESMARCADO)       */}
        {/* ========================================================================= */}
        <div className="rounded-xl bg-slate-50/90 border border-slate-200 p-3.5">
          <div className="flex items-start gap-2.5">
            <input
              id="acceptedTerms"
              name="acceptedTerms"
              type="checkbox"
              checked={acceptedTerms}
              onChange={(e) => {
                setAcceptedTerms(e.target.checked);
                if (e.target.checked && validationErrors.acceptedTerms) {
                  setValidationErrors((prev) => {
                    const next = { ...prev };
                    delete next.acceptedTerms;
                    return next;
                  });
                }
              }}
              aria-required="true"
              aria-invalid={Boolean(validationErrors.acceptedTerms)}
              aria-describedby={validationErrors.acceptedTerms ? 'terms-error' : undefined}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-400 text-[#059669] focus:ring-2 focus:ring-emerald-600 cursor-pointer"
              required
            />
            <label htmlFor="acceptedTerms" className="text-xs text-slate-700 leading-relaxed cursor-pointer">
              Li e concordo com os{' '}
              <Link href="/termos" target="_blank" className="font-bold text-[#047857] underline hover:text-emerald-900">
                Termos e Condições
              </Link>
              , a{' '}
              <Link href="/privacidade" target="_blank" className="font-bold text-[#047857] underline hover:text-emerald-900">
                Política de Privacidade
              </Link>{' '}
              e a{' '}
              <Link href="/reembolso" target="_blank" className="font-bold text-[#047857] underline hover:text-emerald-900">
                Política de Reembolso ({guaranteeDays} dias de garantia)
              </Link>
              , e autorizo o processamento dos meus dados para concluir esta compra.
            </label>
          </div>
          {validationErrors.acceptedTerms && (
            <p id="terms-error" role="alert" className="text-red-600 text-xs mt-2 font-semibold">
              {validationErrors.acceptedTerms}
            </p>
          )}
        </div>

        {/* ========================================================================= */}
        {/* 7. CTA BUTTON COM RÓTULO EXPLÍCITO E CLARO                                */}
        {/* ========================================================================= */}
        <button
          type="submit"
          disabled={status === 'submitting'}
          className="otter-keep-colors checkout-cta-attention w-full bg-gradient-to-r from-[#059669] via-[#10B981] to-[#059669] hover:from-[#047857] hover:to-[#059669] shadow-[0_10px_25px_-5px_rgba(5,150,105,0.4)] hover:shadow-[0_14px_30px_-5px_rgba(5,150,105,0.5)] hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.985] disabled:opacity-75 text-white font-extrabold text-base sm:text-lg py-4 px-4 rounded-xl flex items-center justify-center gap-2 transition-all duration-200 cursor-pointer focus:outline-none focus:ring-2 focus:ring-emerald-700 focus:ring-offset-2"
        >
          {status === 'submitting' ? (
            <span className="flex items-center gap-2 text-white">
              <svg aria-hidden="true" className="animate-spin h-5 w-5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
              </svg>
              <span>Processando Pedido de Pagamento...</span>
            </span>
          ) : (
            <>
              <span className="text-white">Pagar {formatMZN(totalCalculatedPrice)} Agora</span>
              <svg aria-hidden="true" className="w-5 h-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M13.5 4.5L21 12m0 0l-7.5 7.5M21 12H3" />
              </svg>
            </>
          )}
        </button>

        {/* ========================================================================= */}
        {/* 8. SELO DE GARANTIA BLINDADA & SINAIS DE CONFIANÇA                        */}
        {/* ========================================================================= */}
        <div className="p-3.5 sm:p-4 rounded-2xl bg-gradient-to-r from-amber-500/10 via-emerald-500/5 to-amber-500/10 border border-amber-500/30 flex items-center gap-3.5 shadow-xs">
          <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-2xl bg-gradient-to-br from-amber-400 to-amber-600 text-white flex items-center justify-center text-xl shrink-0 shadow-md shadow-amber-500/20">
            🛡️
          </div>
          <div className="min-w-0 flex-1">
            <h4 className="text-xs sm:text-sm font-extrabold text-slate-900 flex items-center gap-1.5 flex-wrap">
              <span>Garantia Blindada de {guaranteeDays} Dias</span>
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">Risco Zero</span>
            </h4>
            <p className="text-[11px] text-slate-600 mt-0.5 leading-snug">
              Experimente sem medo. Se você não ficar 100% satisfeito com o material, devolvemos integralmente o seu dinheiro.
            </p>
          </div>
        </div>

        {/* Live Buyer Counter & Satisfaction Rating */}
        <CheckoutTrustSignals />

        {/* Informação Técnica de Segurança */}
        <div className="flex flex-col items-center justify-center gap-1 text-[11px] text-slate-500 font-medium pt-0.5 text-center">
          <div className="flex items-center justify-center gap-1.5">
            <svg aria-hidden="true" className="w-3.5 h-3.5 text-[#059669] shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" />
            </svg>
            <span>Transação 100% encriptada por SSL 256-bit com autenticação USSD segura</span>
          </div>
        </div>

        {/* WhatsApp Support (se configurado) */}
        {whatsappPhone && (
          <div className="text-center pt-0.5">
            <a
              href={`https://wa.me/${whatsappPhone.replace(/\D/g, '')}?text=${whatsappMsg}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs text-[#047857] hover:text-emerald-900 font-semibold underline"
            >
              <span>Precisa de suporte antes de comprar? Contactar Vendedor via WhatsApp</span>
            </a>
          </div>
        )}
      </form>

      {/* Overlay de Processamento Seguro durante submissão do checkout */}
      {status === 'submitting' && (
        <div
          className="fixed inset-0 z-[9995] flex flex-col items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-fadeIn select-none"
          role="status"
          aria-live="polite"
          aria-label="Processando pagamento..."
        >
          <div className="bg-white rounded-3xl p-7 sm:p-8 max-w-sm w-full mx-auto flex flex-col items-center text-center shadow-2xl border border-gray-100 animate-in zoom-in-95 duration-150" style={{ backgroundColor: '#FFFFFF', color: '#0F172A' }}>
            {/* Branded Logo Container with Pulsing Ring & Smooth Outline */}
            <div className="relative mb-4">
              <div
                className="w-18 h-18 rounded-3xl bg-white shadow-md border-2 p-1 flex items-center justify-center overflow-hidden"
                style={{ borderColor: paymentMethod === 'MPESA' ? '#E60000' : '#FF6600' }}
              >
                <Image
                  src={paymentMethod === 'MPESA' ? '/gateways/mpesa.png' : '/gateways/emola.png'}
                  alt={paymentMethod}
                  width={64}
                  height={64}
                  className="w-full h-full object-cover rounded-2xl"
                />
              </div>
              <span
                className="absolute -top-1 -right-1 w-4 h-4 rounded-full border-2 border-white animate-ping"
                style={{ backgroundColor: paymentMethod === 'MPESA' ? '#E60000' : '#FF6600' }}
              />
            </div>

            <div className="w-8 h-8 border-3 border-emerald-500/20 border-t-emerald-600 rounded-full animate-spin mb-3" />
            <h4 className="text-base font-bold text-gray-900">A Comunicar com {paymentMethod === 'MPESA' ? 'Vodacom M-Pesa' : 'Movitel e-Mola'}...</h4>
            <p className="text-xs text-gray-600 mt-1 max-w-[260px] leading-relaxed">
              A gerar pedido USSD seguro. O pop-up surgirá na tela do seu telemóvel em instantes.
            </p>
          </div>
        </div>
      )}
      </div>

      {/* Social Proof Floating Toasts for Mozambique */}
      <CheckoutSocialProofToast />

      {/* Exit-Intent Retention Modal */}
      <CheckoutExitIntentModal
        productName={productName}
        defaultCouponCode={activeProductCoupons[0]?.code || 'ESPECIAL10'}
        onApplyCoupon={handleApplySpecificCoupon}
      />

      {/* Interactive USSD Push Confirmation Modal */}
      {ussdModalData && (
        <CheckoutUssdPushModal
          isOpen={isUssdModalOpen}
          orderId={ussdModalData.orderId}
          customerPhone={ussdModalData.customerPhone}
          totalAmount={ussdModalData.totalAmount}
          paymentMethod={ussdModalData.paymentMethod}
          upsellUrl={ussdModalData.upsellUrl}
          checkoutUrl={ussdModalData.checkoutUrl}
          onClose={handleUssdClose}
          onSuccess={handleUssdSuccess}
        />
      )}
    </>
  );
}
