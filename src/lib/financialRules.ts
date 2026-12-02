export const PLATFORM_FEE_RATE = 0.15; // 15% por venda aprovada
export const PLATFORM_FEE_PERCENT = 15;
export const WITHDRAWAL_FEE_RATE = 0; // 0% de comissão no saque
export const WITHDRAWAL_HOLD_DAYS = 7; // 7 dias de retenção após a venda
export const WITHDRAWAL_HOLD_MS = WITHDRAWAL_HOLD_DAYS * 24 * 60 * 60 * 1000;

export interface ApprovedOrderForBalance {
  id: string;
  amount: number;
  createdAt: string | Date;
}

export interface WithdrawalForBalance {
  amount: number;
  status: 'COMPLETED' | 'PENDING' | 'REJECTED' | string;
}

export interface ComputedBalanceSummary {
  grossRevenue: number;
  platformFeeRate: number;
  totalPlatformFee: number;
  netRevenue: number;
  releasedNetRevenue: number;
  availableBalance: number;
  pendingEscrow: number;
  totalWithdrawn: number;
  pendingWithdrawalsAmount: number;
  withdrawalFeeRate: number;
  holdDays: number;
  nextReleaseAt: string | null;
}

export interface SaleReleaseInfo {
  feeAmount: number;
  netAmount: number;
  releaseAt: string;
  isReleased: boolean;
  daysRemaining: number;
}

export function getSaleReleaseInfo(
  amount: number,
  createdAt: string | Date,
  nowMs: number = Date.now()
): SaleReleaseInfo {
  const gross = Number(amount) || 0;
  const feeAmount = Math.round(gross * PLATFORM_FEE_RATE * 100) / 100;
  const netAmount = Math.max(0, Math.round((gross - feeAmount) * 100) / 100);

  const createdMs = createdAt instanceof Date ? createdAt.getTime() : new Date(createdAt).getTime();
  const safeCreatedMs = Number.isFinite(createdMs) ? createdMs : nowMs;
  const releaseMs = safeCreatedMs + WITHDRAWAL_HOLD_MS;
  const ageMs = nowMs - safeCreatedMs;
  const isReleased = ageMs >= WITHDRAWAL_HOLD_MS;
  const remainingMs = Math.max(0, releaseMs - nowMs);
  const daysRemaining = isReleased ? 0 : Math.max(1, Math.ceil(remainingMs / (24 * 60 * 60 * 1000)));

  return {
    feeAmount,
    netAmount,
    releaseAt: new Date(releaseMs).toISOString(),
    isReleased,
    daysRemaining,
  };
}

export function calculateBalanceSummary(
  approvedOrders: ApprovedOrderForBalance[],
  withdrawals: WithdrawalForBalance[],
  nowMs: number = Date.now()
): ComputedBalanceSummary {
  let grossRevenue = 0;
  let totalPlatformFee = 0;
  let netRevenue = 0;
  let releasedNetRevenue = 0;
  let pendingEscrow = 0;
  let earliestReleaseMs: number | null = null;

  for (const order of approvedOrders) {
    const gross = Number(order.amount) || 0;
    const info = getSaleReleaseInfo(gross, order.createdAt, nowMs);

    grossRevenue += gross;
    totalPlatformFee += info.feeAmount;
    netRevenue += info.netAmount;

    if (info.isReleased) {
      releasedNetRevenue += info.netAmount;
    } else {
      pendingEscrow += info.netAmount;
      const releaseMs = new Date(info.releaseAt).getTime();
      if (earliestReleaseMs === null || releaseMs < earliestReleaseMs) {
        earliestReleaseMs = releaseMs;
      }
    }
  }

  grossRevenue = Math.round(grossRevenue * 100) / 100;
  totalPlatformFee = Math.round(totalPlatformFee * 100) / 100;
  netRevenue = Math.round(netRevenue * 100) / 100;
  releasedNetRevenue = Math.round(releasedNetRevenue * 100) / 100;
  pendingEscrow = Math.round(pendingEscrow * 100) / 100;

  const totalWithdrawn =
    Math.round(
      withdrawals
        .filter((w) => w.status === 'COMPLETED')
        .reduce((sum, w) => sum + (Number(w.amount) || 0), 0) * 100
    ) / 100;

  const pendingWithdrawalsAmount =
    Math.round(
      withdrawals
        .filter((w) => w.status === 'PENDING')
        .reduce((sum, w) => sum + (Number(w.amount) || 0), 0) * 100
    ) / 100;

  const availableBalance = Math.max(
    0,
    Math.round((releasedNetRevenue - totalWithdrawn - pendingWithdrawalsAmount) * 100) / 100
  );

  return {
    grossRevenue,
    platformFeeRate: PLATFORM_FEE_PERCENT,
    totalPlatformFee,
    netRevenue,
    releasedNetRevenue,
    availableBalance,
    pendingEscrow,
    totalWithdrawn,
    pendingWithdrawalsAmount,
    withdrawalFeeRate: WITHDRAWAL_FEE_RATE,
    holdDays: WITHDRAWAL_HOLD_DAYS,
    nextReleaseAt: earliestReleaseMs ? new Date(earliestReleaseMs).toISOString() : null,
  };
}
