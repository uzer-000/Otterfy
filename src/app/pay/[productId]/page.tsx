import { Suspense } from 'react';
import type { Metadata } from 'next';
import dbStore from '@/lib/store';
import { enrichCheckoutSettingsWithBumpImages } from '@/lib/orderBumpImages';
import CheckoutForm from '@/components/checkout/CheckoutForm';
import CheckoutUrgencyTimer from '@/components/checkout/CheckoutUrgencyTimer';
import { CheckoutTrackingScripts } from '@/components/checkout/CheckoutTrackingScripts';
import { resolveProductTrackingIds } from '@/services/tracking/webhookConfig';
import { LegalFooter } from '@/components/legal/LegalFooter';

interface PageProps {
  params: Promise<{
    productId: string;
  }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const resolvedParams = await params;
  const cleanProductId = decodeURIComponent(resolvedParams?.productId || '').trim();
  if (cleanProductId.toLowerCase() === 'demo') {
    return {
      title: 'Checkout — Curso de Marketing Digital Pro',
      description: 'Finalizar pagamento seguro via M-Pesa ou e-Mola.',
    };
  }
  const product = await dbStore.getCheckoutProductById(cleanProductId).catch(() => null);
  return {
    title: product?.name ? `Checkout — ${product.name}` : 'Checkout de Pagamento',
    description: 'Finalizar pagamento seguro via M-Pesa ou e-Mola.',
  };
}

