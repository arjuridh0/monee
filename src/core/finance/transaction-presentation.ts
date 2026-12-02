import type { Bucket, Category, Transaction } from './types'

/** Legacy category IDs remain in backups while the user works with buckets only. */
export function defaultCategoryId(categories: Category[], type: Transaction['type'], previous?: string): string {
  if (type === 'savings_deposit') return 'cat-tabungan'
  if (type === 'iuran') return 'cat-iuran'
  const categoryType = type === 'income' ? 'income' : 'expense'
  const available = categories.filter(item => item.type === categoryType
    && item.id !== 'cat-tabungan' && item.id !== 'cat-iuran')
  return available.find(item => item.id === previous)?.id
    ?? available.find(item => item.id === (type === 'income' ? 'cat-gaji' : 'cat-lain-exp'))?.id
    ?? available[0]?.id ?? ''
}

export function transactionPresentation(transaction: Transaction, buckets: Bucket[], categories: Category[]) {
  const bucket = buckets.find(item => item.id === transaction.bucketId)
  const category = categories.find(item => item.id === transaction.categoryId)
  const income = transaction.type === 'income'
  const deposit = transaction.type === 'savings_deposit'
  const iuran = transaction.type === 'iuran'
  return {
    name: income ? 'Pemasukan'
      : deposit ? 'Setoran tabungan'
      : iuran ? category?.name ?? 'Iuran / Cicilan'
      : bucket?.name ?? 'Pengeluaran',
    icon: iuran ? category?.icon ?? 'shield' : bucket?.icon ?? (income ? 'briefcase' : 'shapes'),
    color: iuran ? category?.color ?? 'var(--surface-3)' : bucket?.color ?? 'var(--surface-3)',
  }
}
