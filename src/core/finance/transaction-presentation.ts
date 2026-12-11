import type { Bucket, Category, Transaction } from './types'

/** Legacy category IDs remain in backups while the user works with buckets only. */
export function defaultCategoryId(categories: Category[], type: Transaction['type'], previous?: string): string {
  if (type === 'savings_deposit') return 'cat-tabungan'
  if (type === 'iuran') return 'cat-iuran'
  const categoryType = type === 'income' || type === 'debt_in' || type === 'debt_transfer' ? 'income' : 'expense'
  const available = categories.filter(item => item.type === categoryType
    && item.id !== 'cat-tabungan' && item.id !== 'cat-iuran')
  return available.find(item => item.id === previous)?.id
    ?? available.find(item => item.id === (categoryType === 'income' ? 'cat-gaji' : 'cat-lain-exp'))?.id
    ?? available[0]?.id ?? ''
}

export function transactionPresentation(transaction: Transaction, buckets: Bucket[], categories: Category[]) {
  const bucket = buckets.find(item => item.id === transaction.bucketId)
  const category = categories.find(item => item.id === transaction.categoryId)
  const income = transaction.type === 'income'
  const deposit = transaction.type === 'savings_deposit'
  const iuran = transaction.type === 'iuran'
  const debtIn = transaction.type === 'debt_in'
  const debtOut = transaction.type === 'debt_out'
  const debtTransfer = transaction.type === 'debt_transfer'
  if (debtTransfer) {
    return {
      name: transaction.savingsSource ? 'Pindah Kas Hutang → Tabungan' : 'Pindah Kas Hutang → Dana Utama',
      icon: 'wallet',
      color: '#DCEEE0',
    }
  }
  if (debtIn) {
    return {
      name: transaction.debtFund ? 'Masuk Kas Hutang' : 'Hutang / Piutang Masuk',
      icon: 'hand-heart',
      color: '#DCEEE0',
    }
  }
  if (debtOut) {
    return {
      name: transaction.debtFund ? 'Keluar dari Kas Hutang' : 'Hutang / Piutang Keluar',
      icon: 'receipt',
      color: '#FBE3CE',
    }
  }
  return {
    name: income ? 'Pemasukan'
      : deposit ? 'Setoran tabungan'
      : iuran ? category?.name ?? 'Iuran / Cicilan'
      : bucket?.name ?? 'Pengeluaran',
    icon: iuran ? category?.icon ?? 'shield' : bucket?.icon ?? (income ? 'briefcase' : 'shapes'),
    color: iuran ? category?.color ?? 'var(--surface-3)' : bucket?.color ?? 'var(--surface-3)',
  }
}
