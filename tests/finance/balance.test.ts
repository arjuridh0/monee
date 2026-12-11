import { describe, it, expect } from 'vitest'
import { calcBalance } from '@/core/finance/balance'
import type { Transaction, TxType } from '@/core/finance/types'

let seq = 0
const tx = (
  type: TxType,
  amount: number,
  over: Partial<Transaction> = {},
): Transaction => ({
  id: `tx-${++seq}`,
  type,
  amount,
  date: '2026-10-15',
  refundedAmount: 0,
  deleted: false,
  createdAt: 0,
  updatedAt: 0,
  ...over,
})

describe('balance (v2)', () => {
  it('tanpa transaksi -> semua nol', () => {
    expect(calcBalance([])).toEqual({
      totalIncome: 0,
      totalIuran: 0,
      totalExpense: 0,
      totalSavingsDeposit: 0,
      totalDebtIn: 0,
      totalDebtOut: 0,
      allocatable: 0,
      balance: 0,
    })
  })

  it('iuran mengurangi saldo dan dana bersih', () => {
    const r = calcBalance([
      tx('income', 10_000_000),
      tx('iuran', 500_000, { categoryId: 'cat-iuran' }),
    ])
    expect(r.totalIuran).toBe(500_000)
    expect(r.allocatable).toBe(9_500_000)
    expect(r.totalExpense).toBe(500_000)
    expect(r.balance).toBe(9_500_000)
  })

  it('beberapa iuran dijumlahkan dan yang deleted diabaikan', () => {
    const r = calcBalance([
      tx('income', 1_000_000),
      tx('iuran', 100_000),
      tx('iuran', 50_000),
      tx('iuran', 900_000, { deleted: true }),
    ])
    expect(r.totalIuran).toBe(150_000)
    expect(r.allocatable).toBe(850_000)
  })

  it('iuran lebih besar dari income -> dana bersih 0, saldo negatif', () => {
    const r = calcBalance([tx('income', 100_000), tx('iuran', 150_000)])
    expect(r.allocatable).toBe(0)
    expect(r.balance).toBe(-50_000)
  })

  it('income saja -> saldo = income', () => {
    const r = calcBalance([tx('income', 5_000_000)])
    expect(r.totalIncome).toBe(5_000_000)
    expect(r.balance).toBe(5_000_000)
  })

  it('expense dikurangi refund parsial', () => {
    const r = calcBalance([
      tx('income', 1_000_000),
      tx('expense', 100_000, { refundedAmount: 25_000 }),
    ])
    expect(r.totalExpense).toBe(75_000)
    expect(r.balance).toBe(925_000)
  })

  it('setoran tabungan mengurangi saldo', () => {
    const r = calcBalance([
      tx('income', 1_000_000),
      tx('savings_deposit', 250_000),
    ])
    expect(r.totalSavingsDeposit).toBe(250_000)
    expect(r.balance).toBe(750_000)
  })

  it('pengeluaran tabungan tidak menyentuh saldo utama', () => {
    const r = calcBalance([
      tx('income', 1_000_000),
      tx('savings_expense', 300_000, { savingsSource: 'sisa', note: 'Darurat' }),
    ])
    expect(r.totalExpense).toBe(0)
    expect(r.balance).toBe(1_000_000)
  })

  it('debt_out dari Dana Utama menurunkan dana bersih bulanan (allocatable) dan saldo riil', () => {
    const r = calcBalance([
      tx('income', 1_000_000),
      tx('debt_out', 200_000, { debtId: 'd1' }),
    ])
    expect(r.totalIncome).toBe(1_000_000)
    expect(r.totalDebtOut).toBe(200_000)
    expect(r.allocatable).toBe(800_000)
    expect(r.balance).toBe(800_000)
  })

  it('debt_transfer ke Dana Utama menambah dana bersih & saldo, sedangkan Kas Hutang / Tabungan tidak menyentuh saldo utama', () => {
    const r = calcBalance([
      tx('income', 1_000_000),
      tx('debt_in', 300_000, { debtId: 'd1', debtFund: true }),
      tx('debt_out', 100_000, { debtId: 'd2', debtFund: true }),
      tx('debt_transfer', 150_000),
      tx('debt_transfer', 50_000, { savingsSource: 'sisa' }),
    ])
    expect(r.totalDebtIn).toBe(150_000)
    expect(r.totalDebtOut).toBe(0)
    expect(r.allocatable).toBe(1_150_000)
    expect(r.balance).toBe(1_150_000)
  })

  it('transaksi deleted diabaikan', () => {
    const r = calcBalance([
      tx('income', 1_000_000),
      tx('expense', 400_000, { deleted: true }),
    ])
    expect(r.totalExpense).toBe(0)
    expect(r.balance).toBe(1_000_000)
  })

  it('saldo boleh negatif hasil edit', () => {
    const r = calcBalance([tx('income', 100_000), tx('expense', 500_000)])
    expect(r.balance).toBe(-400_000)
  })

  it('multiple income dijumlahkan', () => {
    const r = calcBalance([tx('income', 5_000_000), tx('income', 500_000)])
    expect(r.totalIncome).toBe(5_500_000)
  })
})
