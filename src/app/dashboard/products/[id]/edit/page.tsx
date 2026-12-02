'use client';

import { useState, useEffect, use, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import ProductConfigModal, { ModalSubview } from '@/components/dashboard/ProductConfigModal';
import ImageDropzone from '@/components/ui/ImageDropzone';
import { formatMZN } from '@/lib/utils';

interface PageProps {
  params: Promise<{ id: string }>;
}

type TabType = 'details' | 'config';

function EditProductContent({ params }: PageProps) {
  const resolvedParams = use(params);
  const router = useRouter();
  const searchParams = useSearchParams();

  // If query ?tab=details, start on details; otherwise default to 'config' (Step 3: Nova integração)
  const initialTab = searchParams.get('tab') === 'details' ? 'details' : 'config';
  const [activeTab, setActiveTab] = useState<TabType>(initialTab);
  const [loading, setLoading] = useState(false);
  const [fetching, setFetching] = useState(true);
  const [status, setStatus] = useState<'ACTIVE' | 'INACTIVE'>('ACTIVE');
  const [category, setCategory] = useState('Curso Online');
  const [fullProduct, setFullProduct] = useState<any>(null);

  // Modal integration states
  const [isConfigOpen, setIsConfigOpen] = useState(false);
  const [modalSubview, setModalSubview] = useState<ModalSubview>(null);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [toastMessage, setToastMessage] = useState('Configurações salvas com sucesso!');

  // Form data for Step 2: Dados do Produto
  const [formData, setFormData] = useState({
    name: '',
    description: '',
    price: '',
    zenofyProductId: '',
    imageUrl: '',
    contentUrl: '',
  });
  const [existingProducts, setExistingProducts] = useState<Array<{ id: string; name: string; price: number; currency?: string; imageUrl?: string | null }>>([]);
  const [extraOffers, setExtraOffers] = useState<Array<{ id: string; productId: string; title: string; price: string; imageUrl?: string | null }>>([]);
  const [upsellUrl, setUpsellUrl] = useState('');
  const [downsellUrl, setDownsellUrl] = useState('');

  useEffect(() => {
    fetch('/api/products?status=ACTIVE')
      .then((r) => (r.ok ? r.json() : []))
      .then((list) => {
        if (Array.isArray(list)) setExistingProducts(list);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    async function loadProduct() {
      try {
        const res = await fetch(`/api/products/${resolvedParams.id}`);
        if (res.ok) {
          const data = await res.json();
          setFullProduct(data);
          const currentZenofyId = data.zenofyProductId || data.checkoutSettings?.zenofyProductId || data.checkoutSettings?.customCheckout?.zenofyProductId;
          setFormData({
            name: data.name || '',
            description: data.description || '',
            price: data.price !== undefined ? String(Math.round(Number(data.price))) : '',
            zenofyProductId: currentZenofyId,
            imageUrl: data.imageUrl || '',
            contentUrl: data.contentUrl || '',
          });
          setStatus(data.status || 'ACTIVE');
          setCategory(data.category || 'Curso Online');

          const savedExtra = data.checkoutSettings?.extraOffers || [];
          if (savedExtra.length > 0) {
            setExtraOffers(
              savedExtra.map((o: any, idx: number) => ({
                id: o.id || `extra_${idx}`,
                productId: o.productId || '',
                title: o.title || '',
                price: o.price !== undefined ? String(o.price) : '',
                imageUrl: o.imageUrl || null,
              }))
            );
          } else if (data.checkoutSettings?.orderBump?.enabled && data.checkoutSettings?.orderBump?.title) {
            setExtraOffers([
              {
                id: 'extra_0',
                productId: data.checkoutSettings.orderBump.productId || '',
                title: data.checkoutSettings.orderBump.title,
                price: String(data.checkoutSettings.orderBump.price || ''),
                imageUrl: data.checkoutSettings.orderBump.imageUrl || null,
              },
            ]);
          } else {
            setExtraOffers([]);
          }

          setUpsellUrl(
            data.checkoutSettings?.postPurchase?.upsellUrl ||
              data.checkoutSettings?.upsellUrl ||
              ''
          );
          setDownsellUrl(
            data.checkoutSettings?.postPurchase?.downsellUrl ||
              data.checkoutSettings?.downsellUrl ||
              ''
          );
        }
      } catch (err) {
        console.error('Erro ao carregar produto:', err);
      } finally {
        setFetching(false);
      }
    }
    loadProduct();
  }, [resolvedParams.id]);

  const handleOpenIntegration = (subview: ModalSubview) => {
    setModalSubview(subview);
    setIsConfigOpen(true);
  };

  const handleProductConfigSaved = (updated: any) => {
    setFullProduct(updated);
    const savedExtra = updated.checkoutSettings?.extraOffers || [];
    if (savedExtra.length > 0) {
      setExtraOffers(
        savedExtra.map((o: any, idx: number) => ({
          id: o.id || `extra_${idx}`,
          productId: o.productId || '',
          title: o.title || '',
          price: o.price !== undefined ? String(o.price) : '',
          imageUrl: o.imageUrl || null,
        }))
      );
    } else {
      setExtraOffers([]);
    }
    setUpsellUrl(
      updated.checkoutSettings?.postPurchase?.upsellUrl ||
        updated.checkoutSettings?.upsellUrl ||
        ''
    );
    setDownsellUrl(
      updated.checkoutSettings?.postPurchase?.downsellUrl ||
        updated.checkoutSettings?.downsellUrl ||
        ''
    );
    setToastMessage('Integração salva e ativa com sucesso!');
    setSaveSuccess(true);
    setTimeout(() => setSaveSuccess(false), 3500);
  };

  const handleSaveDetails = async (e: React.FormEvent, proceedToConfig = false) => {
    e.preventDefault();
    setLoading(true);

    try {
      const normalizedOffers = extraOffers
        .map((offer) => {
          const chosen = existingProducts.find((p) => p.id === offer.productId);
          const resolvedTitle = offer.title.trim() || chosen?.name || '';
          const resolvedPrice =
            offer.price.trim() !== ''
              ? parseFloat(offer.price) || 0
              : chosen?.price || 0;
          return {
            id: offer.id,
            productId: offer.productId || undefined,
            title: resolvedTitle,
            price: resolvedPrice,
            imageUrl: chosen?.imageUrl || offer.imageUrl || undefined,
          };
        })
        .filter((o) => o.title && o.price > 0);

      const firstOffer = normalizedOffers[0];

      const payload = {
        ...formData,
        price: Math.round(parseFloat(formData.price) || 0),
        zenofyProductId: formData.zenofyProductId || undefined,
        contentUrl: formData.contentUrl || undefined,
        checkoutSettings: {
          ...(fullProduct?.checkoutSettings || {}),
          zenofyProductId: formData.zenofyProductId || undefined,
          extraOffers: normalizedOffers,
          orderBump: firstOffer
            ? {
                enabled: true,
                title: firstOffer.title,
                price: firstOffer.price,
                productId: firstOffer.productId,
                imageUrl: firstOffer.imageUrl,
              }
            : {
                enabled: false,
                title: '',
                price: 0,
              },
          postPurchase: {
            upsellUrl: upsellUrl.trim(),
            downsellUrl: downsellUrl.trim(),
          },
          upsellUrl: upsellUrl.trim(),
          downsellUrl: downsellUrl.trim(),
          customCheckout: {
            ...(fullProduct?.checkoutSettings?.customCheckout || {}),
            zenofyProductId: formData.zenofyProductId || undefined,
          },
        },
        status,
        category,
      };

      const res = await fetch(`/api/products/${resolvedParams.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        const updated = await res.json();
        setFullProduct(updated);
        setToastMessage('Dados do produto atualizados!');
        setSaveSuccess(true);
        setTimeout(() => setSaveSuccess(false), 3500);

        if (proceedToConfig) {
          setActiveTab('config');
        }
      } else {
        setToastMessage('Erro ao salvar produto.');
      }
    } catch (err) {
      console.error(err);
      setToastMessage('Erro de conexão ao salvar.');
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async () => {
    const confirmed = window.confirm(`Tem certeza que deseja apagar o produto "${fullProduct?.name || 'este produto'}" permanentemente?\nEsta ação não pode ser desfeita.`);
    if (!confirmed) return;

    try {
      const res = await fetch(`/api/products/${resolvedParams.id}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        router.push('/dashboard/products');
      } else {
        const data = await res.json();
        alert(data.error || 'Erro ao eliminar o produto.');
      }
    } catch (e) {
      console.error('Erro ao eliminar produto:', e);
      alert('Erro de conexão ao eliminar produto.');
    }
  };

  if (fetching) {
    return (
      <div className="max-w-5xl mx-auto py-24 text-center text-[#94A3B8] animate-fadeIn">
        <div className="w-10 h-10 border-2 border-violet-500 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
        <p className="text-sm font-medium">A carregar configurações do produto...</p>
      </div>
    );
  }

  const tracking = fullProduct?.tracking || {};
  const checkoutSettings = fullProduct?.checkoutSettings || {};
  const automation = fullProduct?.automation || {};

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-20 animate-fadeIn">
      {/* Toast Feedback */}
      {saveSuccess && (
        <div className="fixed top-6 right-6 z-50 p-4 rounded-2xl bg-[#121016] border border-emerald-500/50 shadow-2xl text-emerald-300 text-sm flex items-center gap-3 animate-fadeIn">
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
          <span className="font-semibold">{toastMessage}</span>
          <button onClick={() => setSaveSuccess(false)} className="ml-2 text-[#94A3B8] hover:text-white cursor-pointer">✕</button>
        </div>
      )}

      {/* Stepper Breadcrumbs as requested in Print 2 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#1E1B26] pb-4">
        <div>
          <div className="flex items-center gap-2.5 text-xs font-semibold text-[#64748B] mb-1.5">
            <Link href="/dashboard/products/new" className="hover:text-white transition-colors">
              1. Tipo
            </Link>
            <span className="text-[#332E3F]">›</span>
            <button
              type="button"
              onClick={() => setActiveTab('details')}
              className={`transition-colors cursor-pointer ${
                activeTab === 'details' ? 'text-violet-400 font-bold' : 'hover:text-white'
              }`}
            >
              2. Produto
            </button>
            <span className="text-[#332E3F]">›</span>
            <button
              type="button"
              onClick={() => setActiveTab('config')}
              className={`transition-colors cursor-pointer ${
                activeTab === 'config' ? 'text-violet-400 font-bold' : 'hover:text-white'
              }`}
            >
              3. Configurar
            </button>
          </div>

          <div className="flex items-baseline gap-3 flex-wrap">
            <h1 className="text-2xl sm:text-3xl font-black text-[#F8FAFC] tracking-tight">
              {activeTab === 'config' ? 'Nova integração' : 'Editar Produto'}
            </h1>
            <span className="text-sm font-semibold text-[#64748B]">
              {activeTab === 'config' ? '— Escolha o tipo de integração' : '— Informações gerais e valores'}
            </span>
          </div>
        </div>

        {/* Product context pill & Live checkout shortcut */}
        <div className="flex items-center gap-2.5 flex-wrap self-start sm:self-auto">
          <div className="px-3 py-1.5 rounded-xl bg-[#121016] border border-[#1E1B26] flex items-center gap-2 text-xs">
            <span className="font-bold text-white truncate max-w-[150px]">{fullProduct?.name || 'Produto'}</span>
            <span className="text-[#64748B]">|</span>
            <span className="font-mono text-violet-400 font-semibold">{formatMZN(fullProduct?.price || 0)}</span>
          </div>

          <a
            href={`/pay/${resolvedParams.id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="px-3.5 py-1.5 rounded-xl bg-[#16131F] hover:bg-[#1E1B26] border border-[#2A2636] hover:border-violet-500/50 text-[#F8FAFC] font-semibold text-xs flex items-center gap-1.5 transition-all shadow-sm"
            title="Abrir checkout ao vivo deste produto"
          >
            <svg className="w-3.5 h-3.5 text-violet-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
            </svg>
            <span>Ver Checkout</span>
          </a>

          <button
            type="button"
            onClick={handleDelete}
            className="px-3.5 py-1.5 rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-400 hover:text-red-300 font-semibold text-xs flex items-center gap-1.5 transition-all shadow-sm cursor-pointer"
            title="Eliminar produto permanentemente"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
            </svg>
            <span>Eliminar</span>
          </button>

          {/* Quick tab switcher pill */}
          <div className="flex bg-[#121016] border border-[#1E1B26] rounded-xl p-1">
            <button
              type="button"
              onClick={() => setActiveTab('details')}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                activeTab === 'details'
                  ? 'bg-violet-600 text-white shadow'
                  : 'text-[#94A3B8] hover:text-white'
              }`}
            >
              2. Produto
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('config')}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                activeTab === 'config'
                  ? 'bg-violet-600 text-white shadow'
                  : 'text-[#94A3B8] hover:text-white'
              }`}
            >
              3. Configurar
            </button>
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* VIEW 1: STEP 3 - NOVA INTEGRAÇÃO (EXACT MATCH FOR PRINT 2 IN OTTERFY THEME) */}
      {/* ========================================================================= */}
      {activeTab === 'config' && (
        <div className="space-y-8 animate-fadeIn">
          {/* SECTION 1: Rastreamento e conversões */}
          <div className="space-y-3">
            <div className="flex items-baseline gap-2">
              <h2 className="text-base font-bold text-[#F8FAFC] tracking-tight">Rastreamento e conversões</h2>
              <span className="text-xs text-[#64748B]">— Pixels, analytics e atribuição de vendas</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {/* Meta */}
              <button
                type="button"
                onClick={() => handleOpenIntegration('meta')}
                className="group relative p-5 rounded-2xl bg-[#121016] hover:bg-[#181522] border border-[#1E1B26] hover:border-violet-500/50 hover:shadow-[0_0_20px_rgba(124,58,237,0.15)] transition-all flex flex-col items-center justify-center text-center cursor-pointer min-h-[115px]"
              >
                {tracking.metaPixelId ? (
                  <span className="absolute top-3 right-3 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    Ativo
                  </span>
                ) : (
                  <span className="absolute top-3 right-3 text-[10px] text-[#64748B] group-hover:text-violet-400 transition-colors">
                    Configurar
                  </span>
                )}
                <div className="text-[#94A3B8] group-hover:text-violet-400 transition-colors mb-2.5">
                  <svg className="w-7 h-7" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/>
                  </svg>
                </div>
                <span className="text-xs font-semibold text-[#F8FAFC] group-hover:text-violet-300">Meta</span>
              </button>

              {/* TikTok */}
              <button
                type="button"
                onClick={() => handleOpenIntegration('tiktok')}
                className="group relative p-5 rounded-2xl bg-[#121016] hover:bg-[#181522] border border-[#1E1B26] hover:border-violet-500/50 hover:shadow-[0_0_20px_rgba(124,58,237,0.15)] transition-all flex flex-col items-center justify-center text-center cursor-pointer min-h-[115px]"
              >
                {tracking.tiktokPixelId ? (
                  <span className="absolute top-3 right-3 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                    Ativo
                  </span>
                ) : (
                  <span className="absolute top-3 right-3 text-[10px] text-[#64748B] group-hover:text-violet-400 transition-colors">
                    Configurar
                  </span>
                )}
                <div className="text-[#94A3B8] group-hover:text-violet-400 transition-colors mb-2.5">
                  <svg className="w-7 h-7" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.24 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z"/>
                  </svg>
                </div>
                <span className="text-xs font-semibold text-[#F8FAFC] group-hover:text-violet-300">TikTok</span>
              </button>

              {/* Google Analytics */}
              <button
                type="button"
                onClick={() => handleOpenIntegration('google_analytics')}
                className="group relative p-5 rounded-2xl bg-[#121016] hover:bg-[#181522] border border-[#1E1B26] hover:border-violet-500/50 hover:shadow-[0_0_20px_rgba(124,58,237,0.15)] transition-all flex flex-col items-center justify-center text-center cursor-pointer min-h-[115px]"
              >
                {tracking.googleAnalyticsId ? (
                  <span className="absolute top-3 right-3 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                    Ativo
                  </span>
                ) : (
                  <span className="absolute top-3 right-3 text-[10px] text-[#64748B] group-hover:text-violet-400 transition-colors">
                    Configurar
                  </span>
                )}
                <div className="text-[#94A3B8] group-hover:text-violet-400 transition-colors mb-2.5">
                  <svg className="w-7 h-7" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8zm-1-13h2v6h-2zm0 8h2v2h-2z"/>
                  </svg>
                </div>
                <span className="text-xs font-semibold text-[#F8FAFC] group-hover:text-violet-300">Google Analytics</span>
              </button>

              {/* Google Ads */}
              <button
                type="button"
                onClick={() => handleOpenIntegration('google_ads')}
                className="group relative p-5 rounded-2xl bg-[#121016] hover:bg-[#181522] border border-[#1E1B26] hover:border-violet-500/50 hover:shadow-[0_0_20px_rgba(124,58,237,0.15)] transition-all flex flex-col items-center justify-center text-center cursor-pointer min-h-[115px]"
              >
                {tracking.googleAdsId ? (
                  <span className="absolute top-3 right-3 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                    Ativo
                  </span>
                ) : (
                  <span className="absolute top-3 right-3 text-[10px] text-[#64748B] group-hover:text-violet-400 transition-colors">
                    Configurar
                  </span>
                )}
                <div className="text-[#94A3B8] group-hover:text-violet-400 transition-colors mb-2.5">
                  <svg className="w-7 h-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                    <circle cx="12" cy="12" r="10" />
                    <path d="M8 12l3 3 5-6" />
                  </svg>
                </div>
                <span className="text-xs font-semibold text-[#F8FAFC] group-hover:text-violet-300">Google Ads</span>
              </button>

              {/* UTMify */}
              <button
                type="button"
                onClick={() => handleOpenIntegration('utmify')}
                className="group relative p-5 rounded-2xl bg-[#121016] hover:bg-[#181522] border border-[#1E1B26] hover:border-violet-500/50 hover:shadow-[0_0_20px_rgba(124,58,237,0.15)] transition-all flex flex-col items-center justify-center text-center cursor-pointer min-h-[115px]"
              >
                {tracking.utmifyPixelId ? (
                  <span className="absolute top-3 right-3 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    Ativo
                  </span>
                ) : (
                  <span className="absolute top-3 right-3 text-[10px] text-[#64748B] group-hover:text-violet-400 transition-colors">
                    Configurar
                  </span>
                )}
                <div className="w-9 h-9 rounded-xl overflow-hidden shrink-0 mb-2.5 flex items-center justify-center border border-[#1E1B26] group-hover:border-violet-500/50 shadow-sm transition-all">
                  <img src="/logos/utmify.png" alt="Utmify" className="w-full h-full object-cover" />
                </div>
                <span className="text-xs font-semibold text-[#F8FAFC] group-hover:text-violet-300">UTMify</span>
              </button>

              {/* Google Tag Manager */}
              <button
                type="button"
                onClick={() => handleOpenIntegration('gtm')}
                className="group relative p-5 rounded-2xl bg-[#121016] hover:bg-[#181522] border border-[#1E1B26] hover:border-violet-500/50 hover:shadow-[0_0_20px_rgba(124,58,237,0.15)] transition-all flex flex-col items-center justify-center text-center cursor-pointer min-h-[115px]"
              >
                {tracking.gtmId ? (
                  <span className="absolute top-3 right-3 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                    Ativo
                  </span>
                ) : (
                  <span className="absolute top-3 right-3 text-[10px] text-[#64748B] group-hover:text-violet-400 transition-colors">
                    Configurar
                  </span>
                )}
                <div className="text-[#94A3B8] group-hover:text-violet-400 transition-colors mb-2.5">
                  <svg className="w-7 h-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" />
                  </svg>
                </div>
                <span className="text-xs font-semibold text-[#F8FAFC] group-hover:text-violet-300">Google Tag Manager</span>
              </button>
            </div>
          </div>

          {/* SECTION 2: Vendas e checkout */}
          <div className="space-y-3">
            <div className="flex items-baseline gap-2">
              <h2 className="text-base font-bold text-[#F8FAFC] tracking-tight">Vendas e checkout</h2>
              <span className="text-xs text-[#64748B]">— Aumente as vendas com ofertas e personalização</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
              {/* Cupons de desconto */}
              <button
                type="button"
                onClick={() => handleOpenIntegration('coupons')}
                className="group relative p-5 rounded-2xl bg-[#121016] hover:bg-[#181522] border border-[#1E1B26] hover:border-violet-500/50 hover:shadow-[0_0_20px_rgba(124,58,237,0.15)] transition-all flex flex-col items-center justify-center text-center cursor-pointer min-h-[115px]"
              >
                {checkoutSettings.coupons && checkoutSettings.coupons.length > 0 ? (
                  <span className="absolute top-3 right-3 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-violet-600/20 text-violet-300 border border-violet-500/30">
                    {checkoutSettings.coupons.length} {checkoutSettings.coupons.length === 1 ? 'cupom' : 'cupons'}
                  </span>
                ) : (
                  <span className="absolute top-3 right-3 text-[10px] text-[#64748B] group-hover:text-violet-400 transition-colors">
                    Configurar
                  </span>
                )}
                <div className="text-[#94A3B8] group-hover:text-violet-400 transition-colors mb-2.5">
                  <svg className="w-7 h-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15 5v2m0 4v2m0 4v2M5 5a2 2 0 00-2 2v3a2 2 0 110 4v3a2 2 0 002 2h14a2 2 0 002-2v-3a2 2 0 110-4V7a2 2 0 00-2-2H5z" />
                  </svg>
                </div>
                <span className="text-xs font-semibold text-[#F8FAFC] group-hover:text-violet-300">Cupons de desconto</span>
              </button>

              {/* Order bump */}
              <button
                type="button"
                onClick={() => handleOpenIntegration('order_bump')}
                className="group relative p-5 rounded-2xl bg-[#121016] hover:bg-[#181522] border border-[#1E1B26] hover:border-violet-500/50 hover:shadow-[0_0_20px_rgba(124,58,237,0.15)] transition-all flex flex-col items-center justify-center text-center cursor-pointer min-h-[115px]"
              >
                {((checkoutSettings.extraOffers && checkoutSettings.extraOffers.length > 0) || checkoutSettings.orderBump?.enabled) ? (
                  <span className="absolute top-3 right-3 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                    Ativo
                  </span>
                ) : (
                  <span className="absolute top-3 right-3 text-[10px] text-[#64748B] group-hover:text-violet-400 transition-colors">
                    Configurar
                  </span>
                )}
                <div className="text-[#94A3B8] group-hover:text-violet-400 transition-colors mb-2.5">
                  <svg className="w-7 h-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
                  </svg>
                </div>
                <span className="text-xs font-semibold text-[#F8FAFC] group-hover:text-violet-300">Order bump</span>
              </button>

              {/* Upsell pós-compra */}
              <button
                type="button"
                onClick={() => handleOpenIntegration('upsell')}
                className="group relative p-5 rounded-2xl bg-[#121016] hover:bg-[#181522] border border-[#1E1B26] hover:border-violet-500/50 hover:shadow-[0_0_20px_rgba(124,58,237,0.15)] transition-all flex flex-col items-center justify-center text-center cursor-pointer min-h-[115px]"
              >
                {(checkoutSettings.postPurchase?.upsellUrl || checkoutSettings.upsellUrl) ? (
                  <span className="absolute top-3 right-3 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                    Ativo
                  </span>
                ) : (
                  <span className="absolute top-3 right-3 text-[10px] text-[#64748B] group-hover:text-violet-400 transition-colors">
                    Configurar
                  </span>
                )}
                <div className="text-[#94A3B8] group-hover:text-violet-400 transition-colors mb-2.5">
                  <svg className="w-7 h-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" />
                  </svg>
                </div>
                <span className="text-xs font-semibold text-[#F8FAFC] group-hover:text-violet-300">Upsell pós-compra</span>
              </button>

              {/* Checkout personalizado (Banner, Timer de Escassez & Garantia) */}
              <button
                type="button"
                onClick={() => handleOpenIntegration('custom_checkout')}
                className="group relative p-5 rounded-2xl bg-[#121016] hover:bg-[#181522] border border-[#1E1B26] hover:border-violet-500/50 hover:shadow-[0_0_20px_rgba(124,58,237,0.15)] transition-all flex flex-col items-center justify-center text-center cursor-pointer min-h-[115px]"
              >
                {(checkoutSettings.customCheckout?.bannerUrl || checkoutSettings.customCheckout?.urgencyTimer !== false) ? (
                  <span className="absolute top-3 right-3 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-violet-600/20 text-violet-300 border border-violet-500/30 flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-violet-400" />
                    Personalizado
                  </span>
                ) : (
                  <span className="absolute top-3 right-3 text-[10px] text-[#64748B] group-hover:text-violet-400 transition-colors">
                    Configurar
                  </span>
                )}
                <div className="text-[#94A3B8] group-hover:text-violet-400 transition-colors mb-2.5">
                  <svg className="w-7 h-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                  </svg>
                </div>
                <span className="text-xs font-semibold text-[#F8FAFC] group-hover:text-violet-300">Checkout personalizado</span>
              </button>

              {/* WhatsApp chat */}
              <button
                type="button"
                onClick={() => handleOpenIntegration('whatsapp')}
                className="group relative p-5 rounded-2xl bg-[#121016] hover:bg-[#181522] border border-[#1E1B26] hover:border-violet-500/50 hover:shadow-[0_0_20px_rgba(124,58,237,0.15)] transition-all flex flex-col items-center justify-center text-center cursor-pointer min-h-[115px]"
              >
                {checkoutSettings.whatsappSupport?.phone ? (
                  <span className="absolute top-3 right-3 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                    Ativo
                  </span>
                ) : (
                  <span className="absolute top-3 right-3 text-[10px] text-[#64748B] group-hover:text-violet-400 transition-colors">
                    Configurar
                  </span>
                )}
                <div className="text-[#94A3B8] group-hover:text-violet-400 transition-colors mb-2.5">
                  <svg className="w-7 h-7" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M17.472 14.382c-.301-.15-1.777-.877-2.052-.977-.276-.101-.477-.15-.678.15-.2.3-.778.977-.954 1.178-.175.2-.351.226-.652.075-.301-.15-1.272-.469-2.423-1.496-.896-.799-1.5-1.786-1.676-2.087-.175-.301-.019-.464.132-.614.136-.135.301-.351.452-.527.15-.175.2-.301.301-.501.101-.2.05-.376-.025-.526-.075-.15-.678-1.631-.93-2.235-.245-.589-.494-.509-.678-.519-.176-.01-.376-.01-.577-.01-.2 0-.527.075-.803.376s-1.054 1.029-1.054 2.509 1.079 2.91 1.229 3.111c.15.201 2.124 3.243 5.145 4.549.718.311 1.279.497 1.716.636.721.229 1.377.197 1.895.12.577-.087 1.777-.727 2.028-1.429.25-.702.25-1.303.175-1.429-.075-.126-.276-.201-.577-.351zM12 21.82c-1.782 0-3.48-.466-4.966-1.28l-.356-.197-3.69 1.018 1.002-3.582-.232-.37C3.003 16.035 2.5 14.07 2.5 12c0-5.238 4.262-9.5 9.5-9.5 2.538 0 4.924.988 6.718 2.782A9.444 9.444 0 0121.5 12c0 5.238-4.262 9.5-9.5 9.5z"/>
                  </svg>
                </div>
                <span className="text-xs font-semibold text-[#F8FAFC] group-hover:text-violet-300">WhatsApp chat</span>
              </button>
            </div>
          </div>

          {/* SECTION 3: Automação */}
          <div className="space-y-3">
            <div className="flex items-baseline gap-2">
              <h2 className="text-base font-bold text-[#F8FAFC] tracking-tight">Automação</h2>
              <span className="text-xs text-[#64748B]">— Conecte ferramentas externas e fluxos automáticos</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {/* Webhook */}
              <button
                type="button"
                onClick={() => handleOpenIntegration('webhook')}
                className="group relative p-5 rounded-2xl bg-[#121016] hover:bg-[#181522] border border-[#1E1B26] hover:border-violet-500/50 hover:shadow-[0_0_20px_rgba(124,58,237,0.15)] transition-all flex flex-col items-center justify-center text-center cursor-pointer min-h-[115px]"
              >
                {automation.webhookUrl ? (
                  <span className="absolute top-3 right-3 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    Ativo ({automation.webhookEvents?.length || 1} {automation.webhookEvents?.length === 1 ? 'evento' : 'eventos'})
                  </span>
                ) : (
                  <span className="absolute top-3 right-3 text-[10px] text-[#64748B] group-hover:text-violet-400 transition-colors">
                    Configurar
                  </span>
                )}
                <div className="text-[#94A3B8] group-hover:text-violet-400 transition-colors mb-2.5">
                  <svg className="w-7 h-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M8 9l3 3-3 3m5 0h3M5 20h14a2 2 0 002-2V6a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                  </svg>
                </div>
                <span className="text-xs font-semibold text-[#F8FAFC] group-hover:text-violet-300">Webhook</span>
              </button>

              {/* Recuperação de carrinho */}
              <button
                type="button"
                onClick={() => handleOpenIntegration('cart_recovery')}
                className="group relative p-5 rounded-2xl bg-[#121016] hover:bg-[#181522] border border-[#1E1B26] hover:border-violet-500/50 hover:shadow-[0_0_20px_rgba(124,58,237,0.15)] transition-all flex flex-col items-center justify-center text-center cursor-pointer min-h-[115px]"
              >
                {automation.cartRecoveryEmail !== false ? (
                  <span className="absolute top-3 right-3 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                    Ativo
                  </span>
                ) : (
                  <span className="absolute top-3 right-3 text-[10px] text-[#64748B] group-hover:text-violet-400 transition-colors">
                    Configurar
                  </span>
                )}
                <div className="text-[#94A3B8] group-hover:text-violet-400 transition-colors mb-2.5">
                  <svg className="w-7 h-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                  </svg>
                </div>
                <span className="text-xs font-semibold text-[#F8FAFC] group-hover:text-violet-300">Recuperação de carrinho</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* VIEW 2: STEP 2 - DADOS DO PRODUTO (NAME, PRICE, COVER, DESCRIPTION)        */}
      {/* ========================================================================= */}
      {activeTab === 'details' && (
        <div className="bg-[#121016] border border-[#1E1B26] rounded-2xl p-6 sm:p-8 shadow-2xl animate-fadeIn">
          <form onSubmit={(e) => handleSaveDetails(e, false)} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {/* Capa do produto preview */}
              <div>
                <label className="block text-xs font-semibold text-[#94A3B8] mb-2">
                  Capa do Produto
                </label>
                <ImageDropzone
                  value={formData.imageUrl}
                  onChange={(url) => setFormData({ ...formData, imageUrl: url })}
                  onRemove={() => setFormData({ ...formData, imageUrl: '' })}
                  label="Capa do Produto"
                  sublabel="Arraste ou clique para selecionar do computador"
                  aspectRatio="square"
                />
              </div>

              {/* Informações detalhadas */}
              <div className="md:col-span-2 space-y-5">
                <div>
                  <label className="block text-xs font-semibold text-[#94A3B8] mb-1.5">
                    Nome do Produto <span className="text-violet-400">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    className="w-full bg-[#0F0E14] border border-[#1E1B26] focus:border-violet-500 rounded-xl px-4 py-2.5 text-[#F8FAFC] focus:outline-none text-sm font-semibold transition-colors"
                  />
                </div>

                {/* Preço & Tabela Oficial */}
                <div className="space-y-3 pt-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-[#F8FAFC]">
                      Preço do Produto (MZN) <span className="text-violet-400">*</span>
                    </label>
                    <span className="text-[10px] text-violet-400 font-mono bg-violet-600/10 px-2.5 py-1 rounded-full border border-violet-500/20 font-bold">
                      M-Pesa & e-Mola
                    </span>
                  </div>

                  {/* Custom Price Input */}
                  <div className="relative">
                    <input
                      type="number"
                      inputMode="numeric"
                      min="1"
                      step="1"
                      value={formData.price}
                      onChange={(e) => {
                        setFormData({
                          ...formData,
                          price: e.target.value.replace(/[^\d]/g, ''),
                        });
                      }}
                      placeholder="Ex: 350"
                      className="w-full px-4 py-3 pr-16 rounded-xl bg-[#0F0E14] border border-[#1E1B26] text-base text-[#F8FAFC] font-mono font-bold placeholder-[#64748B] focus:outline-none focus:border-violet-500 transition-colors"
                    />
                    <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-bold font-mono text-violet-400 pointer-events-none">
                      MZN
                    </span>
                  </div>

                  <p className="text-[11px] text-[#64748B] leading-relaxed">
                    Preço livre: o cliente paga exatamente este valor no checkout (M-Pesa / e-Mola).
                  </p>
                  <div className="pt-2">
                    <label className="block text-xs font-semibold text-[#94A3B8] mb-1.5">
                      Categoria do Produto
                    </label>
                    <select
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                      className="w-full bg-[#0F0E14] border border-[#1E1B26] focus:border-violet-500 rounded-xl px-3 py-2.5 text-[#F8FAFC] text-xs focus:outline-none transition-colors"
                    >
                      <option value="Curso Online">Curso Online</option>
                      <option value="SoftwareSaaS">Software / SaaS</option>
                      <option value="E-book">E-book / Material Digital</option>
                      <option value="Mentoria">Mentoria / Consultoria</option>
                      <option value="Evento">Ingresso / Evento</option>
                      <option value="Outro">Outro</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#94A3B8] mb-1.5">
                    Descrição do Produto
                  </label>
                  <textarea
                    rows={4}
                    value={formData.description}
                    onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                    className="w-full bg-[#0F0E14] border border-[#1E1B26] focus:border-violet-500 rounded-xl px-4 py-3 text-[#F8FAFC] text-xs focus:outline-none transition-colors resize-none"
                    placeholder="Descreva seu produto ou os benefícios principais da oferta..."
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#94A3B8] mb-1.5">
                    Link de Entrega / Conteúdo do Produto
                  </label>
                  <input
                    type="url"
                    value={formData.contentUrl}
                    onChange={(e) => setFormData({ ...formData, contentUrl: e.target.value })}
                    placeholder="https://drive.google.com/..."
                    className="w-full bg-[#0F0E14] border border-[#1E1B26] focus:border-violet-500 rounded-xl px-4 py-3 text-xs text-[#F8FAFC] font-mono focus:outline-none transition-colors"
                  />
                  <p className="text-[11px] text-[#64748B] mt-1.5">
                    Este link será disponibilizado ao comprador após o pagamento.
                  </p>
                </div>

                {/* ============================================================== */}
                {/* OFERTAS EXTRA NO CHECKOUT (ORDER BUMP) — IGUAL AO PRINT        */}
                {/* ============================================================== */}
                <div className="p-5 sm:p-6 rounded-2xl bg-[#0F0E14] border border-[#1E1B26] space-y-4">
                  <div>
                    <h4 className="text-sm font-bold text-[#F8FAFC]">
                      Ofertas extra no checkout <span className="font-normal text-[#94A3B8]">(order bump)</span>
                    </h4>
                    <p className="text-xs text-[#94A3B8] mt-1 leading-relaxed">
                      Escolha outros produtos seus para oferecer no checkout, antes do botão de pagamento. O cliente pode marcar uma ou mais ofertas e o valor é somado ao mesmo pagamento.
                    </p>
                  </div>

                  {extraOffers.length > 0 && (
                    <div className="space-y-3">
                      {extraOffers.map((offer, idx) => (
                        <div key={offer.id} className="p-4 rounded-xl bg-[#121016] border border-[#1E1B26] space-y-3">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-violet-400">Oferta extra #{idx + 1}</span>
                            <button
                              type="button"
                              onClick={() => setExtraOffers(extraOffers.filter((_, i) => i !== idx))}
                              className="text-xs text-red-400 hover:underline cursor-pointer"
                            >
                              Remover
                            </button>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <select
                              value={offer.productId}
                              onChange={(e) => {
                                const pid = e.target.value;
                                const chosen = existingProducts.find((p) => p.id === pid);
                                const updated = [...extraOffers];
                                updated[idx] = {
                                  ...updated[idx],
                                  productId: pid,
                                  title: chosen ? chosen.name : updated[idx].title,
                                  price: updated[idx].price || (chosen ? String(chosen.price) : ''),
                                  imageUrl: chosen ? chosen.imageUrl || null : updated[idx].imageUrl,
                                };
                                setExtraOffers(updated);
                              }}
                              className="bg-[#0F0E14] border border-[#1E1B26] focus:border-violet-500 rounded-xl px-3 py-2.5 text-xs text-[#F8FAFC] focus:outline-none"
                            >
                              <option value="">Escolher produto existente (MZN)...</option>
                              {existingProducts
                                .filter((p) => p.id !== resolvedParams.id)
                                .map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.name} ({p.price} MZN)
                                  </option>
                                ))}
                            </select>

                            <input
                              type="text"
                              value={offer.title}
                              onChange={(e) => {
                                const updated = [...extraOffers];
                                updated[idx].title = e.target.value;
                                setExtraOffers(updated);
                              }}
                              placeholder="Nome / título da oferta extra"
                              className="bg-[#0F0E14] border border-[#1E1B26] focus:border-violet-500 rounded-xl px-3 py-2.5 text-xs text-[#F8FAFC] focus:outline-none"
                            />

                            <input
                              type="number"
                              value={offer.price}
                              onChange={(e) => {
                                const updated = [...extraOffers];
                                updated[idx].price = e.target.value;
                                setExtraOffers(updated);
                              }}
                              placeholder="Preço (MZN) — vazio usa o normal"
                              className="bg-[#0F0E14] border border-[#1E1B26] focus:border-violet-500 rounded-xl px-3 py-2.5 text-xs text-[#F8FAFC] font-mono focus:outline-none"
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <div>
                    <button
                      type="button"
                      onClick={() =>
                        setExtraOffers([
                          ...extraOffers,
                          { id: `extra_${Date.now()}`, productId: '', title: '', price: '' },
                        ])
                      }
                      className="px-4 py-2.5 rounded-xl bg-[#121016] hover:bg-[#181522] border border-[#2A2636] text-[#F8FAFC] font-semibold text-xs inline-flex items-center gap-2 transition-colors cursor-pointer"
                    >
                      <span className="text-sm leading-none">+</span>
                      <span>Adicionar oferta extra</span>
                    </button>
                  </div>

                  <p className="text-[11px] text-[#64748B] leading-relaxed">
                    Só aparecem produtos com a mesma moeda deste produto. Se o preço ficar vazio, usa o preço normal do produto escolhido.
                  </p>
                </div>

                {/* ============================================================== */}
                {/* OFERTAS PÓS-COMPRA (OPCIONAL) — UPSELL & DOWNSELL IGUAL PRINT  */}
                {/* ============================================================== */}
                <div className="p-5 sm:p-6 rounded-2xl bg-[#0F0E14] border border-[#1E1B26] space-y-4">
                  <div>
                    <h4 className="text-sm font-bold text-[#F8FAFC]">
                      Ofertas pós-compra <span className="font-normal text-[#94A3B8]">(opcional)</span>
                    </h4>
                    <p className="text-xs text-[#94A3B8] mt-1 leading-relaxed">
                      Se preencher um link de upsell, o comprador será redirecionado para esse link assim que o pagamento for aprovado.
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-[#F8FAFC]">Link de upsell</label>
                    <input
                      type="url"
                      value={upsellUrl}
                      onChange={(e) => setUpsellUrl(e.target.value)}
                      placeholder="https://..."
                      className="w-full bg-[#121016] border border-[#1E1B26] focus:border-violet-500 rounded-xl px-4 py-3 text-xs text-[#F8FAFC] font-mono focus:outline-none transition-colors"
                    />
                    <p className="text-[11px] text-[#64748B]">
                      Após a compra aprovada, o cliente é levado automaticamente para este link.
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-[#F8FAFC]">Link de downsell</label>
                    <input
                      type="url"
                      value={downsellUrl}
                      onChange={(e) => setDownsellUrl(e.target.value)}
                      placeholder="https://..."
                      className="w-full bg-[#121016] border border-[#1E1B26] focus:border-violet-500 rounded-xl px-4 py-3 text-xs text-[#F8FAFC] font-mono focus:outline-none transition-colors"
                    />
                    <p className="text-[11px] text-[#64748B]">
                      Alternativa caso o cliente recuse o upsell.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3 pt-2">
                  <span className="text-xs text-[#94A3B8]">Status do Produto:</span>
                  <button
                    type="button"
                    onClick={() => setStatus(status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE')}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-all cursor-pointer ${
                      status === 'ACTIVE'
                        ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                        : 'bg-[#16131F] text-[#94A3B8] border-[#1E1B26]'
                    }`}
                  >
                    {status === 'ACTIVE' ? '● Produto Ativo' : '○ Produto Inativo'}
                  </button>
                </div>
              </div>
            </div>

            {/* Actions for Tab Details */}
            <div className="flex items-center justify-between gap-4 pt-4 border-t border-[#1E1B26] flex-wrap">
              <Link
                href="/dashboard/products"
                className="px-5 py-2.5 bg-[#0F0E14] hover:bg-[#16131F] border border-[#1E1B26] text-[#94A3B8] hover:text-white font-semibold text-xs rounded-xl transition-colors"
              >
                ← Voltar à Lista
              </Link>

              <div className="flex items-center gap-3">
                <button
                  type="submit"
                  disabled={loading}
                  className="px-5 py-2.5 rounded-xl border border-[#2A2636] hover:border-violet-500 text-xs font-semibold text-white bg-[#16131F] hover:bg-[#1C1826] transition-all cursor-pointer"
                >
                  Salvar Alterações
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={(e) => handleSaveDetails(e, true)}
                  className="laser-button px-5 py-2.5 text-xs font-bold text-white rounded-xl shadow-lg cursor-pointer flex items-center gap-2"
                >
                  <span>Avançar para Integrações (Passo 3)</span>
                  <span>→</span>
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Integration Configuration Drawer / Modal */}
      {isConfigOpen && fullProduct && (
        <ProductConfigModal
          product={fullProduct}
          isOpen={isConfigOpen}
          initialSubview={modalSubview}
          onClose={() => {
            setIsConfigOpen(false);
            setModalSubview(null);
          }}
          onSaved={handleProductConfigSaved}
        />
      )}
    </div>
  );
}

export default function EditProductPage(props: PageProps) {
  return (
    <Suspense fallback={<div className="p-8 text-center text-xs text-[#94A3B8]">Carregando produto...</div>}>
      <EditProductContent {...props} />
    </Suspense>
  );
}
