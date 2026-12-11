/**
 * Debts - perhitungan murni status hutang & piutang, Kas Hutang, batas aman lending, & helper WhatsApp
 */
import type {
  Bucket,
  DateStr,
  Debt,
  DebtCapacity,
  DebtFundingSplit,
  DebtProgress,
  DebtSource,
  DebtSummary,
  Id,
  Rupiah,
  SavingsBalances,
  Transaction,
} from './types'
import { calcBalance } from './balance'
import { calcBucketBudgets, calcBucketProgress } from './allocation'

/** Hitung saldo Kas Hutang lintas periode dari transaksi debtFund & debt_transfer. */
export function calcDebtFundBalance(txs: Transaction[]): Rupiah {
  let balance = 0
  for (const t of txs) {
    if (t.deleted) continue
    if (t.type === 'debt_in' && t.debtFund) balance += t.amount
    else if (t.type === 'debt_out' && t.debtFund) balance -= t.amount
    else if (t.type === 'debt_transfer') balance -= t.amount
  }
  return balance
}

export interface DebtCapacityInput {
  periodTxs: Transaction[]
  buckets: Bucket[]
  savings: SavingsBalances
  kasBalance: Rupiah
  protectedBucketIds?: Id[] | undefined
}

/**
 * Hitung batas aman maksimal dana yang boleh dipakai untuk meminjamkan / membayar hutang:
 * - Kas Hutang: saldo kas hutang penuh.
 * - Dana Utama: tidak boleh melebihi saldo riil DAN tidak boleh membuat bucket terlindungi
 *   melewati batas jatah (baik menyisakan dana jatah berjalan maupun saat allocatable menyusut).
 * - Tabungan: saldo Sisa + Allocation.
 */
export function calcDebtCapacity(input: DebtCapacityInput): DebtCapacity {
  const { periodTxs, buckets, savings, kasBalance, protectedBucketIds = [] } = input
  const bal = calcBalance(periodTxs)
  const mainBalance = Math.max(0, bal.balance)
  const currentAllocatable = Math.max(0, bal.allocatable)
  const protectedIdSet = new Set(protectedBucketIds)
  const protectedBuckets = buckets.filter(b => protectedIdSet.has(b.id) && b.allocPercent > 0)

  let maxFromMain = mainBalance

  if (protectedBuckets.length > 0 && mainBalance > 0) {
    const currentBudgets = calcBucketBudgets(buckets, currentAllocatable)
    const currentProgress = calcBucketProgress(buckets, currentBudgets, periodTxs)
    const spentById = new Map(currentProgress.map(p => [p.bucket.id, p.spentAmount]))

    // 1) Cadangkan sisa jatah bucket terlindungi agar kebutuhan bulan ini tetap aman
    const reservedForProtected = protectedBuckets.reduce((sum, b) => {
      const budget = currentBudgets[b.id] ?? 0
      const spent = spentById.get(b.id) ?? 0
      return sum + Math.max(0, budget - spent)
    }, 0)
    const cashReserveCap = Math.max(0, mainBalance - reservedForProtected)

    // 2) Pastikan penyusutan dana bersih (allocatable - X) tidak membuat bucket terlindungi lewat batas
    const isSafeShrink = (outflow: number): boolean => {
      const nextAlloc = Math.max(0, currentAllocatable - outflow)
      const nextBudgets = calcBucketBudgets(buckets, nextAlloc)
      return protectedBuckets.every(b => (nextBudgets[b.id] ?? 0) >= (spentById.get(b.id) ?? 0))
    }

    let budgetShrinkCap = 0
    if (isSafeShrink(0)) {
      if (isSafeShrink(mainBalance)) {
        budgetShrinkCap = mainBalance
      } else {
        let lo = 0
        let hi = Math.min(mainBalance, currentAllocatable)
        while (lo < hi) {
          const mid = Math.ceil((lo + hi) / 2)
          if (isSafeShrink(mid)) lo = mid
          else hi = mid - 1
        }
        budgetShrinkCap = lo
      }
    }

    maxFromMain = Math.max(0, Math.min(mainBalance, cashReserveCap, budgetShrinkCap))
  } else if (protectedBuckets.length > 0) {
    maxFromMain = 0
  }

  const debtFundBalance = Math.max(0, kasBalance)
  const maxFromSisa = Math.max(0, savings.sisaBalance)
  const maxFromAllocation = Math.max(0, savings.allocationBalance)

  return {
    debtFundBalance,
    maxFromMain,
    maxFromSisa,
    maxFromAllocation,
    totalSafeMax: debtFundBalance + maxFromMain + maxFromSisa + maxFromAllocation,
    mainBalance,
    protectedBucketIds: protectedBuckets.map(b => b.id),
    protectedBucketNames: protectedBuckets.map(b => b.name),
  }
}

