import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, expect, it } from 'vitest'
import { openDatabase, resetDbSingleton } from '@/core/db/migrations'
import { DEFAULT_CATEGORIES, seedDefaultData } from '@/core/db/repositories'

beforeEach(() => { globalThis.indexedDB = new IDBFactory(); resetDbSingleton() })

it('menambahkan kategori iuran pada database lama tanpa menimpa rename', async () => {
  const db = await openDatabase()
  const makan = DEFAULT_CATEGORIES.find(item => item.id === 'cat-makan')!
  await db.put('categories', { ...makan })
  await seedDefaultData(db)
  expect(await db.get('categories', 'cat-iuran')).toMatchObject({
    id: 'cat-iuran', name: 'Iuran / Cicilan', icon: 'shield', color: '#DCE7EB', type: 'expense', isDefault: true,
  })
  await db.put('categories', { ...(await db.get('categories', 'cat-iuran'))!, name: 'Arisan' })
  await seedDefaultData(db)
  expect((await db.get('categories', 'cat-iuran'))?.name).toBe('Arisan')
})