export default async function CheckoutPage({ params }: PageProps) {
  const resolvedParams = await params;
  const rawId = resolvedParams?.productId || '';
  const cleanProductId = decodeURIComponent(rawId).trim();

  let product = await dbStore.getCheckoutProductById(cleanProductId);

  // If testing with 'demo'
  if (!product && cleanProductId.toLowerCase() === 'demo') {
    product = {
      id: 'demo',
      name: 'Curso de Marketing Digital Pro',
      description: 'Aprenda tráfego pago, funis de conversão e estratégias práticas de vendas online para Moçambique.',
      price: 1500,
      imageUrl: null,
      status: 'ACTIVE',
      userId: 'admin-user-otterfy',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  }

  if (!product || product.status !== 'ACTIVE') {
    return (
      <div style={{ backgroundColor: '#F5F3FA', color: '#0F172A' }} className="min-h-screen flex flex-col justify-between bg-[#F5F3FA] text-[#0F172A]">
        <main id="main-content" className="flex-1 py-16 px-4 flex flex-col items-center justify-center text-center">
          <div className="max-w-md w-full p-8 rounded-3xl border border-gray-200 bg-white shadow-xl space-y-5 animate-fadeIn">
            <div aria-hidden="true" className="w-16 h-16 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center mx-auto text-3xl">
              🛍️
            </div>
            <div className="space-y-2">
              <h1 className="text-xl font-bold text-gray-900">
                {!product ? 'Produto Não Encontrado' : 'Produto Temporariamente Indisponível'}
              </h1>
              <p className="text-sm text-gray-600 leading-relaxed">
                {!product
                  ? 'O link de checkout que você tentou acessar não existe ou pode ter sido removido.'
                  : 'Este produto está temporariamente desativado pelo vendedor.'}
              </p>
            </div>
            <div className="pt-2">
              <a
                href="/"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#059669] hover:bg-[#047857] text-white font-semibold text-xs transition-colors shadow-md otter-keep-colors"
              >
                Voltar à Página Inicial
              </a>
            </div>
          </div>
        </main>
        <LegalFooter variant="light" checkoutOnly={true} />
      </div>
    );
  }

  const missingBumpIds: string[] = [];
  if (product.checkoutSettings?.extraOffers?.length) {
    for (const o of product.checkoutSettings.extraOffers) {
      if (!o.imageUrl && o.productId) missingBumpIds.push(o.productId);
    }
  } else if (product.checkoutSettings?.orderBump?.enabled && !product.checkoutSettings.orderBump.imageUrl && product.checkoutSettings.orderBump.productId) {
    missingBumpIds.push(product.checkoutSettings.orderBump.productId);
  }

  const [catalogProducts, { metaPixelId, utmifyPixelId }] = await Promise.all([
    missingBumpIds.length > 0 ? dbStore.getBumpImagesByIds(missingBumpIds) : Promise.resolve([]),
    resolveProductTrackingIds(product),
  ]);
  const enrichedCheckoutSettings = enrichCheckoutSettingsWithBumpImages(
    product.checkoutSettings,
    catalogProducts
  );

  const bannerUrl = product.checkoutSettings?.customCheckout?.bannerUrl;
  // Opt-in only: do not display countdown timer unless explicitly enabled by seller
  const isUrgencyTimerEnabled = product.checkoutSettings?.customCheckout?.urgencyTimer === true;
  const timerMinutes = product.checkoutSettings?.customCheckout?.timerMinutes || 6;
  const timerText = product.checkoutSettings?.customCheckout?.timerText || 'Oferta promocional expira em';

  return (
    <div style={{ backgroundColor: '#F5F3FA', color: '#0F172A' }} className="min-h-screen flex flex-col justify-between bg-[#F5F3FA] text-[#0F172A]">
      {/* High-speed payment gateway preconnect & DNS prefetch */}
      <link rel="preconnect" href="https://pay.zenofy.io" crossOrigin="anonymous" />
      <link rel="dns-prefetch" href="https://pay.zenofy.io" />
      <link rel="preconnect" href="https://api.zenofy.io" crossOrigin="anonymous" />
      <link rel="dns-prefetch" href="https://api.zenofy.io" />

      {/* Gated third-party tracking scripts (loaded ONLY after explicit marketing cookie consent) */}
      <CheckoutTrackingScripts metaPixelId={metaPixelId} utmifyPixelId={utmifyPixelId} />

      <main id="main-content" className="flex-1 flex flex-col items-center">
        {/* Urgency Timer across top only if explicitly enabled */}
        {isUrgencyTimerEnabled && (
          <CheckoutUrgencyTimer
            productId={product.id}
            timerMinutes={timerMinutes}
            timerText={timerText}
          />
        )}

        <div className="w-full max-w-[480px] py-3 sm:py-8 px-3 sm:px-4 space-y-3.5 sm:space-y-5">
          {/* Custom Banner if configured */}
          {bannerUrl && (
            <div className="w-full rounded-2xl overflow-hidden border border-gray-200/80 shadow-sm bg-white">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={bannerUrl}
                alt={`Banner de apresentação: ${product.name}`}
                decoding="async"
                fetchPriority="high"
                className="w-full h-auto max-h-44 sm:max-h-56 object-cover"
              />
            </div>
          )}

          {/* Unified Checkout Form */}
          <Suspense
            fallback={
              <div className="bg-white rounded-[24px] border border-gray-100 shadow-xl p-6 sm:p-7 space-y-4 animate-pulse">
                <div className="flex items-center gap-3.5 pb-3 border-b border-gray-100">
                  <div className="w-12 h-12 bg-gray-100 rounded-xl" />
                  <div className="flex-1 space-y-2">
                    <div className="h-4 bg-gray-100 rounded w-2/3" />
                    <div className="h-5 bg-emerald-100 rounded w-1/3" />
                  </div>
                </div>
                <div className="space-y-3 pt-2">
                  <div className="h-11 bg-gray-50 rounded-xl" />
                  <div className="h-11 bg-gray-50 rounded-xl" />
                  <div className="h-11 bg-gray-50 rounded-xl" />
                </div>
                <div className="h-14 bg-emerald-600/20 rounded-xl" />
              </div>
            }
          >
            <CheckoutForm
              productId={product.id}
              productName={product.name}
              price={product.price}
              productImageUrl={product.imageUrl}
              checkoutSettings={{
                coupons: enrichedCheckoutSettings?.coupons,
                orderBump: enrichedCheckoutSettings?.orderBump,
                extraOffers: enrichedCheckoutSettings?.extraOffers,
                customCheckout: enrichedCheckoutSettings?.customCheckout,
                whatsappSupport: enrichedCheckoutSettings?.whatsappSupport,
              }}
            />
          </Suspense>
        </div>
      </main>

      <LegalFooter variant="light" checkoutOnly={true} />
    </div>
  );
}
