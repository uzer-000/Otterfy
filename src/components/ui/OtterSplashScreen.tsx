'use client';

import React, { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import OtterLoadingAnimation from './OtterLoadingAnimation';

/**
 * Splash Screen de abertura rápida (1.65s máx.):
 * Mantém a página desfocada (blur) atrás enquanto as peças surgem e formam a logo Otterfy,
 * depois dissolve o blur revelando a dashboard/app.
 * No checkout (/pay) e entrega (/access), é DESATIVADA para abertura instantânea ao cliente.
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

    // Animação rápida de 1.35s + 300ms de transição do blur -> total ~1.65s
    const fullAnimationMs = 1350;
    const fadeDurationMs = 300;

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
      data-leaving={isFadingOut ? 'true' : 'false'}
      className="fixed inset-0 z-[9999] flex flex-col items-center justify-center select-none otter-splash-container"
      style={{
        backgroundColor: 'var(--otter-overlay-bg)',
      }}
      aria-hidden={isFadingOut}
    >
      <OtterLoadingAnimation size="splash" idPrefix="splash" />
    </div>
  );
}
