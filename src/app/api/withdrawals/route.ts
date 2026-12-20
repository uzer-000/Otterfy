import { NextResponse } from 'next/server';
import dbStore from '@/lib/store';
import { calculateBalanceSummary, getSaleReleaseInfo } from '@/lib/financialRules';
import {
  clientIp,
  enforceRateLimit,
  rateLimitResponse,
  requireAdminResponse,
} from '@/lib/security';
import {
  checkAndDispatchWithdrawalAvailablePush,
  getPayoutAccountsAsync,
  getReleasedOrderIds,
  getWithdrawalPushStateAsync,
  getWithdrawalsAsync,
  savePayoutAccountsAsync,
  saveWithdrawalsAsync,
  type PayoutAccount,
  type WithdrawalRecord,
} from '@/lib/withdrawalStore';

export type { WithdrawalRecord, PayoutAccount };

export async function GET() {
  try {
    const unauthorized = await requireAdminResponse();
    if (unauthorized) return unauthorized;

    const nowMs = Date.now();
    const allOrders = await dbStore.getOrders();
    const approvedOrders = allOrders.filter((o) => o.status === 'APPROVED');

    const [withdrawals, accounts] = await Promise.all([
      getWithdrawalsAsync(),
      getPayoutAccountsAsync(),
    ]);

    const summary = calculateBalanceSummary(approvedOrders, withdrawals, nowMs);

    // Automatically dispatch Web Push notification when available balance is released
    const pushStatus = await checkAndDispatchWithdrawalAvailablePush({
      approvedOrders,
      withdrawals,
      nowMs,
    });

    return NextResponse.json({
      success: true,
      balance: {
        grossRevenue: summary.grossRevenue,
        platformFeeRate: summary.platformFeeRate,
        totalPlatformFee: summary.totalPlatformFee,
        netRevenue: summary.netRevenue,
        releasedNetRevenue: summary.releasedNetRevenue,
        availableBalance: summary.availableBalance,
        pendingEscrow: summary.pendingEscrow,
        totalWithdrawn: summary.totalWithdrawn,
        withdrawalFeeRate: summary.withdrawalFeeRate, // 0% de comissão no saque
        holdDays: summary.holdDays, // Retenção de 7 dias após a venda
        nextReleaseAt: summary.nextReleaseAt,
        settlementMode: 'WALLET', // 'WALLET' | 'DIRECT'
        withdrawalPushSent: pushStatus.pushSent,
        withdrawalPushJustDispatched: pushStatus.justDispatched,
        withdrawalPushAt: pushStatus.lastPushAt,
        withdrawalPushAmount: pushStatus.lastPushAmount,
        withdrawalPushBatchId: pushStatus.lastPushBatchId,
        withdrawalPushTitle: pushStatus.title,
        withdrawalPushMessage: pushStatus.message,
      },
      withdrawals,
      accounts,
      approvedOrders: approvedOrders.slice(0, 100).map((o) => {
        const rel = getSaleReleaseInfo(o.amount, o.createdAt, nowMs);
        return {
          id: o.id,
          amount: o.amount,
          feeAmount: rel.feeAmount,
          netAmount: rel.netAmount,
          releaseAt: rel.releaseAt,
          isReleased: rel.isReleased,
          daysRemaining: rel.daysRemaining,
          createdAt: o.createdAt,
          productName: o.product?.name || 'Produto Otterfy',
          method: o.transaction?.method || 'MPESA',
        };
      }),
    });
  } catch (err: unknown) {
    console.error('Error fetching balance & withdrawals:', err);
    return NextResponse.json({ error: 'Erro ao carregar dados de saldo.' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const unauthorized = await requireAdminResponse();
    if (unauthorized) return unauthorized;

    const rl = await enforceRateLimit(`withdrawals:${clientIp(req)}`, {
      limit: 15,
      windowMs: 10 * 60 * 1000,
    });
    if (!rl.success) return rateLimitResponse(rl.reset);

    const body = await req.json();
    const { action } = body;

    if (action === 'save_account') {
      const { type, holderName, identifier, bankName, isDefault } = body;
      if (!holderName || !identifier || !type) {
        return NextResponse.json({ error: 'Dados da conta incompletos.' }, { status: 400 });
      }

      const accounts = await getPayoutAccountsAsync();
      const newAccount: PayoutAccount = {
        id: `acc-${Date.now()}`,
        type,
        holderName,
        identifier,
        bankName,
        isDefault: Boolean(isDefault) || accounts.length === 0,
      };

      let updated = accounts;
      if (newAccount.isDefault) {
        updated = updated.map((a) => ({ ...a, isDefault: false }));
      }
      updated.unshift(newAccount);
      await savePayoutAccountsAsync(updated);

      return NextResponse.json({ success: true, message: 'Conta salva com sucesso!', accounts: updated });
    }

    if (action === 'send_release_push') {
      const allOrders = await dbStore.getOrders();
      const approvedOrders = allOrders.filter((o) => o.status === 'APPROVED');
      const withdrawals = await getWithdrawalsAsync();
      const pushStatus = await checkAndDispatchWithdrawalAvailablePush({
        force: true,
        approvedOrders,
        withdrawals,
      });

      if (!pushStatus.hasAvailableBalance) {
        return NextResponse.json(
          { error: 'Não há saldo disponível liberado para enviar notificação de saque.' },
          { status: 400 }
        );
      }

      return NextResponse.json({
        success: true,
        message: 'Notificação push de saque a caminho enviada! Retirada de saldo liberada.',
        pushStatus,
      });
    }

    // Load current approved orders, withdrawals, and release push state
    const nowMs = Date.now();
    const allOrders = await dbStore.getOrders();
    const approvedOrders = allOrders.filter((o) => o.status === 'APPROVED');
    const [withdrawals, accounts, pushState] = await Promise.all([
      getWithdrawalsAsync(),
      getPayoutAccountsAsync(),
      getWithdrawalPushStateAsync(),
    ]);

    const summary = calculateBalanceSummary(approvedOrders, withdrawals, nowMs);
    const currentAvailable = summary.availableBalance;

    if (currentAvailable <= 0) {
      return NextResponse.json(
        { error: 'Não há saldo disponível para retirar neste momento.' },
        { status: 400 }
      );
    }

    // Gate: withdrawal is allowed only after the release push notification has been sent
    const releasedIds = getReleasedOrderIds(approvedOrders, nowMs);
    const notifiedSet = new Set(pushState.notifiedReleasedOrderIds);
    const hasUnnotifiedReleased = releasedIds.some((id) => !notifiedSet.has(id));

    if (!pushState.lastPushAt || hasUnnotifiedReleased) {
      return NextResponse.json(
        {
          error:
            'Envie primeiro a notificação push informando que o saque está a caminho antes de retirar ou limpar o saldo disponível.',
          requiresReleasePush: true,
        },
        { status: 400 }
      );
    }

    const isClearAll = action === 'clear_available_balance';
    const defaultAccount = accounts.find((a) => a.isDefault) || accounts[0];

    const method = (body.method || defaultAccount?.type || 'MPESA') as 'MPESA' | 'EMOLA' | 'BANK';
    const recipientName = String(
      body.recipientName || defaultAccount?.holderName || 'Titular Otterfy'
    ).trim();
    const destination = String(
      body.destination || defaultAccount?.identifier || ''
    ).trim();
    const bankName = body.bankName || defaultAccount?.bankName;
    const withdrawAmount = isClearAll ? currentAvailable : Number(body.amount);

    if (!isClearAll && (!withdrawAmount || withdrawAmount < 50)) {
      return NextResponse.json(
        { error: 'Montante mínimo de saque é de 50 MZN.' },
        { status: 400 }
      );
    }

    if (!destination || !recipientName) {
      return NextResponse.json(
        { error: 'Por favor indique o destinatário e a conta/número de destino.' },
        { status: 400 }
      );
    }

    if (withdrawAmount > currentAvailable) {
      const holdNote =
        summary.pendingEscrow > 0
          ? ` (${summary.pendingEscrow.toLocaleString('pt-MZ')} MZN em retenção de 7 dias)`
          : '';
      return NextResponse.json(
        {
          error: `Saldo insuficiente. Disponível para saque: ${currentAvailable.toLocaleString(
            'pt-MZ'
          )} MZN${holdNote}`,
        },
        { status: 400 }
      );
    }

    const refCode = `SAQ-${method.slice(0, 3)}-${Math.floor(10000 + Math.random() * 90000)}`;

    const newWithdrawal: WithdrawalRecord = {
      id: `w-${Date.now()}`,
      recipientName,
      method,
      destination,
      bankName: method === 'BANK' ? bankName : undefined,
      amount: withdrawAmount,
      fee: 0,
      netAmount: withdrawAmount,
      status: isClearAll || method === 'MPESA' || method === 'EMOLA' ? 'COMPLETED' : 'PENDING',
      submittedAt: new Date().toISOString(),
      processedAt:
        isClearAll || method === 'MPESA' || method === 'EMOLA'
          ? new Date().toISOString()
          : undefined,
      reference: refCode,
    };

    withdrawals.unshift(newWithdrawal);
    await saveWithdrawalsAsync(withdrawals);

    return NextResponse.json({
      success: true,
      message: isClearAll
        ? `Saldo disponível de ${withdrawAmount.toLocaleString('pt-MZ')} MZN retirado e limpo com sucesso!`
        : `Saque de ${withdrawAmount.toLocaleString('pt-MZ')} MZN registrado com sucesso via ${method}!`,
      withdrawal: newWithdrawal,
      clearedAmount: withdrawAmount,
    });
  } catch (err: unknown) {
    console.error('Error processing withdrawal:', err);
    return NextResponse.json({ error: 'Erro ao processar saque.' }, { status: 500 });
  }
}
