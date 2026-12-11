import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { openDatabase, resetDbSingleton } from '@/core/db/migrations'
import { bucketRepo, categoryRepo, debtRepo, DEFAULT_BUCKETS, DEFAULT_CATEGORIES, profileRepo, transactionRepo } from '@/core/db/repositories'
import { calcBalance } from '@/core/finance/balance'
import { calcDebtFundBalance } from '@/core/finance/debts'
import { calcSavingsState } from '@/core/finance/savings'
import { createDebt, deleteDebt, recordDebtPayment, transferDebtFund } from '@/features/debts/persistence'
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

  it('routes receivable repayment to Kas Hutang and allocates via transferDebtFund to main or savings', async () => {
    const db = await openDatabase()
    const { debt } = await createDebt(db, {
      direction: 'receivable',
      personName: 'Dina',
      amount: 300_000,
      date: today,
      affectBalance: false,
    })

    await recordDebtPayment(db, {
      debtId: debt.id,
      amount: 300_000,
      date: today,
      affectBalance: true,
      source: 'debt_fund',
    })

    let txs = await transactionRepo.getAll(db)
    expect(calcDebtFundBalance(txs)).toBe(300_000)

    // Allocate 120rb -> Dana Utama, 80rb -> Tabungan Sisa
    await transferDebtFund(db, { amount: 120_000, target: 'main', date: today, note: 'Tambah jatah bulan ini' })
    await transferDebtFund(db, { amount: 80_000, target: 'sisa', date: today })

    // Reject transfer exceeding remaining 100rb
    await expect(
      transferDebtFund(db, { amount: 150_000, target: 'allocation', date: today }),
    ).rejects.toThrow(/ERR_KOMPARTEMEN_KURANG/)

    txs = await transactionRepo.getAll(db)
    expect(calcDebtFundBalance(txs)).toBe(100_000)
    expect(calcBalance(txs).balance).toBe(1_120_000)
    expect(calcBalance(txs).allocatable).toBe(1_120_000)
    expect(calcSavingsState([], txs).sisaBalance).toBe(80_000)

    // Deleting the debt that funded Kas Hutang is blocked while Kas Hutang was already spent
    await expect(deleteDebt(db, debt.id)).rejects.toThrow(/ERR_KOMPARTEMEN_KURANG/)
  })

  it('hard-blocks Dana Utama outflow when protected buckets would be disturbed (ERR_BUCKET_TERLINDUNGI)', async () => {
    const db = await openDatabase()
    await profileRepo.save(db, { ...baseProfile, debtProtectedBucketIds: ['bucket-needs'] })
    await transactionRepo.save(db, {
      id: 'tx-needs-spend',
      type: 'expense',
      amount: 350_000,
      bucketId: 'bucket-needs',
      categoryId: 'cat-makan',
      date: today,
      refundedAmount: 0,
      deleted: false,
      createdAt: 2,
      updatedAt: 2,
    })

    // Needs 40% of 1M = 400rb, spent 350rb -> max safe from Dana Utama = 125rb
    await expect(createDebt(db, {
      direction: 'receivable',
      personName: 'Andi',
      amount: 200_000,
      date: today,
      affectBalance: true,
      source: 'main',
    })).rejects.toThrow(/ERR_BUCKET_TERLINDUNGI/)

    // 100rb <= 125rb succeeds
    const { debt } = await createDebt(db, {
      direction: 'receivable',
      personName: 'Andi',
      amount: 100_000,
      date: today,
      affectBalance: true,
      source: 'main',
    })
    expect(debt.amount).toBe(100_000)
  })

  it('supports atomic multi-source split funding (Kas Hutang + Dana Utama) and clean deletion', async () => {
    const db = await openDatabase()
    // Seed 300rb into Kas Hutang via a receivable repayment
    await transactionRepo.save(db, {
      id: 'tx-kas-seed',
      type: 'debt_in',
      amount: 300_000,
      debtFund: true,
      date: '2026-10-05',
      refundedAmount: 0,
      deleted: false,
      createdAt: 2,
      updatedAt: 2,
    })

    // Lend 350rb: 300rb from Kas Hutang + 50rb from Dana Utama
    const { debt, transactions } = await createDebt(db, {
      direction: 'receivable',
      personName: 'Fajar',
      amount: 350_000,
      date: today,
      affectBalance: true,
      splits: [
        { source: 'debt_fund', amount: 300_000 },
        { source: 'main', amount: 50_000 },
      ],
    })

    expect(transactions).toHaveLength(2)
    expect(debt.transactionIds).toHaveLength(2)
    expect(debt.splits).toEqual([
      { source: 'debt_fund', amount: 300_000 },
      { source: 'main', amount: 50_000 },
    ])

    let allTxs = await transactionRepo.getAll(db)
    expect(calcDebtFundBalance(allTxs)).toBe(0)
    expect(calcBalance(allTxs).balance).toBe(950_000)
    expect(calcBalance(allTxs).allocatable).toBe(950_000)

    // Delete reverts both legs cleanly
    await deleteDebt(db, debt.id)
    allTxs = await transactionRepo.getAll(db)
    expect(calcDebtFundBalance(allTxs)).toBe(300_000)
    expect(calcBalance(allTxs).balance).toBe(1_000_000)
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

  it('exports and imports debts, splits, Kas Hutang transfers, and protected buckets in backups, plus legacy v1 backups', async () => {
    const db = await openDatabase()
    await profileRepo.save(db, { ...baseProfile, debtProtectedBucketIds: ['bucket-needs'] })
    const { debt } = await createDebt(db, {
      direction: 'receivable',
      personName: 'Budi',
      amount: 200_000,
      date: today,
      affectBalance: true,
      source: 'main',
    })
    await recordDebtPayment(db, {
      debtId: debt.id,
      amount: 200_000,
      date: today,
      affectBalance: true,
      source: 'debt_fund',
    })
    await transferDebtFund(db, { amount: 50_000, target: 'main', date: today })

    const raw = await exportBackup(db)
    const parsed = JSON.parse(raw)
    expect(parsed.stores.debts).toHaveLength(1)
    expect(parsed.stores.profile[0].debtProtectedBucketIds).toEqual(['bucket-needs'])

    // Simulate legacy v1 backup that had no `debts` key and no debt_transfer/debtFund txs
    const legacyParsed = JSON.parse(raw)
    delete legacyParsed.stores.debts
    legacyParsed.stores.transactions = legacyParsed.stores.transactions.filter(
      (t: Transaction) => t.type !== 'debt_in' && t.type !== 'debt_out' && t.type !== 'debt_transfer',
    )
    await importBackup(db, JSON.stringify(legacyParsed))
    expect(await debtRepo.getAll(db)).toEqual([])

    // Re-import full backup with debts, Kas Hutang, and protected buckets
    await importBackup(db, raw)
    const restored = await debtRepo.getAll(db)
    expect(restored).toHaveLength(1)
    expect(restored[0]!.personName).toBe('Budi')
    expect((await profileRepo.get(db))?.debtProtectedBucketIds).toEqual(['bucket-needs'])
    expect(calcDebtFundBalance(await transactionRepo.getAll(db))).toBe(150_000)
  })
})
