import { describe, expect, it } from 'vitest'
import { calcBalance } from '@/core/finance/balance'
import {
  buildWhatsappReminderUrl,
  calcDebtCapacity,
  calcDebtFundBalance,
  calcDebtProgress,
  calcDebtSummary,
  normalizeWhatsapp,
} from '@/core/finance/debts'
import { validateTransaction } from '@/core/finance/guards'
import { calcSavingsState } from '@/core/finance/savings'
import type { Debt, Transaction } from '@/core/finance/types'
import { DEFAULT_BUCKETS } from '@/core/db/repositories'

function makeDebt(partial: Partial<Debt>): Debt {
  return {
    id: 'debt-1',
    direction: 'payable',
    personName: 'Budi',
    amount: 500_000,
    date: '2026-10-10',
    affectBalance: true,
    source: 'main',
    payments: [],
    deleted: false,
    createdAt: 1,
    updatedAt: 1,
    ...partial,
  }
}

function makeTx(partial: Partial<Transaction>): Transaction {
  return {
    id: 'tx-1',
    type: 'income',
    amount: 1_000_000,
    date: '2026-10-01',
    categoryId: 'cat-gaji',
    refundedAmount: 0,
    deleted: false,
    createdAt: 1,
    updatedAt: 1,
    ...partial,
  }
}

describe('debts pure calculations', () => {
  it('computes partial payment progress, overdue state, and settled status', () => {
    const partial = makeDebt({
      dueDate: '2026-10-15',
      payments: [{ id: 'p1', amount: 200_000, date: '2026-10-12', affectBalance: true, source: 'main', createdAt: 2 }],
    })
    const overdue = calcDebtProgress(partial, '2026-10-20')
    expect(overdue.paidAmount).toBe(200_000)
    expect(overdue.remainingAmount).toBe(300_000)
    expect(overdue.progressPct).toBeCloseTo(40)
    expect(overdue.status).toBe('active')
    expect(overdue.isOverdue).toBe(true)

    const settled = calcDebtProgress({
      ...partial,
      payments: [
        ...partial.payments,
        { id: 'p2', amount: 300_000, date: '2026-10-18', affectBalance: true, source: 'main', createdAt: 3 },
      ],
    }, '2026-10-20')
    expect(settled.remainingAmount).toBe(0)
    expect(settled.progressPct).toBe(100)
    expect(settled.status).toBe('settled')
    expect(settled.isOverdue).toBe(false)
  })

  it('summarizes active payable, receivable, and overdue totals while ignoring deleted and settled records', () => {
    const summary = calcDebtSummary([
      makeDebt({ id: 'd1', direction: 'payable', amount: 400_000, dueDate: '2026-10-05' }),
      makeDebt({
        id: 'd2',
        direction: 'receivable',
        personName: 'Rina',
        amount: 300_000,
        payments: [{ id: 'p1', amount: 100_000, date: '2026-10-12', affectBalance: true, createdAt: 2 }],
      }),
      makeDebt({
        id: 'd3',
        direction: 'payable',
        amount: 100_000,
        payments: [{ id: 'p2', amount: 100_000, date: '2026-10-13', affectBalance: true, createdAt: 2 }],
      }),
      makeDebt({ id: 'd4', direction: 'receivable', amount: 999_000, deleted: true }),
    ], '2026-10-20')

    expect(summary.totalPayable).toBe(400_000)
    expect(summary.totalReceivable).toBe(200_000)
    expect(summary.activePayableCount).toBe(1)
    expect(summary.activeReceivableCount).toBe(1)
    expect(summary.overdueCount).toBe(1)
    expect(summary.items).toHaveLength(3)
    expect(summary.items[0]!.debt.id).toBe('d1')
    expect(summary.items[2]!.status).toBe('settled')
  })

  it('normalizes Indonesian phone numbers and builds WhatsApp reminder URLs', () => {
    expect(normalizeWhatsapp('0812-3456-7890')).toBe('6281234567890')
    expect(normalizeWhatsapp('+62 812 3456 7890')).toBe('6281234567890')
    expect(normalizeWhatsapp('invalid')).toBe('')

    const url = buildWhatsappReminderUrl(
      makeDebt({ direction: 'receivable', personName: 'Rina', whatsapp: '0812-3456-7890', note: 'Talangin tiket' }),
      150_000,
      n => `Rp${n}`,
    )
    expect(url).toContain('https://wa.me/6281234567890?text=')
    expect(decodeURIComponent(url!)).toContain('Rina')
    expect(decodeURIComponent(url!)).toContain('Rp150000')
    expect(decodeURIComponent(url!)).toContain('Talangin tiket')

    expect(buildWhatsappReminderUrl(makeDebt({ whatsapp: '123' }), 100_000, n => `Rp${n}`)).toBeNull()
  })

  it('tracks cross-period Kas Hutang balance from debtFund and debt_transfer transactions', () => {
    const txs: Transaction[] = [
      makeTx({ id: 'k1', type: 'debt_in', amount: 300_000, debtFund: true }),
      makeTx({ id: 'k2', type: 'debt_out', amount: 80_000, debtFund: true }),
      makeTx({ id: 'k3', type: 'debt_transfer', amount: 50_000 }),
      makeTx({ id: 'k4', type: 'debt_transfer', amount: 20_000, savingsSource: 'sisa' }),
      makeTx({ id: 'k5', type: 'debt_in', amount: 999_000, debtFund: true, deleted: true }),
      makeTx({ id: 'k6', type: 'debt_in', amount: 100_000 }), // main balance, not debtFund
    ]
    expect(calcDebtFundBalance(txs)).toBe(150_000)
  })
})

