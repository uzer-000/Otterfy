'use client';

import React, { useState } from 'react';
import Link from 'next/link';

interface HelpLocationCard {
  id: string;
  title: string;
  menuPath: string;
  description: string;
  href: string;
  cta: string;
}

interface FaqGuide {
  id: string;
  question: string;
  answer: string;
  whereLabel: string;
  href: string;
  cta: string;
}

const PLATFORM_LOCATIONS: HelpLocationCard[] = [
  {
    id: 'balance',
    title: 'Saldo, Retenção & Saques',
    menuPath: 'Menu → Saldo & Carteira',
    description: 'Consulte o saldo disponível, o saldo a liberar (7 dias), notificações de saque e limpe/retire fundos.',
    href: '/dashboard/balance',
    cta: 'Abrir Saldo & Carteira',
  },
  {
    id: 'payments',
    title: 'Vendas & Pagamentos',
    menuPath: 'Menu → Pagamentos',
    description: 'Acompanhe pedidos aprovados, pendentes, expirados e detalhes de cada transação M-Pesa e e-Mola.',
    href: '/dashboard/payments',
    cta: 'Abrir Pagamentos',
  },
  {
    id: 'products',
    title: 'Produtos & Links de Checkout',
    menuPath: 'Menu → Produtos → Visão geral',
    description: 'Crie produtos digitais, personalize order bumps, pixel e copie o link direto do checkout.',
    href: '/dashboard/products',
    cta: 'Abrir Produtos',
  },
  {
    id: 'ussd',
    title: 'Push USSD (Recuperação)',
    menuPath: 'Menu → Ferramentas → Push USSD (PIN)',
    description: 'Reenvie solicitações de PIN M-Pesa / e-Mola para carrinhos pendentes ou configure o envio automático.',
    href: '/dashboard/ussd-push',
    cta: 'Abrir Push USSD',
  },
  {
    id: 'integrations',
    title: 'Webhooks, Pixel & APIs',
    menuPath: 'Menu → Ferramentas → Webhook',
    description: 'Configure Meta Pixel/CAPI, Utmify, webhooks de eventos e acompanhe logs de disparo.',
    href: '/dashboard/integrations',
    cta: 'Abrir Integrações',
  },
  {
    id: 'settings',
    title: 'Conta & Preferências',
    menuPath: 'Geral → Configurações → Minha conta',
    description: 'Atualize os dados da sua conta, foto de perfil e notificações do navegador/telemóvel.',
    href: '/dashboard/settings',
    cta: 'Abrir Minha Conta',
  },
];

const FAQ_GUIDES: FaqGuide[] = [
  {
    id: 'faq-payout',
    question: 'Como recebo os pagamentos dos meus clientes?',
    answer:
      'Os pagamentos via M-Pesa e e-Mola são processados instantaneamente no checkout. Assim que confirmados, o valor líquido (após a taxa de 15%) entra na sua carteira Otterfy.',
    whereLabel: 'Menu → Pagamentos',
    href: '/dashboard/payments',
    cta: 'Ver Pagamentos',
  },
  {
    id: 'faq-withdraw',
    question: 'Como funciona o saque e a limpeza do Saldo Disponível?',
    answer:
      'Após 7 dias da venda aprovada, o valor passa para Saldo Disponível e a Otterfy envia uma notificação push informando que o saque está a caminho. Com o push enviado, basta clicar em "Retirar & Limpar Saldo" ou "Solicitar Saque" para transferir para M-Pesa, e-Mola ou Banco (0% taxa de saque).',
    whereLabel: 'Menu → Saldo & Carteira',
    href: '/dashboard/balance',
    cta: 'Ir para Saldo & Carteira',
  },
  {
    id: 'faq-product',
    question: 'Onde crio um novo produto e pego o link de checkout?',
    answer:
      'Aceda a Produtos → Visão geral, clique em "+ Novo Produto", defina nome, preço em MZN e entrega (link ou arquivo). O link de checkout é gerado automaticamente para copiar e divulgar.',
    whereLabel: 'Menu → Produtos → Visão geral',
    href: '/dashboard/products',
    cta: 'Ir para Produtos',
  },
  {
    id: 'faq-webhook',
    question: 'Onde configuro Webhooks, Meta Pixel e integrações?',
    answer:
      'Em Ferramentas → Webhook ou Ferramentas → MCP você configura URLs de webhook, tokens do Meta Pixel/CAPI, Utmify e acompanha os logs em tempo real.',
    whereLabel: 'Menu → Ferramentas → Webhook',
    href: '/dashboard/integrations',
    cta: 'Ir para Webhook & Integrações',
  },
];

