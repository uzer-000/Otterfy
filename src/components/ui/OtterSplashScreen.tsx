'use client';

import React, { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import OtterLoadingAnimation from './OtterLoadingAnimation';

/**
 * Splash Screen inicial ao abrir ou recarregar o aplicativo Otterfy (desktop e telemóvel).
 * No checkout (/pay) e entrega (/access), é DESATIVADA para carregamento instantâneo ao comprador.
 */
export default function OtterSplashScreen() {
  const pathname = usePathname();
  const skipSplash =
    !pathname ||
    pathname.startsWith('/pay') ||
    pathname.startsWith('/access');

  const [mounted, setMounted] = useState(!skipSplash);
  const [isFadingOut, setIsFadingOut] = useState(false);

  useEffect(() => {
    if (skipSplash) {
      setMounted(false);
      return;
    }

    setMounted(true);
    setIsFadingOut(false);

    // Tempo suficiente para a animação oficial montar, acender a barra roxa e piscar os olhos
    const fullAnimationMs = 2100;
    const fadeDurationMs = 320;

    const fadeTimer = setTimeout(() => {
      setIsFadingOut(true);
    }, fullAnimationMs);

    const unmountTimer = setTimeout(() => {
      setMounted(false);
    }, fullAnimationMs + fadeDurationMs);

    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(unmountTimer);
    };
  }, [skipSplash]);

  if (!mounted || skipSplash) return null;

  return (
    <div
      id="otter-splash-screen"
      className={`fixed inset-0 z-[9999] flex flex-col items-center justify-center transition-all duration-300 ease-out select-none otter-splash-container ${
        isFadingOut ? 'opacity-0 scale-[1.02] pointer-events-none' : 'opacity-100 scale-100'
      }`}
      style={{
        backgroundColor: 'var(--otter-bg)',
      }}
      aria-hidden={isFadingOut}
    >
      <OtterLoadingAnimation size="splash" idPrefix="splash" />
    </div>
  );
}