export function calcDebtProgress(debt: Debt, today: DateStr): DebtProgress {
  const paidAmount = debt.payments.reduce((sum, payment) => sum + Math.max(0, payment.amount), 0)
  const remainingAmount = Math.max(0, debt.amount - paidAmount)
  const progressPct = debt.amount > 0 ? Math.min(100, (paidAmount / debt.amount) * 100) : 100
  const status = remainingAmount === 0 ? 'settled' : 'active'
  const isOverdue = status === 'active' && Boolean(debt.dueDate && debt.dueDate < today)

  return { debt, paidAmount, remainingAmount, progressPct, status, isOverdue }
}

export const EMPTY_DEBT_CAPACITY: DebtCapacity = {
  debtFundBalance: 0,
  maxFromMain: 0,
  maxFromSisa: 0,
  maxFromAllocation: 0,
  totalSafeMax: 0,
  mainBalance: 0,
  protectedBucketIds: [],
  protectedBucketNames: [],
}

export function calcDebtSummary(
  debts: Debt[],
  today: DateStr,
  options?: { kasBalance?: Rupiah; capacity?: DebtCapacity },
): DebtSummary {
  const activeDebts = debts.filter(item => !item.deleted)
  const items = activeDebts
    .map(debt => calcDebtProgress(debt, today))
    .sort((a, b) => {
      if (a.status !== b.status) return a.status === 'active' ? -1 : 1
      if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1
      return b.debt.date.localeCompare(a.debt.date) || b.debt.createdAt - a.debt.createdAt
    })

  let totalPayable = 0
  let totalReceivable = 0
  let activePayableCount = 0
  let activeReceivableCount = 0
  let overdueCount = 0

  for (const item of items) {
    if (item.status !== 'active') continue
    if (item.isOverdue) overdueCount += 1
    if (item.debt.direction === 'payable') {
      totalPayable += item.remainingAmount
      activePayableCount += 1
    } else {
      totalReceivable += item.remainingAmount
      activeReceivableCount += 1
    }
  }

  const kasBalance = options?.kasBalance ?? 0
  const capacity = options?.capacity ?? { ...EMPTY_DEBT_CAPACITY, debtFundBalance: Math.max(0, kasBalance), totalSafeMax: Math.max(0, kasBalance) }

  return {
    totalPayable,
    totalReceivable,
    activePayableCount,
    activeReceivableCount,
    overdueCount,
    kasBalance,
    capacity,
    items,
  }
}

export function debtSourceName(source?: DebtSource): string {
  if (source === 'debt_fund') return 'Kas Hutang'
  if (source === 'sisa') return 'Tabungan Sisa'
  if (source === 'allocation') return 'Tabungan Rencana'
  return 'Dana Utama'
}

export function formatDebtSplits(
  affectBalance: boolean,
  source?: DebtSource,
  splits?: DebtFundingSplit[],
): string {
  if (!affectBalance) return 'Catatan saja'
  if (splits && splits.length > 1) {
    return splits.map(leg => debtSourceName(leg.source)).join(' + ')
  }
  if (splits && splits.length === 1) {
    return debtSourceName(splits[0]!.source)
  }
  return debtSourceName(source)
}

/** Normalisasi nomor WhatsApp ke format digit internasional (62...) untuk tautan wa.me. */
export function normalizeWhatsapp(raw?: string): string {
  if (!raw) return ''
  const digits = raw.replace(/\D/g, '')
  if (!digits) return ''
  if (digits.startsWith('0')) return `62${digits.slice(1)}`
  return digits
}

export function buildWhatsappReminderUrl(debt: Debt, remainingAmount: number, formatMoney: (n: number) => string): string | null {
  const normalized = normalizeWhatsapp(debt.whatsapp)
  if (normalized.length < 8) return null
  const amountText = formatMoney(remainingAmount)
  const message = debt.direction === 'receivable'
    ? `Halo ${debt.personName}, sekadar mengingatkan catatan piutang sebesar ${amountText}${debt.note ? ` (${debt.note})` : ''}. Terima kasih ya.`
    : `Halo ${debt.personName}, aku mau konfirmasi rencana pelunasan hutang sebesar ${amountText}${debt.note ? ` (${debt.note})` : ''}. Terima kasih.`
  return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`
}