describe('calcDebtCapacity and protected buckets', () => {
  const zeroSavings = { sisaBalance: 0, allocationBalance: 0, totalSavings: 0 }

  it('allows full main balance when no buckets are protected', () => {
    const periodTxs = [makeTx({ id: 'inc', type: 'income', amount: 1_000_000 })]
    const cap = calcDebtCapacity({
      periodTxs,
      buckets: DEFAULT_BUCKETS,
      savings: { sisaBalance: 150_000, allocationBalance: 200_000, totalSavings: 350_000 },
      kasBalance: 100_000,
      protectedBucketIds: [],
    })
    expect(cap.maxFromMain).toBe(1_000_000)
    expect(cap.debtFundBalance).toBe(100_000)
    expect(cap.maxFromSisa).toBe(150_000)
    expect(cap.maxFromAllocation).toBe(200_000)
    expect(cap.totalSafeMax).toBe(1_450_000)
  })

  it('reserves unspent budget of protected buckets on day 1', () => {
    const periodTxs = [makeTx({ id: 'inc', type: 'income', amount: 1_000_000 })]
    // bucket-needs = 40% (400rb)
    const cap = calcDebtCapacity({
      periodTxs,
      buckets: DEFAULT_BUCKETS,
      savings: zeroSavings,
      kasBalance: 0,
      protectedBucketIds: ['bucket-needs'],
    })
    expect(cap.maxFromMain).toBe(600_000)
    expect(cap.protectedBucketNames).toEqual(['Kebutuhan Pokok'])
  })

  it('caps Dana Utama outflow so shrinking allocatable never pushes a protected bucket over budget', () => {
    // Income 1.000.000, Needs = 40% (400rb), already spent 350rb.
    // To keep 0.4 * (1.000.000 - X) >= 350.000 -> 1.000.000 - X >= 875.000 -> X <= 125.000
    const periodTxs = [
      makeTx({ id: 'inc', type: 'income', amount: 1_000_000 }),
      makeTx({ id: 'exp', type: 'expense', amount: 350_000, bucketId: 'bucket-needs', categoryId: 'cat-makan' }),
    ]
    const cap = calcDebtCapacity({
      periodTxs,
      buckets: DEFAULT_BUCKETS,
      savings: { sisaBalance: 200_000, allocationBalance: 0, totalSavings: 200_000 },
      kasBalance: 50_000,
      protectedBucketIds: ['bucket-needs'],
    })
    expect(cap.mainBalance).toBe(650_000)
    expect(cap.maxFromMain).toBe(125_000)
    expect(cap.totalSafeMax).toBe(50_000 + 125_000 + 200_000)
  })

  it('blocks Dana Utama completely (maxFromMain = 0) when a protected bucket is already over budget', () => {
    const periodTxs = [
      makeTx({ id: 'inc', type: 'income', amount: 1_000_000 }),
      makeTx({ id: 'exp', type: 'expense', amount: 420_000, bucketId: 'bucket-needs', categoryId: 'cat-makan' }),
    ]
    const cap = calcDebtCapacity({
      periodTxs,
      buckets: DEFAULT_BUCKETS,
      savings: { sisaBalance: 300_000, allocationBalance: 0, totalSavings: 300_000 },
      kasBalance: 100_000,
      protectedBucketIds: ['bucket-needs'],
    })
    expect(cap.maxFromMain).toBe(0)
    expect(cap.totalSafeMax).toBe(400_000)
  })

  it('combines reserves across multiple protected buckets', () => {
    const periodTxs = [makeTx({ id: 'inc', type: 'income', amount: 1_000_000 })]
    // bucket-needs (40%) + bucket-transport (20%) = 60% reserved -> 400rb safe from main
    const cap = calcDebtCapacity({
      periodTxs,
      buckets: DEFAULT_BUCKETS,
      savings: zeroSavings,
      kasBalance: 0,
      protectedBucketIds: ['bucket-needs', 'bucket-transport'],
    })
    expect(cap.maxFromMain).toBe(400_000)
  })
})