export default function HelpPage() {
  const [openFaqId, setOpenFaqId] = useState<string | null>(FAQ_GUIDES[0].id);

  const toggleFaq = (id: string) => {
    setOpenFaqId((prev) => (prev === id ? null : id));
  };

  return (
    <div className="w-full max-w-5xl mx-auto space-y-6 pb-12 animate-in fade-in duration-300">
      {/* Header centralizado e organizado */}
      <div className="otter-widget-card rounded-2xl border p-6 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-violet-600/10 text-violet-700 dark:text-violet-300 border border-violet-500/25">
            Suporte &amp; Guia Rápido
          </span>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-[var(--text-primary)]">
            Central de Ajuda Otterfy
          </h1>
          <p className="text-xs sm:text-sm text-[var(--text-secondary)] max-w-2xl">
            Clique em qualquer dúvida ou módulo abaixo para abrir a explicação e ir diretamente para a página certa.
          </p>
        </div>

        <Link
          href="/dashboard"
          className="otter-pressable inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold border border-[var(--border-color)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-violet-500/40 hover:text-violet-600 dark:hover:text-violet-300 transition-all shrink-0 self-start sm:self-center"
        >
          <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <path d="m15 18-6-6 6-6" />
          </svg>
          Voltar ao Painel
        </Link>
      </div>

      {/* Secção 1: Onde está cada parte da plataforma */}
      <section className="space-y-3" aria-labelledby="help-map-heading">
        <div className="flex items-center justify-between px-1">
          <h2 id="help-map-heading" className="text-base sm:text-lg font-bold text-[var(--text-primary)]">
            Onde encontrar cada função
          </h2>
          <span className="text-xs text-[var(--text-muted)]">Acesso direto em 1 clique</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {PLATFORM_LOCATIONS.map((item) => (
            <Link
              key={item.id}
              href={item.href}
              className="otter-widget-card otter-pressable group rounded-2xl border p-5 flex flex-col justify-between gap-4 hover:border-violet-500/50"
            >
              <div className="space-y-2">
                <span className="inline-block px-2.5 py-0.5 rounded-md text-[10.5px] font-bold bg-violet-600/10 text-violet-700 dark:text-violet-300 border border-violet-500/20">
                  {item.menuPath}
                </span>
                <h3 className="text-sm sm:text-base font-bold text-[var(--text-primary)] group-hover:text-violet-600 dark:group-hover:text-violet-300 transition-colors">
                  {item.title}
                </h3>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  {item.description}
                </p>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-[var(--border-color)] text-xs font-bold text-violet-700 dark:text-violet-300">
                <span>{item.cta}</span>
                <span className="transition-transform group-hover:translate-x-1" aria-hidden="true">→</span>
              </div>
            </Link>
          ))}
        </div>
      </section>

      {/* Secção 2: Dúvidas Frequentes com abertura suave e atalho direto */}
      <section className="otter-widget-card rounded-2xl border p-5 sm:p-6 space-y-3" aria-labelledby="help-faq-heading">
        <div className="pb-2 border-b border-[var(--border-color)] flex items-center justify-between gap-2">
          <h2 id="help-faq-heading" className="text-base sm:text-lg font-bold text-[var(--text-primary)]">
            Dúvidas Frequentes
          </h2>
          <span className="text-[11px] font-medium text-[var(--text-muted)]">
            Clique para abrir
          </span>
        </div>

        <div className="divide-y divide-[var(--border-color)]">
          {FAQ_GUIDES.map((faq) => {
            const isOpen = openFaqId === faq.id;
            return (
              <div key={faq.id} className="py-2 first:pt-1 last:pb-1">
                <button
                  type="button"
                  onClick={() => toggleFaq(faq.id)}
                  aria-expanded={isOpen}
                  className="w-full py-2.5 flex items-center justify-between gap-3 text-left cursor-pointer group"
                >
                  <span className="text-sm font-bold text-[var(--text-primary)] group-hover:text-violet-700 dark:group-hover:text-violet-300 transition-colors">
                    {faq.question}
                  </span>
                  <svg
                    className={`w-4 h-4 shrink-0 text-violet-600 dark:text-violet-400 transition-transform duration-200 ${
                      isOpen ? 'rotate-180' : ''
                    }`}
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2.2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </button>

                <div className="otter-collapse" data-open={isOpen ? 'true' : 'false'}>
                  <div>
                    <div className="pb-3 pt-1 space-y-3">
                      <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed">
                        {faq.answer}
                      </p>
                      <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-violet-500/8 border border-violet-500/20">
                        <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
                          Onde fica: <strong className="text-violet-700 dark:text-violet-300">{faq.whereLabel}</strong>
                        </span>
                        <Link
                          href={faq.href}
                          className="otter-keep-colors inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold transition-colors"
                        >
                          <span className="text-white">{faq.cta}</span>
                          <span className="text-white" aria-hidden="true">→</span>
                        </Link>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Secção 3: Canais de Suporte Direto */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="otter-widget-card rounded-2xl border p-5 sm:p-6 flex flex-col justify-between gap-3">
          <div className="space-y-1.5">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-400">
              <span className="w-2 h-2 rounded-full bg-emerald-500" aria-hidden="true" />
              Suporte via WhatsApp Oficial
            </span>
            <p className="text-xs sm:text-sm text-[var(--text-secondary)]">
              Fale diretamente com a equipa técnica da Otterfy em Moçambique para atendimento prioritário.
            </p>
          </div>
          <a
            href="https://wa.me/258840000000"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-400 hover:underline w-fit"
          >
            Abrir conversa no WhatsApp →
          </a>
        </div>

        <div className="otter-widget-card rounded-2xl border p-5 sm:p-6 flex flex-col justify-between gap-3">
          <div className="space-y-1.5">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-violet-700 dark:text-violet-300">
              <span className="w-2 h-2 rounded-full bg-violet-600" aria-hidden="true" />
              E-mail de Suporte
            </span>
            <p className="text-xs sm:text-sm text-[var(--text-secondary)]">
              Envie a sua dúvida por e-mail e a nossa equipa responderá em até 24 horas úteis.
            </p>
          </div>
          <a
            href="mailto:suporte@otterfy.co.mz"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-violet-700 dark:text-violet-300 hover:underline w-fit"
          >
            suporte@otterfy.co.mz →
          </a>
        </div>
      </section>
    </div>
  );
}
