'use client';

import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';

const OtterLoadingAnimation = dynamic(() => import('./OtterLoadingAnimation'), {
  ssr: false,
});

/**
 * Splash Screen inicial leve ao abrir a plataforma pela primeira vez na sessão.
 * No checkout (/pay), acesso (/access) e auth (/auth), é DESATIVADA para carregamento instantâneo.
 */
export default function OtterSplashScreen() {
  const pathname = usePathname();
  const skipSplash =
    !pathname ||
    pathname.startsWith('/pay') ||
    pathname.startsWith('/access') ||
    pathname.startsWith('/auth');

  const [mounted, setMounted] = useState(false);
  const [isFadingOut, setIsFadingOut] = useState(false);

  useEffect(() => {
    if (skipSplash) return;

    try {
      if (sessionStorage.getItem('otterfy_splash_seen') === '1') return;
      sessionStorage.setItem('otterfy_splash_seen', '1');
    } catch {}

    const fullAnimationMs = 850;
    const fadeDurationMs = 220;

    const showTimer = setTimeout(() => {
      setMounted(true);
    }, 0);

    const fadeTimer = setTimeout(() => {
      setIsFadingOut(true);
    }, fullAnimationMs);

    const unmountTimer = setTimeout(() => {
      setMounted(false);
    }, fullAnimationMs + fadeDurationMs);

    return () => {
      clearTimeout(showTimer);
      clearTimeout(fadeTimer);
      clearTimeout(unmountTimer);
    };
  }, [skipSplash]);

  if (!mounted || skipSplash) return null;

  return (
    <div
      id="otter-splash-screen"
      className={`fixed inset-0 z-[9999] flex flex-col items-center justify-center transition-opacity duration-200 ease-out select-none otter-splash-container ${
        isFadingOut ? 'opacity-0 pointer-events-none' : 'opacity-100'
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
