'use client';

import { useState, useEffect, useRef } from 'react';
import { signIn } from 'next-auth/react';
import Image from 'next/image';
import Link from 'next/link';
import OtterTooltip from '@/components/ui/OtterTooltip';
import { applyThemeInstant } from '@/lib/theme';
import { useRubberBand } from '@/lib/useRubberBand';

export type AuthMethod = 'google' | 'apple' | 'credentials';

interface LoginClientProps {
  configuredOAuth: {
    google: boolean;
    apple: boolean;
  };
  initialError?: string;
}

const LAST_AUTH_STORAGE_KEY = 'otterfy_last_auth_method';

function LastAccessBadge({ isDark }: { isDark: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border shrink-0 ${
        isDark
          ? 'bg-violet-500/20 text-violet-200 border-violet-400/35'
          : 'bg-violet-50 text-violet-700 border-violet-200'
      }`}
    >
      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
      Último acesso
    </span>
  );
}

export default function LoginClient({ configuredOAuth, initialError }: LoginClientProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [oauthLoading, setOauthLoading] = useState<'google' | 'apple' | null>(null);
  const [showEmailForm, setShowEmailForm] = useState(Boolean(initialError));
  const [error, setError] = useState('');
  const [oauthNotice, setOauthNotice] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [lastAuthMethod, setLastAuthMethod] = useState<AuthMethod>('google');
  const [errorShakeKey, setErrorShakeKey] = useState(0);
  const emailInputRef = useRef<HTMLInputElement | null>(null);
  const { rubberProps, rubberStyle } = useRubberBand(24);

  useEffect(() => {
    try {
      const savedTheme = (localStorage.getItem('otterfy-theme') as 'light' | 'dark') || 'light';
      setTheme(savedTheme);
      const savedMethod = localStorage.getItem(LAST_AUTH_STORAGE_KEY);
      if (savedMethod === 'google' || savedMethod === 'apple' || savedMethod === 'credentials') {
        setLastAuthMethod(savedMethod);
      }
    } catch {
      setTheme('light');
    }
  }, []);

  useEffect(() => {
    if (showEmailForm) {
      const id = window.setTimeout(() => emailInputRef.current?.focus(), 60);
      return () => window.clearTimeout(id);
    }
  }, [showEmailForm]);

  const triggerError = (message: string) => {
    setError(message);
    setErrorShakeKey((k) => k + 1);
  };

  useEffect(() => {
    if (initialError === 'AccessDenied') {
      setShowEmailForm(true);
      triggerError('A sua conta foi recusada ou suspensa pela administração da Otterfy. Contacte o suporte.');
    } else if (initialError) {
      triggerError('Não foi possível concluir a autenticação. Verifique os seus dados e tente novamente.');
    }
  }, [initialError]);

  const isDark = theme === 'dark';

  const toggleTheme = () => {
    const next = isDark ? 'light' : 'dark';
    setTheme(next);
    applyThemeInstant(next);
  };

  const rememberAuthMethod = (method: AuthMethod) => {
    setLastAuthMethod(method);
    try {
      localStorage.setItem(LAST_AUTH_STORAGE_KEY, method);
    } catch {
      // ignore
    }
  };

  const handleOAuthLogin = async (provider: 'google' | 'apple') => {
    setError('');
    setOauthNotice('');

    const isConfigured = provider === 'google' ? configuredOAuth.google : configuredOAuth.apple;
    if (!isConfigured) {
      const envHint =
        provider === 'google'
          ? 'AUTH_GOOGLE_ID e AUTH_GOOGLE_SECRET'
          : 'AUTH_APPLE_ID e AUTH_APPLE_SECRET';
      setOauthNotice(
        `O acesso com ${provider === 'google' ? 'Google' : 'Apple'} está pronto. Para ativar o login OAuth neste ambiente, configure ${envHint} nas variáveis de ambiente.`
      );
      return;
    }

    setOauthLoading(provider);
    rememberAuthMethod(provider);
    try {
      await signIn(provider, { callbackUrl: '/dashboard' });
    } catch {
      triggerError(`Não foi possível iniciar sessão com ${provider === 'google' ? 'Google' : 'Apple'}.`);
      setOauthLoading(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    setOauthNotice('');

    try {
      const cleanEmail = email.trim().toLowerCase();
      const res = await signIn('credentials', {
        email: cleanEmail,
        password: password.trim(),
        redirect: false,
      });

      if (res?.error) {
        try {
          const checkRes = await fetch('/api/auth/status', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: cleanEmail, password: password.trim() }),
          });
          const checkData = await checkRes.json();
          if (checkData?.status === 'PENDING') {
            triggerError(
              'A sua conta está registada e aguarda aprovação da administração. Assim que o administrador aprovar no painel, o seu login será liberado automaticamente.'
            );
            return;
          }
          if (checkData?.status === 'REJECTED' || checkData?.status === 'BLOCKED') {
            triggerError(
              'A sua conta foi recusada ou suspensa pela administração da Otterfy. Contacte o suporte.'
            );
            return;
          }
        } catch {
          // ignore
        }
        triggerError('Credenciais inválidas. Verifique o seu email e senha.');
      } else {
        rememberAuthMethod('credentials');
        window.location.href = '/dashboard';
      }
    } catch {
      triggerError('Ocorreu um erro ao fazer login. Tente novamente.');
    } finally {
      setLoading(false);
    }
  };

  const inputClass = `w-full rounded-2xl pl-11 pr-4 py-3.5 text-sm border outline-none transition-all duration-200 ${
    isDark
      ? 'bg-[#12101A] border-[#262235] text-white placeholder-slate-500 focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20'
      : 'bg-[#F8F6FC] border-violet-200/80 text-[#1E1035] placeholder-slate-400 focus:border-violet-600 focus:ring-2 focus:ring-violet-500/15 focus:bg-white'
  }`;

  const primaryMethodButtonClass = `otter-pressable w-full flex items-center justify-between gap-3 rounded-2xl px-4 py-3.5 text-sm font-semibold border transition-all duration-200 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
    isDark
      ? 'bg-[#151220] hover:bg-[#1D192B] border-[#2A253A] hover:border-violet-500/45 text-white'
      : 'bg-white hover:bg-[#FAF7FF] border-violet-200/90 hover:border-violet-400 text-[#1E1035] shadow-xs'
  }`;

  return (
    <div
      className={`min-h-dvh flex flex-col lg:flex-row ${
        isDark ? 'bg-[#07060B] text-white' : 'bg-white text-[#1E1035]'
      }`}
    >
      {/* ── REAL EDITORIAL PHOTOGRAPH (Full-height on desktop left; top hero on mobile) ── */}
      <div className="relative w-full h-[36vh] min-h-[210px] max-h-[340px] lg:h-auto lg:min-h-dvh lg:max-h-none lg:w-[50%] xl:w-[54%] shrink-0 overflow-hidden">
        <Image
          src="/auth-hero-dashboard.jpg"
          alt="Otterfy — Painel de vendas e pagamentos móveis"
          fill
          priority
          sizes="(max-width: 1024px) 100vw, 54vw"
          className="object-cover object-center"
        />

        {/* Soft edge fade into canvas on mobile so bottom auth zone flows naturally */}
        <div
          className={`lg:hidden absolute inset-x-0 bottom-0 h-24 pointer-events-none bg-gradient-to-t ${
            isDark ? 'from-[#07060B] via-[#07060B]/60 to-transparent' : 'from-white via-white/60 to-transparent'
          }`}
          aria-hidden="true"
        />

        {/* Subtle top scrim for clean Otterfy logo legibility */}
        <div
          className="absolute inset-x-0 top-0 h-24 pointer-events-none bg-gradient-to-b from-black/35 to-transparent"
          aria-hidden="true"
        />

        {/* Clean brand mark anchored over top-left of real image */}
        <div className="relative z-10 p-5 sm:p-8 flex items-center justify-between">
          <Link href="/" className="inline-flex items-center gap-2.5 group">
            <div className="w-10 h-10 rounded-xl bg-white/95 backdrop-blur-md p-1.5 shadow-md ring-1 ring-black/10 flex items-center justify-center transition-transform group-hover:scale-105">
              <Image
                src="/logo.png"
                alt="Otterfy"
                width={32}
                height={32}
                className="w-full h-full object-contain rounded-lg"
                priority
              />
            </div>
            <span className="text-lg font-black tracking-tight text-white drop-shadow-sm">
              Otter<span className="text-violet-200">fy</span>
            </span>
          </Link>

          {/* Theme toggle on mobile top-right */}
          <div className="lg:hidden">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={isDark ? 'Mudar para tema claro' : 'Mudar para tema escuro'}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-white/90 backdrop-blur-md text-[#1E1035] shadow-sm cursor-pointer"
            >
              {isDark ? 'Claro' : 'Escuro'}
            </button>
          </div>
        </div>
      </div>

      {/* ── CLEAN BOX-FREE AUTH SURFACE PUSHED TO THUMB REACH ── */}
      <div className="flex-1 flex flex-col justify-between px-5 pt-2 pb-6 sm:px-10 sm:py-8 lg:px-14 xl:px-20">
        {/* Desktop theme toggle top-right */}
        <div className="hidden lg:flex items-center justify-end">
          <OtterTooltip label={isDark ? 'Mudar para Branco e Roxo' : 'Mudar para Escuro'} side="left">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={isDark ? 'Mudar para tema claro' : 'Mudar para tema escuro'}
              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                isDark
                  ? 'bg-[#12101A] border-[#231F31] text-slate-300 hover:text-white'
                  : 'bg-white border-violet-200 text-violet-800 hover:bg-violet-50'
              }`}
            >
              {isDark ? 'Branco & Roxo' : 'Escuro'}
            </button>
          </OtterTooltip>
        </div>

        {/* Bottom-anchored interactive stack: natural thumb zone on mobile & calm balance on desktop */}
        <div
          {...rubberProps}
          style={rubberStyle}
          className="mt-auto w-full max-w-[390px] mx-auto pt-4 lg:pt-8"
        >
          {/* Minimal header — zero fluff text, zero card border */}
          <div className="mb-6 flex items-center gap-3">
            <div
              className={`hidden lg:flex w-11 h-11 rounded-2xl p-1.5 items-center justify-center shrink-0 border ${
                isDark ? 'bg-[#171422] border-violet-500/30' : 'bg-violet-50 border-violet-200/80'
              }`}
            >
              <Image
                src="/logo.png"
                alt="Otterfy"
                width={34}
                height={34}
                className="w-full h-full object-contain rounded-lg"
                priority
              />
            </div>
            <h1 className={`text-2xl sm:text-[26px] font-black tracking-tight ${isDark ? 'text-white' : 'text-[#1E1035]'}`}>
              Entrar na Otterfy
            </h1>
          </div>

          {/* Error message with Shake on Error */}
          {error && (
            <div
              key={errorShakeKey}
              role="alert"
              className="otter-shake-error mb-4 flex items-start gap-2.5 bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-300 rounded-2xl p-3.5 text-xs leading-relaxed"
            >
              <svg className="w-4 h-4 mt-0.5 shrink-0" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true">
                <path
                  fillRule="evenodd"
                  d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z"
                  clipRule="evenodd"
                />
              </svg>
              <span>{error}</span>
            </div>
          )}

          {/* OAuth notice if provider keys are not configured */}
          {oauthNotice && (
            <div
              className={`mb-4 rounded-2xl p-3.5 text-xs border leading-relaxed ${
                isDark
                  ? 'bg-violet-500/10 border-violet-500/30 text-violet-200'
                  : 'bg-violet-50 border-violet-200 text-violet-800'
              }`}
            >
              {oauthNotice}
            </div>
          )}

          {!showEmailForm ? (
            /* ── GOOGLE & APPLE FIRST + EMAIL AS A CLEAN BUTTON (NO DIVIDERS) ── */
            <div className="otter-scale-enter space-y-3">
              <button
                type="button"
                onClick={() => handleOAuthLogin('google')}
                disabled={loading || oauthLoading !== null}
                className={primaryMethodButtonClass}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                    />
                  </svg>
                  <span className="truncate">
                    {oauthLoading === 'google' ? 'A ligar ao Google...' : 'Continuar com Google'}
                  </span>
                </span>
                {lastAuthMethod === 'google' && <LastAccessBadge isDark={isDark} />}
              </button>

              <button
                type="button"
                onClick={() => handleOAuthLogin('apple')}
                disabled={loading || oauthLoading !== null}
                className={primaryMethodButtonClass}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <svg
                    className={`w-5 h-5 shrink-0 ${isDark ? 'text-white' : 'text-slate-900'}`}
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <path d="M17.05 20.28c-.98.95-2.05.8-3.08.35-1.09-.46-2.09-.48-3.24 0-1.44.62-2.2.44-3.06-.35C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09l.01-.01ZM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25Z" />
                  </svg>
                  <span className="truncate">
                    {oauthLoading === 'apple' ? 'A ligar à Apple...' : 'Continuar com Apple'}
                  </span>
                </span>
                {lastAuthMethod === 'apple' && <LastAccessBadge isDark={isDark} />}
              </button>

              <button
                type="button"
                onClick={() => {
                  setError('');
                  setOauthNotice('');
                  setShowEmailForm(true);
                }}
                disabled={loading || oauthLoading !== null}
                className={primaryMethodButtonClass}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <svg
                    className={`w-5 h-5 shrink-0 ${isDark ? 'text-violet-300' : 'text-violet-600'}`}
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={1.9}
                    aria-hidden="true"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="M21.75 6.75v10.5a2.25 2.25 0 01-2.25 2.25h-15a2.25 2.25 0 01-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25m19.5 0v.243a2.25 2.25 0 01-1.07 1.916l-7.5 4.615a2.25 2.25 0 01-2.36 0L3.32 8.91a2.25 2.25 0 01-1.07-1.916V6.75" />
                  </svg>
                  <span className="truncate">Continuar com E-mail</span>
                </span>
                {lastAuthMethod === 'credentials' && <LastAccessBadge isDark={isDark} />}
              </button>
            </div>
          ) : (
            /* ── EMAIL & PASSWORD FORM REVEALED ONLY ON DEMAND ── */
            <div className="otter-scale-enter space-y-3.5">
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setShowEmailForm(false);
                  }}
                  className={`inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer transition-colors ${
                    isDark ? 'text-violet-300 hover:text-white' : 'text-violet-700 hover:text-violet-900'
                  }`}
                >
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2} aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 19.5L3 12m0 0l7.5-7.5M3 12h18" />
                  </svg>
                  Voltar
                </button>
                {lastAuthMethod === 'credentials' && <LastAccessBadge isDark={isDark} />}
              </div>

              <form onSubmit={handleSubmit} className="space-y-3">
                <div className="relative">
                  <svg
                    className={`w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none ${
                      isDark ? 'text-slate-500' : 'text-slate-400'
                    }`}
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={1.8}
                    aria-hidden="true"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="M21.75 6.75v10.5a2.25 2.25 0 01-2.25 2.25h-15a2.25 2.25 0 01-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25m19.5 0v.243a2.25 2.25 0 01-1.07 1.916l-7.5 4.615a2.25 2.25 0 01-2.36 0L3.32 8.91a2.25 2.25 0 01-1.07-1.916V6.75" />
                  </svg>
                  <input
                    ref={emailInputRef}
                    id="email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className={inputClass}
                    placeholder="O seu e-mail"
                    aria-label="E-mail"
                    required
                    autoComplete="email"
                  />
                </div>

                <div className="relative">
                  <svg
                    className={`w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none ${
                      isDark ? 'text-slate-500' : 'text-slate-400'
                    }`}
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={1.8}
                    aria-hidden="true"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" />
                  </svg>
                  <input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className={`${inputClass} pr-11`}
                    placeholder="Senha"
                    aria-label="Senha"
                    required
                    autoComplete="current-password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className={`absolute right-3.5 top-1/2 -translate-y-1/2 cursor-pointer ${
                      isDark ? 'text-slate-400 hover:text-slate-200' : 'text-slate-400 hover:text-slate-600'
                    } transition-colors`}
                    aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                  >
                    {showPassword ? (
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
                      </svg>
                    ) : (
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                        <path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                      </svg>
                    )}
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="laser-button w-full py-3.5 px-4 text-sm font-bold text-white rounded-2xl disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
                >
                  {loading ? 'A entrar...' : 'Entrar'}
                </button>
              </form>

              <p className={`text-center text-xs pt-1 ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                Não tem conta?{' '}
                <Link href="/auth/signup" className="text-violet-600 dark:text-violet-400 hover:underline font-semibold">
                  Criar conta
                </Link>
              </p>
            </div>
          )}

          {/* Always keep Privacy Policy & Terms anchored cleanly at the bottom (no dividers) */}
          <div
            className={`mt-7 text-center text-xs flex flex-wrap items-center justify-center gap-4 ${
              isDark ? 'text-slate-400' : 'text-slate-500'
            }`}
          >
            <Link href="/privacidade" className="hover:underline">
              Política de Privacidade
            </Link>
            <Link href="/termos" className="hover:underline">
              Termos de Uso
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
