/**
 * Schema v3 -- IndexedDB stores termasuk debts (Hutang & Piutang)
 * Catatan: `periodKey` transaksi bersifat derived dan `deleted` bertipe boolean,
 * keduanya tidak valid sebagai IndexedDB index. Query periode memakai `by-date`.
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { DB_NAME, DB_VERSION, STORES, STORE_DEFS } from '@/core/db/schema'
import { openDatabase, resetDbSingleton } from '@/core/db/migrations'

const defByName = (name: string) => {
  const def = STORE_DEFS.find(d => d.name === name)
  if (!def) throw new Error(`store ${name} tidak ada`)
  return def
}

const indexNames = (name: string) => defByName(name).indexes.map(i => i.name)

afterEach(() => {
  resetDbSingleton()
  vi.unstubAllGlobals()
})

describe('schema v3', () => {
  it('memakai versi 3', () => {
    expect(DB_VERSION).toBe(3)
  })

  it('mendaftarkan store lockout', () => {
    expect(STORES.lockout).toBe('lockout')
    expect(defByName(STORES.lockout).keyPath).toBe('key')
  })

  it('mendaftarkan store debts dengan index by-direction dan by-date', () => {
    expect(STORES.debts).toBe('debts')
    expect(defByName(STORES.debts).keyPath).toBe('id')
    expect(indexNames(STORES.debts)).toEqual(['by-direction', 'by-date'])
  })

  it('transaksi punya index savingsSource tanpa index derived/invalid', () => {
    const names = indexNames(STORES.transactions)
    expect(names).toContain('by-date')
    expect(names).toContain('by-savings-source')
    expect(names).not.toContain('by-period')
    expect(names).not.toContain('by-deleted')
  })

  it('goals tidak lagi punya index by-status', () => {
    expect(indexNames(STORES.goals)).toEqual(['by-order'])
  })

  it('monthSweeps periodKey unik', () => {
    const idx = defByName(STORES.monthSweeps).indexes.find(i => i.name === 'by-period')
    expect(idx?.unique).toBe(true)
  })

  it('migrasi dari DB v2 ke v3 menambahkan store debts tanpa menghapus data lama', async () => {
    const factory = new IDBFactory()
    vi.stubGlobal('indexedDB', factory)
    resetDbSingleton()

    // Buat database v2 terlebih dulu dengan data profile
    await new Promise<void>((resolve, reject) => {
      const req = factory.open(DB_NAME, 2)
      req.onupgradeneeded = () => {
        const raw = req.result
        for (const def of STORE_DEFS) {
          if (def.name === STORES.debts) continue
          const store = raw.createObjectStore(def.name, { keyPath: def.keyPath })
          for (const idx of def.indexes) store.createIndex(idx.name, idx.keyPath, { unique: idx.unique ?? false })
        }
      }
      req.onsuccess = () => {
        const raw = req.result
        const tx = raw.transaction(STORES.profile, 'readwrite')
        tx.objectStore(STORES.profile).put({ id: 'profile', name: 'Nara' })
        tx.oncomplete = () => { raw.close(); resolve() }
        tx.onerror = () => reject(tx.error)
      }
      req.onerror = () => reject(req.error)
    })

    const upgraded = await openDatabase()
    expect(upgraded.version).toBe(3)
    expect(upgraded.objectStoreNames.contains(STORES.debts)).toBe(true)
    const profile = await upgraded.get(STORES.profile, 'profile')
    expect(profile?.name).toBe('Nara')
  })
})