describe('debts integration with balance, savings, and guards', () => {
  it('updates real main balance and net allocatable via debt_in/debt_out without distorting totalIncome or totalExpense', () => {
    const txs: Transaction[] = [
      makeTx({ id: 'inc', type: 'income', amount: 2_000_000 }),
      makeTx({ id: 'exp', type: 'expense', amount: 300_000, bucketId: 'bucket-needs', categoryId: 'cat-makan' }),
      // Pinjamkan 200rb dari Saldo Utama -> keluar 200rb
      makeTx({ id: 'lend', type: 'debt_out', amount: 200_000, debtId: 'd-lend' }),
      // Terima cicilan 75rb ke Saldo Utama -> masuk 75rb
      makeTx({ id: 'repay', type: 'debt_in', amount: 75_000, debtId: 'd-lend' }),
    ]

    const balance = calcBalance(txs)
    expect(balance.totalIncome).toBe(2_000_000)
    expect(balance.allocatable).toBe(1_875_000)
    expect(balance.totalExpense).toBe(300_000)
    expect(balance.totalDebtIn).toBe(75_000)
    expect(balance.totalDebtOut).toBe(200_000)
    // Saldo riil = 2.000.000 - 300.000 - 200.000 + 75.000 = 1.575.000
    expect(balance.balance).toBe(1_575_000)
  })

  it('tracks savings-funded debt_in, debt_out, and debt_transfer in savings compartments instead of main balance', () => {
    const txs: Transaction[] = [
      makeTx({ id: 'inc', type: 'income', amount: 1_000_000 }),
      makeTx({ id: 'dep', type: 'savings_deposit', amount: 400_000, bucketId: 'bucket-savings', categoryId: 'cat-tabungan' }),
      makeTx({ id: 'lend-sav', type: 'debt_out', amount: 150_000, savingsSource: 'allocation', debtId: 'd-sav' }),
      makeTx({ id: 'repay-sav', type: 'debt_in', amount: 50_000, savingsSource: 'allocation', debtId: 'd-sav' }),
      makeTx({ id: 'kas-to-sisa', type: 'debt_transfer', amount: 80_000, savingsSource: 'sisa' }),
    ]

    const balance = calcBalance(txs)
    const savings = calcSavingsState([], txs)

    // Saldo utama: 1.000.000 - 400.000 (setor tabungan) = 600.000
    expect(balance.balance).toBe(600_000)
    expect(balance.totalDebtIn).toBe(0)
    expect(balance.totalDebtOut).toBe(0)
    // Tabungan Allocation: 400.000 - 150.000 + 50.000 = 300.000, Sisa: +80.000
    expect(savings.allocationBalance).toBe(300_000)
    expect(savings.sisaBalance).toBe(80_000)
    expect(savings.totalSavings).toBe(380_000)
  })

  it('rejects debt_out or debt_transfer that exceeds available balance, savings, or Kas Hutang', () => {
    const periodTxs = [makeTx({ id: 'inc', type: 'income', amount: 200_000 })]
    const savings = { sisaBalance: 50_000, allocationBalance: 100_000, totalSavings: 150_000 }

    const tooBigMain = validateTransaction(
      makeTx({ id: 'd1', type: 'debt_out', amount: 250_000, debtId: 'debt-1' }),
      { buckets: DEFAULT_BUCKETS, periodTxs, savings, locked: false, debtFundBalance: 80_000 },
    )
    expect(tooBigMain.ok).toBe(false)

    const okMain = validateTransaction(
      makeTx({ id: 'd2', type: 'debt_out', amount: 200_000, debtId: 'debt-1' }),
      { buckets: DEFAULT_BUCKETS, periodTxs, savings, locked: false, debtFundBalance: 80_000 },
    )
    expect(okMain.ok).toBe(true)

    const tooBigSavings = validateTransaction(
      makeTx({ id: 'd3', type: 'debt_out', amount: 120_000, savingsSource: 'allocation', debtId: 'debt-1' }),
      { buckets: DEFAULT_BUCKETS, periodTxs, savings, locked: false, debtFundBalance: 80_000 },
    )
    expect(tooBigSavings.ok).toBe(false)

    const tooBigKas = validateTransaction(
      makeTx({ id: 'd4', type: 'debt_out', amount: 100_000, debtFund: true, debtId: 'debt-1' }),
      { buckets: DEFAULT_BUCKETS, periodTxs, savings, locked: false, debtFundBalance: 80_000 },
    )
    expect(tooBigKas.ok).toBe(false)

    const okTransfer = validateTransaction(
      makeTx({ id: 'd5', type: 'debt_transfer', amount: 80_000 }),
      { buckets: DEFAULT_BUCKETS, periodTxs, savings, locked: false, debtFundBalance: 80_000 },
    )
    expect(okTransfer.ok).toBe(true)
  })
})
