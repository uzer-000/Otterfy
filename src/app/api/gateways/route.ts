import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAllGatewaysAsync, saveGatewayConfig } from '@/services/payment/gatewayManager';
import { requireAdminResponse } from '@/lib/security';

const gatewaySchema = z.object({
  id: z.string().trim().min(1, 'ID do gateway é obrigatório.').max(64),
  status: z.enum(['Ativo', 'Inativo']).optional(),
  environment: z.enum(['Produção', 'Sandbox']).optional(),
  credentials: z.record(z.string(), z.string()).optional(),
});

export async function GET() {
  const unauthorized = await requireAdminResponse();
  if (unauthorized) return unauthorized;

  try {
    const list = await getAllGatewaysAsync();
    return NextResponse.json({ gateways: list });
  } catch (err: unknown) {
    console.error('Error fetching gateways:', err);
    return NextResponse.json({ error: 'Erro ao carregar gateways.' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const unauthorized = await requireAdminResponse();
  if (unauthorized) return unauthorized;

  try {
    const body = await req.json();
    const parsed = gatewaySchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Dados de gateway inválidos.' },
        { status: 400 }
      );
    }

    const { id, status, environment, credentials } = parsed.data;
    const updated = saveGatewayConfig(id, {
      status,
      environment,
      credentials,
    });

    return NextResponse.json({
      success: true,
      message: `Configuração do gateway ${id} salva com sucesso.`,
      gateways: updated,
    });
  } catch (err: unknown) {
    console.error('Error updating gateway:', err);
    return NextResponse.json({ error: 'Erro ao salvar gateway.' }, { status: 500 });
  }
}
