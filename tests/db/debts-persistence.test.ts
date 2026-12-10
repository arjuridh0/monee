import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { openDatabase, resetDbSingleton } from '@/core/db/migrations'
import { bucketRepo, categoryRepo, debtRepo, DEFAULT_BUCKETS, DEFAULT_CATEGORIES, profileRepo, transactionRepo } from '@/core/db/repositories'
import { createDebt, deleteDebt, recordDebtPayment } from '@/features/debts/persistence'
import { exportBackup, importBackup } from '@/features/settings/backup'
import type { Profile, Transaction } from '@/core/finance/types'

const today = '2026-10-20'

const baseProfile: Profile = {
  id: 'profile',
  name: 'Nara',
  mascotId: 'mochi',
  periodStartDay: 1,
  defaultBucketId: 'bucket-needs',
  pinHash: '',
  pinSalt: '',
  createdAt: 1,
}

const seedIncome: Transaction = {
  id: 'tx-income',
  type: 'income',
  amount: 1_000_000,
  date: '2026-10-01',
  categoryId: 'cat-gaji',
  refundedAmount: 0,
  deleted: false,
  createdAt: 1,
  updatedAt: 1,
}

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  resetDbSingleton()
  const db = await openDatabase()
  await profileRepo.save(db, baseProfile)
  await bucketRepo.saveAll(db, DEFAULT_BUCKETS)
  await Promise.all(DEFAULT_CATEGORIES.map(c => categoryRepo.save(db, c)))
  await transactionRepo.save(db, seedIncome)
})

afterEach(() => {
  resetDbSingleton()
  vi.unstubAllGlobals()
})

describe('debts IndexedDB persistence', () => {
  it('creates a receivable affecting main balance, records partial installments, and settles cleanly', async () => {
    const db = await openDatabase()

    const { debt: created } = await createDebt(db, {
      direction: 'receivable',
      personName: 'Rina',
      amount: 300_000,
      date: today,
      dueDate: '2026-11-01',
      whatsapp: '081234567890',
      note: 'Pinjam bayar kos',
      affectBalance: true,
      source: 'main',
    })

    expect(created.transactionId).toBeTruthy()
    let txs = await transactionRepo.getAll(db)
    expect(txs.find(t => t.id === created.transactionId)).toMatchObject({
      type: 'debt_out',
      amount: 300_000,
      debtId: created.id,
    })

    // Partial installment 100rb
    const { debt: afterPart } = await recordDebtPayment(db, {
      debtId: created.id,
      amount: 100_000,
      date: today,
      note: 'Cicilan 1',
      affectBalance: true,
      source: 'main',
    })
    expect(afterPart.payments).toHaveLength(1)
    expect(afterPart.payments[0]!.transactionId).toBeTruthy()

    // Reject overpayment above remaining 200rb
    await expect(recordDebtPayment(db, {
      debtId: created.id,
      amount: 250_000,
      date: today,
      affectBalance: true,
      source: 'main',
    })).rejects.toThrow(/melebihi sisa/i)

    // Final settlement 200rb
    const { debt: settled } = await recordDebtPayment(db, {
      debtId: created.id,
      amount: 200_000,
      date: today,
      affectBalance: true,
      source: 'main',
    })
    expect(settled.payments).toHaveLength(2)

    txs = await transactionRepo.getAll(db)
    const debtInTxs = txs.filter(t => t.debtId === created.id && t.type === 'debt_in' && !t.deleted)
    expect(debtInTxs.reduce((s, t) => s + t.amount, 0)).toBe(300_000)
  })

  it('supports pre-existing debt without touching balance (affectBalance: false) and soft-deletes linked transactions on deleteDebt', async () => {
    const db = await openDatabase()

    const { debt: oldDebt } = await createDebt(db, {
      direction: 'payable',
      personName: 'Pak Eko',
      amount: 250_000,
      date: today,
      affectBalance: false,
    })
    expect(oldDebt.transactionId).toBeUndefined()
    expect((await transactionRepo.getAll(db)).filter(t => t.debtId === oldDebt.id)).toHaveLength(0)

    // Pay 100rb from main balance
    await recordDebtPayment(db, {
      debtId: oldDebt.id,
      amount: 100_000,
      date: today,
      affectBalance: true,
      source: 'main',
    })
    expect((await transactionRepo.getAll(db)).filter(t => t.debtId === oldDebt.id && !t.deleted)).toHaveLength(1)

    // Deleting debt marks debt and its linked payment tx as deleted
    await deleteDebt(db, oldDebt.id)
    const storedDebt = (await debtRepo.getAll(db)).find(d => d.id === oldDebt.id)
    expect(storedDebt?.deleted).toBe(true)
    const remainingLinked = (await transactionRepo.getAll(db)).filter(t => t.debtId === oldDebt.id && !t.deleted)
    expect(remainingLinked).toHaveLength(0)
  })

  it('exports debts in backups and imports legacy backups without a debts field', async () => {
    const db = await openDatabase()
    await createDebt(db, {
      direction: 'payable',
      personName: 'Budi',
      amount: 150_000,
      date: today,
      affectBalance: true,
      source: 'main',
    })

    const raw = await exportBackup(db)
    const parsed = JSON.parse(raw)
    expect(parsed.stores.debts).toHaveLength(1)

    // Simulate legacy v1 backup that had no `debts` key
    delete parsed.stores.debts
    await importBackup(db, JSON.stringify(parsed))
    expect(await debtRepo.getAll(db)).toEqual([])

    // Re-import full backup with debts
    await importBackup(db, raw)
    const restored = await debtRepo.getAll(db)
    expect(restored).toHaveLength(1)
    expect(restored[0]!.personName).toBe('Budi')
  })
})
