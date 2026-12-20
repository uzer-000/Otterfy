'use client';

import { useState, useEffect } from 'react';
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

function RecentLoginBadge() {
  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 shrink-0">
      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
      Mais recente
    </span>
  );
}

export default function LoginClient({ configuredOAuth, initialError }: LoginClientProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [oauthLoading, setOauthLoading] = useState<'google' | 'apple' | null>(null);
  const [error, setError] = useState('');
  const [oauthNotice, setOauthNotice] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [lastAuthMethod, setLastAuthMethod] = useState<AuthMethod>('google');
  const [errorShakeKey, setErrorShakeKey] = useState(0);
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

  const triggerError = (message: string) => {
    setError(message);
    setErrorShakeKey((k) => k + 1);
  };

  useEffect(() => {
    if (initialError === 'AccessDenied') {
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
        `O atalho de conta ${provider === 'google' ? 'Google' : 'Apple'} está pronto. Para ativar o login OAuth real neste ambiente, configure ${envHint} nas variáveis de ambiente.`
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

  const inputClass = `w-full rounded-xl pl-10 pr-4 py-3 text-sm border outline-none transition-all duration-200 ${
    isDark
      ? 'bg-[#0D0B14] border-[#231F31] text-white placeholder-slate-500 focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20'
      : 'bg-[#FAF8FF] border-violet-200/90 text-[#1E1035] placeholder-slate-400 focus:border-violet-600 focus:ring-2 focus:ring-violet-500/15 focus:bg-white'
  }`;

  const oauthButtonClass = `otter-pressable w-full flex items-center justify-between gap-3 rounded-xl px-4 py-3 text-sm font-semibold border transition-all duration-200 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
    isDark
      ? 'bg-[#171422] hover:bg-[#1E1A2B] border-[#262235] hover:border-violet-500/40 text-slate-100'
      : 'bg-white hover:bg-[#FAF7FF] border-violet-200/80 hover:border-violet-400 text-[#1E1035] shadow-xs'
  }`;

  return (
    <div
      className={`min-h-screen flex ${
        isDark ? 'bg-[#07060B] text-white' : 'bg-white text-[#1E1035]'
      }`}
    >
      {/* ── LEFT EDITORIAL FINTECH SHOWCASE (Branco & Roxo no modo claro) ── */}
      <div
        className={`otter-keep-colors hidden lg:flex lg:w-[48%] xl:w-[46%] flex-col justify-between p-10 xl:p-14 relative overflow-hidden text-white border-r ${
          isDark
            ? 'bg-[#0B0814] border-white/10'
            : 'bg-gradient-to-br from-[#6D28D9] via-[#7C3AED] to-[#4C1D95] border-violet-500/20'
        }`}
      >
        {/* Subtle architectural dot grid + aurora */}
        <div
          className="absolute inset-0 pointer-events-none opacity-45"
          style={{
            backgroundImage: 'radial-gradient(rgba(167, 139, 250, 0.22) 1px, transparent 1px)',
            backgroundSize: '24px 24px',
          }}
          aria-hidden="true"
        />
        <div
          className="absolute -top-32 -left-24 w-[440px] h-[440px] rounded-full bg-violet-600/30 blur-[130px] pointer-events-none"
          aria-hidden="true"
        />
        <div
          className="absolute -bottom-32 -right-20 w-[400px] h-[400px] rounded-full bg-emerald-500/20 blur-[130px] pointer-events-none"
          aria-hidden="true"
        />

        {/* Brand header with official Otterfy white SVG logo */}
        <div className="relative z-10 flex items-center justify-between">
          <Link href="/" className="inline-flex items-center gap-3 group">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-violet-500 via-violet-600 to-indigo-700 p-2 shadow-lg shadow-violet-600/35 ring-1 ring-white/20 flex items-center justify-center transition-transform group-hover:scale-105">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/logo-white.svg"
                alt="Otterfy"
                className="w-full h-full object-contain"
              />
            </div>
            <div>
              <span className="text-xl font-black tracking-tight text-white block leading-none">
                Otter<span className="text-violet-300">fy</span>
              </span>
              <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-violet-300/80">
                Moçambique
              </span>
            </div>
          </Link>

          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold bg-white/[0.07] border border-white/15 text-slate-200">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" aria-hidden="true" />
            Rede Operacional
          </span>
        </div>

        {/* Center hero + Bento live preview card */}
        <div className="relative z-10 space-y-8 my-auto py-8">
          <div className="space-y-4">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold bg-violet-500/15 text-violet-200 border border-violet-400/30">
              Acesso Seguro ao Painel
            </div>
            <h1 className="text-4xl xl:text-[42px] font-black leading-[1.1] tracking-tight text-white">
              O centro de comando dos seus{' '}
              <span className="bg-gradient-to-r from-violet-300 via-fuchsia-200 to-emerald-300 bg-clip-text text-transparent">
                pagamentos.
              </span>
            </h1>
            <p className="text-sm xl:text-base leading-relaxed max-w-md text-slate-300">
              Receba pagamentos via M-Pesa e e-Mola com confirmação instantânea, links de checkout e relatórios em tempo real.
            </p>
          </div>

          {/* Glassmorphic Fintech Preview Card */}
          <div className="rounded-2xl bg-white/[0.05] border border-white/12 backdrop-blur-xl p-5 shadow-2xl space-y-4 max-w-md">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-violet-600/30 border border-violet-400/30 p-1.5 flex items-center justify-center">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/logo-white.svg" alt="" className="w-full h-full object-contain" aria-hidden="true" />
                </div>
                <div>
                  <p className="text-xs font-bold text-white">Pulso de Vendas</p>
                  <p className="text-[11px] text-slate-400">Checkout M-Pesa &bull; e-Mola</p>
                </div>
              </div>
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-400/30">
                TEMPO REAL
              </span>
            </div>

            <div className="flex items-end justify-between gap-4">
              <div>
                <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                  Volume processado hoje
                </p>
                <p className="text-2xl font-black text-white tracking-tight mt-0.5">
                  MT 14.850,00
                </p>
              </div>
              {/* Clean sparkline */}
              <svg className="w-28 h-10 shrink-0" viewBox="0 0 120 40" fill="none" aria-hidden="true">
                <defs>
                  <linearGradient id="otterSparkGrad" x1="0" y1="0" x2="120" y2="0" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#A78BFA" />
                    <stop offset="100%" stopColor="#34D399" />
                  </linearGradient>
                </defs>
                <path
                  d="M2 32 C 18 30, 22 20, 38 22 C 52 24, 58 12, 74 14 C 88 16, 98 6, 118 4"
                  stroke="url(#otterSparkGrad)"
                  strokeWidth="2.75"
                  strokeLinecap="round"
                />
                <circle cx="118" cy="4" r="3" fill="#34D399" />
              </svg>
            </div>

            <div className="pt-3 border-t border-white/10 flex items-center justify-between text-[11px] text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <svg className="w-3.5 h-3.5 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
                </svg>
                Sessão Protegida
              </span>
              <span className="text-violet-300 font-semibold">USSD Push &lt; 3s</span>
            </div>
          </div>
        </div>

        {/* Gateway logos footer */}
        <div className="relative z-10 flex items-center justify-between gap-4 pt-4 border-t border-white/10">
          <div className="space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Gateways integrados
            </p>
            <div className="flex items-center gap-3">
              <div className="flex items-center justify-center h-9 px-3.5 rounded-xl bg-white/10 border border-white/15">
                <Image
                  src="/gateways/mpesa.png"
                  alt="M-Pesa"
                  width={68}
                  height={24}
                  className="object-contain h-5 w-auto rounded"
                />
              </div>
              <div className="flex items-center justify-center h-9 px-3.5 rounded-xl bg-white/10 border border-white/15">
                <Image
                  src="/gateways/emola.png"
                  alt="e-Mola"
                  width={68}
                  height={24}
                  className="object-contain h-5 w-auto"
                />
              </div>
            </div>
          </div>
          <p className="text-xs text-slate-400 hidden xl:block">
            Otterfy &copy; {new Date().getFullYear()}
          </p>
        </div>
      </div>

      {/* ── RIGHT AUTHENTICATION PANEL ── */}
      <div className="flex-1 flex flex-col justify-between p-5 sm:p-10 relative overflow-hidden">
        {/* Soft ambient glow */}
        <div
          className={`absolute top-0 right-0 w-96 h-96 rounded-full blur-[120px] pointer-events-none ${
            isDark ? 'bg-violet-700/15' : 'bg-violet-300/30'
          }`}
          aria-hidden="true"
        />

        {/* Top bar (Mobile Otterfy logo + theme switcher) */}
        <div className="relative z-10 flex items-center justify-between">
          <Link href="/" className="lg:hidden inline-flex items-center gap-2.5">
            <Image
              src="/logo.png"
              alt="Otterfy"
              width={36}
              height={36}
              className="rounded-xl shadow-md object-contain"
              priority
            />
            <span className={`text-lg font-black tracking-tight ${isDark ? 'text-white' : 'text-slate-900'}`}>
              Otter<span className="text-violet-600 dark:text-violet-400">fy</span>
            </span>
          </Link>

          <div className="hidden lg:block" />

          <OtterTooltip label={isDark ? 'Mudar para Branco e Roxo' : 'Mudar para Escuro'} side="left">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={isDark ? 'Mudar para tema claro' : 'Mudar para tema escuro'}
              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                isDark
                  ? 'bg-[#12101A] border-[#231F31] text-slate-300 hover:text-white'
                  : 'bg-white border-violet-200 text-violet-800 hover:bg-violet-50 shadow-xs'
              }`}
            >
              {isDark ? (
                <>
                  <svg className="w-3.5 h-3.5 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v2.25m6.364.386l-1.591 1.591M21 12h-2.25m-.386 6.364l-1.591-1.591M12 18.75V21m-4.773-4.227l-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0z" />
                  </svg>
                  Branco &amp; Roxo
                </>
              ) : (
                <>
                  <svg className="w-3.5 h-3.5 text-violet-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M21.752 15.002A9.718 9.718 0 0118 15.75c-5.385 0-9.75-4.365-9.75-9.75 0-1.33.266-2.597.748-3.752A9.753 9.753 0 003 11.25C3 16.635 7.365 21 12.75 21a9.753 9.753 0 009.002-5.998z" />
                  </svg>
                  Escuro
                </>
              )}
            </button>
          </OtterTooltip>
        </div>

        {/* Center Auth Card */}
        <div
          {...rubberProps}
          style={rubberStyle}
          className="relative z-10 w-full max-w-[440px] mx-auto my-auto py-6"
        >
          <div
            className={`otter-scale-enter relative rounded-3xl overflow-hidden p-6 sm:p-8 ${
              isDark
                ? 'bg-[#110F18]/95 border border-[#231F31] shadow-2xl shadow-black/60'
                : 'bg-white border border-violet-200/80 shadow-xl shadow-violet-950/8'
            }`}
          >
            {/* Accent top bar */}
            <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-violet-600 via-fuchsia-500 to-emerald-400" />

            {/* Card Header with Real Otterfy Logo */}
            <div className="flex items-center gap-3.5 mb-6">
              <div
                className={`w-12 h-12 rounded-2xl p-1.5 flex items-center justify-center shrink-0 border ${
                  isDark
                    ? 'bg-[#1B1726] border-violet-500/30 shadow-lg shadow-violet-900/30'
                    : 'bg-violet-50 border-violet-200/80 shadow-sm'
                }`}
              >
                <Image
                  src="/logo.png"
                  alt="Logo Otterfy"
                  width={40}
                  height={40}
                  className="w-full h-full object-contain rounded-xl"
                  priority
                />
              </div>
              <div>
                <h2 className={`text-xl sm:text-2xl font-black tracking-tight ${isDark ? 'text-white' : 'text-slate-900'}`}>
                  Aceder à Otterfy
                </h2>
                <p className={`text-xs sm:text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                  Entre rapidamente com a sua conta
                </p>
              </div>
            </div>

            {/* Social Login Shortcuts (Google & Apple) */}
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => handleOAuthLogin('google')}
                disabled={loading || oauthLoading !== null}
                className={oauthButtonClass}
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
                {lastAuthMethod === 'google' && <RecentLoginBadge />}
              </button>

              <button
                type="button"
                onClick={() => handleOAuthLogin('apple')}
                disabled={loading || oauthLoading !== null}
                className={oauthButtonClass}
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
                {lastAuthMethod === 'apple' && <RecentLoginBadge />}
              </button>
            </div>

            {/* OAuth info notice if provider env vars are not yet configured */}
            {oauthNotice && (
              <div
                className={`mt-3 rounded-xl p-3 text-xs border leading-relaxed ${
                  isDark
                    ? 'bg-violet-500/10 border-violet-500/30 text-violet-200'
                    : 'bg-violet-50 border-violet-200 text-violet-800'
                }`}
              >
                {oauthNotice}
              </div>
            )}

            {/* Divider */}
            <div className="my-5 flex items-center gap-3">
              <div className={`h-px flex-1 ${isDark ? 'bg-[#231F31]' : 'bg-slate-200'}`} />
              <div className="flex items-center gap-2">
                <span className={`text-[11px] font-semibold uppercase tracking-wider ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                  ou com e-mail
                </span>
                {lastAuthMethod === 'credentials' && <RecentLoginBadge />}
              </div>
              <div className={`h-px flex-1 ${isDark ? 'bg-[#231F31]' : 'bg-slate-200'}`} />
            </div>

            {/* Error message with Shake on Error */}
            {error && (
              <div
                key={errorShakeKey}
                role="alert"
                className="otter-shake-error mb-4 flex items-start gap-2.5 bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-300 rounded-xl p-3.5 text-xs leading-relaxed"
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

            {/* Email & Password Form */}
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="email"
                  className={`block text-xs font-semibold mb-1.5 ${
                    isDark ? 'text-slate-300' : 'text-slate-700'
                  }`}
                >
                  E-mail
                </label>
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
                    id="email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className={inputClass}
                    placeholder="seu@email.com"
                    required
                    autoComplete="email"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="password"
                  className={`block text-xs font-semibold mb-1.5 ${
                    isDark ? 'text-slate-300' : 'text-slate-700'
                  }`}
                >
                  Senha
                </label>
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
                    placeholder="••••••••"
                    required
                    autoComplete="current-password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className={`absolute right-3 top-1/2 -translate-y-1/2 cursor-pointer ${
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
              </div>

              <button
                type="submit"
                disabled={loading || oauthLoading !== null}
                className="laser-button w-full py-3 px-4 text-sm font-bold text-white mt-1 disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
              >
                {loading ? (
                  <span className="flex items-center justify-center gap-2">
                    <svg aria-hidden="true" className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                    </svg>
                    A entrar na conta...
                  </span>
                ) : (
                  <span className="flex items-center justify-center gap-2">
                    Entrar na Conta
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2} aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M13.5 4.5L21 12m0 0l-7.5 7.5M21 12H3" />
                    </svg>
                  </span>
                )}
              </button>
            </form>

            {/* Sign up link */}
            <p className={`mt-5 text-center text-sm ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
              Não tem conta?{' '}
              <Link
                href="/auth/signup"
                className="text-violet-600 dark:text-violet-400 hover:underline font-bold"
              >
                Criar conta grátis
              </Link>
            </p>

            {/* Legal policy links */}
            <div
              className={`mt-5 pt-4 border-t text-center text-xs flex flex-wrap items-center justify-center gap-3 ${
                isDark ? 'border-[#231F31] text-slate-400' : 'border-slate-100 text-slate-500'
              }`}
            >
              <Link href="/privacidade" className="hover:underline">Privacidade</Link>
              <span aria-hidden="true">&bull;</span>
              <Link href="/termos" className="hover:underline">Termos</Link>
              <span aria-hidden="true">&bull;</span>
              <Link href="/cookies" className="hover:underline">Cookies</Link>
              <span aria-hidden="true">&bull;</span>
              <Link href="/reembolso" className="hover:underline">Reembolso</Link>
            </div>
          </div>
        </div>

        {/* Bottom mobile-friendly note */}
        <div className={`relative z-10 text-center text-xs ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
          Otterfy &bull; Checkout &amp; Pagamentos Digitais
        </div>
      </div>
    </div>
  );
}
