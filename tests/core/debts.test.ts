import { describe, expect, it } from 'vitest'
import { calcBalance } from '@/core/finance/balance'
import { buildWhatsappReminderUrl, calcDebtProgress, calcDebtSummary, normalizeWhatsapp } from '@/core/finance/debts'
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
})

describe('debts integration with balance, savings, and guards', () => {
  it('updates real main balance via debt_in/debt_out without distorting totalIncome, allocatable, or totalExpense', () => {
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
    expect(balance.allocatable).toBe(2_000_000)
    expect(balance.totalExpense).toBe(300_000)
    expect(balance.totalDebtIn).toBe(75_000)
    expect(balance.totalDebtOut).toBe(200_000)
    // Saldo riil = 2.000.000 - 300.000 - 200.000 + 75.000 = 1.575.000
    expect(balance.balance).toBe(1_575_000)
  })

  it('tracks savings-funded debt_in and debt_out in savings compartments instead of main balance', () => {
    const txs: Transaction[] = [
      makeTx({ id: 'inc', type: 'income', amount: 1_000_000 }),
      makeTx({ id: 'dep', type: 'savings_deposit', amount: 400_000, bucketId: 'bucket-savings', categoryId: 'cat-tabungan' }),
      makeTx({ id: 'lend-sav', type: 'debt_out', amount: 150_000, savingsSource: 'allocation', debtId: 'd-sav' }),
      makeTx({ id: 'repay-sav', type: 'debt_in', amount: 50_000, savingsSource: 'allocation', debtId: 'd-sav' }),
    ]

    const balance = calcBalance(txs)
    const savings = calcSavingsState([], txs)

    // Saldo utama: 1.000.000 - 400.000 (setor tabungan) = 600.000 (tidak tersentuh debt dari tabungan)
    expect(balance.balance).toBe(600_000)
    expect(balance.totalDebtIn).toBe(0)
    expect(balance.totalDebtOut).toBe(0)
    // Tabungan Allocation: 400.000 - 150.000 + 50.000 = 300.000
    expect(savings.allocationBalance).toBe(300_000)
    expect(savings.totalSavings).toBe(300_000)
  })

  it('rejects debt_out that exceeds available main balance or chosen savings compartment', () => {
    const periodTxs = [makeTx({ id: 'inc', type: 'income', amount: 200_000 })]
    const savings = { sisaBalance: 50_000, allocationBalance: 100_000, totalSavings: 150_000 }

    const tooBigMain = validateTransaction(
      makeTx({ id: 'd1', type: 'debt_out', amount: 250_000, debtId: 'debt-1' }),
      { buckets: DEFAULT_BUCKETS, periodTxs, savings, locked: false },
    )
    expect(tooBigMain.ok).toBe(false)

    const okMain = validateTransaction(
      makeTx({ id: 'd2', type: 'debt_out', amount: 200_000, debtId: 'debt-1' }),
      { buckets: DEFAULT_BUCKETS, periodTxs, savings, locked: false },
    )
    expect(okMain.ok).toBe(true)

    const tooBigSavings = validateTransaction(
      makeTx({ id: 'd3', type: 'debt_out', amount: 120_000, savingsSource: 'allocation', debtId: 'debt-1' }),
      { buckets: DEFAULT_BUCKETS, periodTxs, savings, locked: false },
    )
    expect(tooBigSavings.ok).toBe(false)
  })
})
