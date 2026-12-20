import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  getAllIntegrationsAsync,
  saveIntegrationConfig,
  getWebhookLogsAsync,
} from '@/services/tracking/webhookConfig';
import { requireAdminResponse } from '@/lib/security';

export const dynamic = 'force-dynamic';

const webhookConfigSchema = z.object({
  id: z.string().trim().min(1, 'ID da integração é obrigatório.').max(64),
  status: z.enum(['Ativo', 'Inativo']).optional(),
  fields: z.record(z.string(), z.string()).optional(),
  events: z.array(z.string()).optional(),
});

export async function GET(req: Request) {
  const unauthorized = await requireAdminResponse();
  if (unauthorized) return unauthorized;

  try {
    const [integrations, logs] = await Promise.all([
      getAllIntegrationsAsync(),
      getWebhookLogsAsync(30),
    ]);

    const host = req.headers.get('x-forwarded-host') || req.headers.get('host') || 'localhost:3000';
    const proto = req.headers.get('x-forwarded-proto') || (host.includes('localhost') ? 'http' : 'https');
    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || `${proto}://${host}`;

    return NextResponse.json({
      integrations,
      logs,
      incomingEndpoints: {
        zenofy: `${baseUrl}/api/webhooks/zenofy`,
        e2payment: `${baseUrl}/api/webhooks/e2payment`,
        escalepay: `${baseUrl}/api/webhooks/escalepay`,
      },
    });
  } catch (err: unknown) {
    console.error('Error in GET /api/webhooks/config:', err);
    return NextResponse.json({ error: 'Erro ao carregar configurações de webhook.' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const unauthorized = await requireAdminResponse();
  if (unauthorized) return unauthorized;

  try {
    const body = await req.json();
    const parsed = webhookConfigSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Dados de integração inválidos.' },
        { status: 400 }
      );
    }

    const { id, status, fields, events } = parsed.data;
    const updated = await saveIntegrationConfig(id, {
      status,
      fields,
      events,
    });

    return NextResponse.json({
      success: true,
      message: `Configuração de ${id} salva na base de dados.`,
      integrations: updated,
    });
  } catch (err: unknown) {
    console.error('Error in POST /api/webhooks/config:', err);
    return NextResponse.json({ error: 'Erro ao salvar configuração de webhook.' }, { status: 500 });
  }
}
