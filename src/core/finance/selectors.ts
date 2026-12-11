/**
 * Selectors - derived state gabungan semua finance modul
 * Input: data mentah dari IndexedDB -> Output: state siap pakai UI
 * ponytail: 1 entry point, re-export tipe turunan
 */
import type {
  Transaction, Bucket, MonthSweep, Goal, RecurringIncome, Debt, Id,
  BalanceState, BucketProgress, SavingsState, DebtSummary, PeriodBounds, Profile,
} from './types'
import { isInPeriod } from './period'
import { getConfiguredPeriod } from './period-config'
import { calcBalance } from './balance'
import { calcBucketBudgets, calcBucketProgress } from './allocation'
import { calcSavingsState } from './savings'
import { calcGoalProgress } from './goals'
import { calcDebtCapacity, calcDebtFundBalance, calcDebtSummary } from './debts'
import { isPeriodLocked } from './period-lock'
import { shouldOfferRecurring } from './recurring'

/** Tipe yang tampil di ledger utama (tabungan & kas hutang punya ledger sendiri) */
const MAIN_LEDGER_TYPES = new Set<Transaction['type']>([
  'income', 'expense', 'iuran', 'savings_deposit', 'debt_in', 'debt_out', 'debt_transfer',
])

export interface FinanceSnapshot {
  period: PeriodBounds
  balance: BalanceState
  buckets: BucketProgress[]
  savings: SavingsState
  debts: DebtSummary
  /** Allocation yang belum dialokasikan ke goal mana pun */
  unallocated: number
  /** Transaksi periode ini di ledger utama (urut terbaru dulu) */
  periodTxs: Transaction[]
  /** 5 transaksi terakhir di ledger utama */
  recentTxs: Transaction[]
  /** Periode berjalan sudah disweep? */
  locked: boolean
  /** Template gaji yang siap dicatat (D51) */
  recurringDue: RecurringIncome[]
}

export interface ComputeInput {
  transactions: Transaction[]
  buckets: Bucket[]
  sweeps: MonthSweep[]
  goals: Goal[]
  debts?: Debt[]
  recurringIncomes?: RecurringIncome[]
  today: string         // YYYY-MM-DD
  periodStartDay: number
  periodChanges?: Profile['periodChanges'] | undefined
  debtProtectedBucketIds?: Id[] | undefined
}

function byNewest(a: Transaction, b: Transaction): number {
  return b.date.localeCompare(a.date) || b.createdAt - a.createdAt
}

export function isMainLedgerTransaction(t: Transaction): boolean {
  if (t.deleted || !MAIN_LEDGER_TYPES.has(t.type)) return false
  if ((t.type === 'debt_in' || t.type === 'debt_out') && (t.savingsSource || t.debtFund)) return false
  if (t.type === 'debt_transfer' && t.savingsSource) return false
  return true
}

/** Keep only five candidates instead of sorting the entire history on every write. */
function newestFive(transactions: Transaction[]): Transaction[] {
  const newest: Transaction[] = []
  for (const transaction of transactions) {
    if (!isMainLedgerTransaction(transaction)) continue
    if (newest.length === 5 && byNewest(transaction, newest[4]!) >= 0) continue
    newest.push(transaction)
    newest.sort(byNewest)
    if (newest.length > 5) newest.pop()
  }
  return newest
}

/** Hitung seluruh derived state dari data mentah. Pure function. */
export function computeSnapshot(input: ComputeInput): FinanceSnapshot {
  const {
    transactions, buckets, sweeps, goals,
    debts = [], recurringIncomes = [], today, periodStartDay,
    debtProtectedBucketIds = [],
  } = input

  const period = getConfiguredPeriod(today, periodStartDay, input.periodChanges)

  const periodTxs = transactions
    .filter(t => isMainLedgerTransaction(t) && isInPeriod(t.date, period))
    .sort(byNewest)

  const balance = calcBalance(periodTxs)
  const budgets = calcBucketBudgets(buckets, balance.allocatable)
  const bucketProgress = calcBucketProgress(buckets, budgets, periodTxs)

  const balances = calcSavingsState(sweeps, transactions)
  const goalProjection = calcGoalProgress(goals, balances.allocationBalance)

  const kasBalance = calcDebtFundBalance(transactions)
  const capacity = calcDebtCapacity({
    periodTxs,
    buckets,
    savings: balances,
    kasBalance,
    protectedBucketIds: debtProtectedBucketIds,
  })
  const debtSummary = calcDebtSummary(debts, today, { kasBalance, capacity })

  const recentTxs = newestFive(transactions)

  const recurringDue = recurringIncomes.filter(rec =>
    shouldOfferRecurring(rec, period, today, periodTxs)
  )

  return {
    period,
    balance,
    buckets: bucketProgress,
    savings: { ...balances, goals: goalProjection.goals },
    debts: debtSummary,
    unallocated: goalProjection.unallocated,
    periodTxs,
    recentTxs,
    locked: isPeriodLocked(period.key, sweeps),
    recurringDue,
  }
}
