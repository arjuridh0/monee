import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { webcrypto } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openDatabase, resetDbSingleton } from '@/core/db/migrations'
import { profileRepo, seedDefaultData } from '@/core/db/repositories'
import { persistTransaction } from '@/features/transactions/persistence'
import { deleteCategory, saveCategory } from '@/features/settings/category-persistence'
import { exportBackup, importBackup } from '@/features/settings/backup'
import { calcBalance } from '@/core/finance/balance'
import { getConfiguredPeriod } from '@/core/finance/period-config'
import { getToday } from '@/core/finance/period'
import type { Transaction } from '@/core/finance/types'

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('crypto', webcrypto)
  resetDbSingleton()
})
afterEach(() => { vi.unstubAllGlobals(); resetDbSingleton() })

const income = (): Transaction => ({
  id: 'income', type: 'income', amount: 1_000_000, categoryId: 'cat-gaji',
  date: getToday(), createdAt: 1, updatedAt: 1,
})
const iuran = (over: Partial<Transaction> = {}): Transaction => ({
  id: 'iuran', type: 'iuran', amount: 100_000, categoryId: 'cat-iuran', refundedAmount: 0,
  date: getToday(), createdAt: 2, updatedAt: 2, ...over,
})

it('menyimpan iuran dan menghitung ulang saldo serta dana bersih setelah muat ulang', async () => {
  const db = await openDatabase(); await seedDefaultData(db)
  await persistTransaction(db, income())
  await persistTransaction(db, iuran())
  expect(calcBalance(await db.getAll('transactions'))).toMatchObject({
    totalIuran: 100_000, allocatable: 900_000, balance: 900_000,
  })
})

it('mengedit nominal iuran dan menolak edit yang melebihi saldo', async () => {
  const db = await openDatabase(); await seedDefaultData(db)
  await persistTransaction(db, income())
  await persistTransaction(db, iuran())
  await persistTransaction(db, iuran({ amount: 250_000, updatedAt: 3 }), iuran())
  expect(calcBalance(await db.getAll('transactions')).balance).toBe(750_000)
  await expect(persistTransaction(db, iuran({ amount: 2_000_000, updatedAt: 4 }), iuran({ amount: 250_000, updatedAt: 3 })))
    .rejects.toThrow('ERR_SALDO_KURANG')
})

it('menghapus iuran mengembalikan saldo dan jatah', async () => {
  const db = await openDatabase(); await seedDefaultData(db)
  await persistTransaction(db, income())
  await persistTransaction(db, iuran())
  await persistTransaction(db, iuran({ deleted: true, updatedAt: 3 }), iuran())
  expect(calcBalance(await db.getAll('transactions'))).toMatchObject({ totalIuran: 0, allocatable: 1_000_000, balance: 1_000_000 })
})

it('rename kategori mengubah label tanpa mengubah record dan hapus kategori ditolak', async () => {
  const db = await openDatabase(); await seedDefaultData(db)
  const category = (await db.get('categories', 'cat-iuran'))!
  await saveCategory(db, { ...category, name: 'Arisan' }, category)
  await persistTransaction(db, income())
  await persistTransaction(db, iuran())
  expect((await db.get('transactions', 'iuran'))?.categoryId).toBe('cat-iuran')
  expect((await db.get('categories', 'cat-iuran'))?.name).toBe('Arisan')
  await expect(deleteCategory(db, 'cat-iuran')).rejects.toMatchObject({ code: 'ERR_CATEGORY_PROTECTED' })
})

it('mengimpor backup lama tanpa cat-iuran lalu seed menambahkannya', async () => {
  const db = await openDatabase(); await seedDefaultData(db)
  await profileRepo.save(db, {
    id: 'profile', name: 'Arju', mascotId: 'mochi', periodStartDay: 1,
    defaultBucketId: 'bucket-needs', pinHash: '', pinSalt: '', createdAt: 1,
  })
  const envelope = JSON.parse(await exportBackup(db))
  envelope.stores.categories = envelope.stores.categories.filter((item: { id: string }) => item.id !== 'cat-iuran')
  await importBackup(db, JSON.stringify(envelope))
  expect(await db.get('categories', 'cat-iuran')).toBeUndefined()
  await seedDefaultData(db)
  expect(await db.get('categories', 'cat-iuran')).toMatchObject({ name: 'Iuran / Cicilan', type: 'expense' })
})

it('menolak iuran pada periode yang sudah disweep', async () => {
  const db = await openDatabase(); await seedDefaultData(db)
  await persistTransaction(db, income())
  const period = getConfiguredPeriod(getToday(), 1)
  await db.put('monthSweeps', { id: 'sweep', periodKey: period.key, amount: 0, perBucketDetail: [], sweptAt: 1 })
  await expect(persistTransaction(db, iuran())).rejects.toThrow('ERR_PERIODE_TERKUNCI')
})
