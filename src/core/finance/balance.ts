/**
 * Balance - dok 08 §2
 * saldo = income - expense(net refund) - setoran tabungan + debt_in(main) - debt_out(main) + debt_transfer(main)
 * allocatable (dana bersih bucket) = max(0, income - iuran + debt_in(main) - debt_out(main) + debt_transfer(main))
 * savings_expense, debtFund, & debt yang memakai tabungan tidak menyentuh saldo utama.
 * ponytail: 1 fungsi pure, satu loop
 */
import type { Transaction, BalanceState } from './types'

function netExpense(t: Transaction): number {
  const refunded = Math.max(0, t.refundedAmount ?? 0)
  return Math.max(0, t.amount - refunded)
}

export function calcBalance(txs: Transaction[]): BalanceState {
  let totalIncome = 0
  let totalIuran = 0
  let totalExpense = 0
  let totalSavingsDeposit = 0
  let totalDebtIn = 0
  let totalDebtOut = 0

  for (const t of txs) {
    if (t.deleted) continue
    switch (t.type) {
      case 'income':
        totalIncome += t.amount
        break
      case 'iuran':
        totalIuran += t.amount
        totalExpense += t.amount
        break
      case 'expense':
        totalExpense += netExpense(t)
        break
      case 'savings_deposit':
        totalSavingsDeposit += t.amount
        break
      case 'debt_in':
        if (!t.savingsSource && !t.debtFund) totalDebtIn += t.amount
        break
      case 'debt_out':
        if (!t.savingsSource && !t.debtFund) totalDebtOut += t.amount
        break
      case 'debt_transfer':
        if (!t.savingsSource) totalDebtIn += t.amount
        break
      case 'savings_expense':
        // uang sudah keluar dari saldo saat sweep/setoran
        break
    }
  }

  return {
    totalIncome,
    totalIuran,
    totalExpense,
    totalSavingsDeposit,
    totalDebtIn,
    totalDebtOut,
    allocatable: Math.max(0, totalIncome - totalIuran + totalDebtIn - totalDebtOut),
    balance: totalIncome - totalExpense - totalSavingsDeposit + totalDebtIn - totalDebtOut,
  }
}
