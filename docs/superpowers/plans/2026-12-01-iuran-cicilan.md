# Iuran / Cicilan Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Menambahkan transaksi iuran / cicilan yang mengurangi dana bersih dan jatah bucket tanpa memakai bucket.

**Architecture:** Tipe transaksi baru `iuran` menjadi sumber kebenaran, bukan flag pada expense. `calcBalance` menghitung `totalIuran` dan `allocatable`, lalu selectors, guards, dan sweep memakai `allocatable` sebagai dasar jatah. Kategori sistem `cat-iuran` di-seed idempoten tanpa menaikkan `DB_VERSION`.

**Tech Stack:** React 18, TypeScript, Zustand, IndexedDB via `idb`, Vitest, Testing Library, Cloudflare Workers + D1.

## Global Constraints

- Nominal selalu integer rupiah, tidak pernah float.
- Iuran tidak punya `bucketId`, tidak punya refund, tidak otomatis berulang.
- Rumus: `allocatable = max(0, totalIncome - totalIuran)`, `jatah = floor((persen x allocatable / 100) / 100) x 100`.
- `totalExpense` mencakup iuran, sehingga total Belanja konsisten di beranda, riwayat, dan analytics.
- `DB_VERSION` tetap 2. Tidak ada store atau index baru.
- `cat-iuran`: nama default "Iuran / Cicilan", ikon `shield`, warna `#DCE7EB`, `type: 'expense'`, `isDefault: true`.
- Kategori iuran bisa diubah nama dan ikon, tidak bisa dihapus.
- Iuran masuk total Belanja dan rincian kategori, tidak masuk grafik bucket.
- Bucket yang minus karena iuran diizinkan dan ditandai overbudget.
- Semua teks UI memakai bahasa Indonesia. Pesan error mengikuti format kode sekitar (`KODE — pesan`).
- Sumber kebenaran perhitungan tetap `docs/08-data-model.md`.
- Test runner: `npx vitest run <path>`. Full suite: `npm test`.
- Setiap task diakhiri commit kecil yang lolos test task tersebut.

---

## Progress Eksekusi

Perbarui tabel ini setiap satu task selesai dan sudah di-commit. Dipakai untuk melanjutkan kalau sesi berhenti.

| Task | Status | Commit |
|---|---|---|
| 1. Tipe iuran dan balance | selesai | `6fbff6a` |
| 2. Jatah dari dana bersih | selesai | `01e5caf` |
| 3. Analytics kategori | selesai | `980f2da` |
| 4. Kategori sistem iuran | selesai | `d5a9061` |
| 5. Presentasi transaksi | selesai | `74d3597` |
| 6. Validasi penyimpanan | selesai | `ec83598` |
| 7. Server menerima iuran | selesai | `6c8efba` |
| 8. Validator backup | selesai | `c103194` |
| 9. Form pengeluaran | selesai | `d201e9d` |
| 10. Riwayat dan edit | selesai | `8b343a6` |
| 11. Pengaturan iuran | selesai | `7ca52f1` |
| 12. Tes integrasi data | selesai | `3c75dc3` |
| 13. Dokumentasi dan verifikasi | selesai | `0dc46f6` |

---

### Task 1: Tipe iuran dan perhitungan saldo

**Files:**
- Modify: `src/core/finance/types.ts:21`, `src/core/finance/types.ts:173-179`
- Modify: `src/core/finance/balance.ts:14-43`
- Test: `tests/finance/balance.test.ts`

**Interfaces:**
- Consumes: `Transaction`, `BalanceState`
- Produces: `TxType` anggota `'iuran'`; `BalanceState { totalIncome, totalIuran, totalExpense, totalSavingsDeposit, allocatable, balance }`

- [ ] **Step 1: Tulis test yang gagal**

Tambahkan test berikut ke `tests/finance/balance.test.ts` dan perbarui ekspektasi kosong.

```ts
  it('tanpa transaksi -> semua nol', () => {
    expect(calcBalance([])).toEqual({
      totalIncome: 0,
      totalIuran: 0,
      totalExpense: 0,
      totalSavingsDeposit: 0,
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
```

- [ ] **Step 2: Jalankan test, pastikan gagal**

Run: `npx vitest run tests/finance/balance.test.ts`
Expected: FAIL karena `TxType` belum menerima `iuran` dan `calcBalance` belum mengembalikan field baru.

- [ ] **Step 3: Implementasi minimal**

Di `src/core/finance/types.ts` ubah:

```ts
export type TxType = 'income' | 'expense' | 'iuran' | 'savings_deposit' | 'savings_expense'
```

dan:

```ts
export interface BalanceState {
  totalIncome: Rupiah
  /** Seluruh iuran periode ini. */
  totalIuran: Rupiah
  /** Pengeluaran termasuk iuran. */
  totalExpense: Rupiah
  totalSavingsDeposit: Rupiah
  /** max(0, income - iuran); dasar jatah bucket. */
  allocatable: Rupiah
  /** = income - expense(net, termasuk iuran) - deposit */
  balance: Rupiah
}
```

Di `src/core/finance/balance.ts` ganti seluruh fungsi `calcBalance`:

```ts
export function calcBalance(txs: Transaction[]): BalanceState {
  let totalIncome = 0
  let totalIuran = 0
  let totalExpense = 0
  let totalSavingsDeposit = 0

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
    allocatable: Math.max(0, totalIncome - totalIuran),
    balance: totalIncome - totalExpense - totalSavingsDeposit,
  }
}
```

- [ ] **Step 4: Jalankan test, pastikan lulus**

Run: `npx vitest run tests/finance/balance.test.ts`
Expected: PASS semua.

- [ ] **Step 5: Commit**

```bash
git add src/core/finance/types.ts src/core/finance/balance.ts tests/finance/balance.test.ts
git commit -m "feat: tambah tipe iuran dan dana bersih di balance"
```

---

### Task 2: Dana bersih menjadi dasar jatah

**Files:**
- Modify: `src/core/finance/allocation.ts:12-17`
- Modify: `src/core/finance/guards.ts:46-52`
- Modify: `src/core/finance/selectors.ts:20-22`, `src/core/finance/selectors.ts:87`
- Modify: `src/core/finance/sweep.ts:35-37`
- Test: `tests/finance/guards.test.ts`, `tests/finance/selectors.test.ts`, `tests/finance/sweep.test.ts`

**Interfaces:**
- Consumes: `calcBalance(...).allocatable` dari Task 1
- Produces: jatah bucket, sisa jatah guard, dan audit sweep memakai dana bersih; `iuran` masuk `periodTxs` dan `recentTxs`

- [ ] **Step 1: Tulis test yang gagal**

Tambahkan ke `tests/finance/guards.test.ts` di dalam `describe('guards (v2)')`:

```ts
  it('iuran tanpa bucket lolos walau jatah bucket tidak cukup', () => {
    const periodTxs = [tx('income', 100_000), tx('iuran', 90_000)]
    expect(validateTransaction(tx('iuran', 5_000), ctx(periodTxs))).toEqual({ ok: true })
  })

  it('iuran melebihi saldo -> ERR_SALDO_KURANG', () => {
    const result = validateTransaction(tx('iuran', 150_000), ctx([tx('income', 100_000)]))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.code).toBe('ERR_SALDO_KURANG')
  })

  it('expense memakai jatah dari dana bersih', () => {
    const periodTxs = [tx('income', 1_000_000), tx('iuran', 600_000)]
    // dana bersih 400rb, jatah needs 40% = 160rb
    expect(validateTransaction(tx('expense', 160_000, { bucketId: 'needs' }), ctx(periodTxs))).toEqual({ ok: true })
    const rejected = validateTransaction(tx('expense', 200_000, { bucketId: 'needs' }), ctx(periodTxs))
    expect(rejected.ok).toBe(false)
    if (!rejected.ok) expect(rejected.code).toBe('ERR_JATAH_HABIS')
  })
```

Tambahkan ke `tests/finance/selectors.test.ts`:

```ts
  it('jatah memakai dana bersih dan iuran masuk ledger utama', () => {
    const snap = computeSnapshot(baseInput([
      tx('income', 1_000_000, '2026-10-05'),
      tx('iuran', 500_000, '2026-10-06'),
    ]))
    expect(snap.balance.allocatable).toBe(500_000)
    expect(snap.buckets.find(item => item.bucket.id === 'needs')?.budgetAmount).toBe(200_000)
    expect(snap.periodTxs.some(item => item.type === 'iuran')).toBe(true)
    expect(snap.recentTxs.some(item => item.type === 'iuran')).toBe(true)
  })
```

Tambahkan ke `tests/finance/sweep.test.ts` di dalam `describe('createSweep')`:

```ts
    it('jatah audit memakai dana bersih', () => {
      const txs = [tx('income', { amount: 1_000_000 }), tx('iuran', { amount: 500_000, categoryId: 'cat-iuran' })]
      const sweep = createSweep('2026-10', txs, buckets, { id: 'sw-iuran', now: 1 })
      expect(sweep.perBucketDetail.find(item => item.bucketId === 'needs')?.jatah).toBe(200_000)
      expect(sweep.amount).toBe(500_000)
    })
```

- [ ] **Step 2: Jalankan test, pastikan gagal**

Run: `npx vitest run tests/finance/guards.test.ts tests/finance/selectors.test.ts tests/finance/sweep.test.ts`
Expected: FAIL pada jatah yang masih memakai `totalIncome` dan `iuran` yang belum masuk ledger.

- [ ] **Step 3: Implementasi minimal**

`src/core/finance/allocation.ts` ubah komentar dan nama parameter:

```ts
/** Hitung jatah nominal tiap bucket dari dana bersih periode */
export function calcBucketBudgets(buckets: Bucket[], allocatable: number): BucketBudgets {
  return Object.fromEntries(
    buckets.map(b => [b.id, roundAllocation(allocatable, b.allocPercent)]),
  )
}
```

`src/core/finance/guards.ts` ubah `bucketRemaining`:

```ts
function bucketRemaining(bucket: Bucket, ctx: GuardContext): number {
  const { allocatable } = calcBalance(ctx.periodTxs)
  const budgets = calcBucketBudgets(ctx.buckets, allocatable)
  const spent = calcBucketProgress(ctx.buckets, budgets, ctx.periodTxs)
    .find(p => p.bucket.id === bucket.id)?.spentAmount ?? 0
  return (budgets[bucket.id] ?? 0) - spent
}
```

`src/core/finance/selectors.ts` ubah daftar ledger utama:

```ts
const MAIN_LEDGER_TYPES = new Set<Transaction['type']>([
  'income', 'expense', 'iuran', 'savings_deposit',
])
```

dan baris jatah:

```ts
  const budgets = calcBucketBudgets(buckets, balance.allocatable)
```

`src/core/finance/sweep.ts` ubah:

```ts
  const { balance, allocatable } = calcBalance(periodTxs)
  const budgets = calcBucketBudgets(buckets, allocatable)
  const progress = calcBucketProgress(buckets, budgets, periodTxs)
```

- [ ] **Step 4: Jalankan test, pastikan lulus**

Run: `npx vitest run tests/finance/guards.test.ts tests/finance/selectors.test.ts tests/finance/sweep.test.ts tests/finance/allocation.test.ts`
Expected: PASS semua, termasuk test lama.

- [ ] **Step 5: Commit**

```bash
git add src/core/finance/allocation.ts src/core/finance/guards.ts src/core/finance/selectors.ts src/core/finance/sweep.ts tests/finance/guards.test.ts tests/finance/selectors.test.ts tests/finance/sweep.test.ts
git commit -m "feat: hitung jatah bucket dari dana bersih"
```

---

### Task 3: Analytics kategori memasukkan iuran

**Files:**
- Modify: `src/core/finance/analytics.ts:7-31`
- Test: `tests/finance/analytics.test.ts`

**Interfaces:**
- Consumes: `calcBalance` dengan `totalExpense` yang mencakup iuran
- Produces: `calcAnalytics` menjumlahkan `expense` dan `iuran`; `calcBucketAnalytics` hanya `expense` dan totalnya dari baris bucket saja

- [ ] **Step 1: Tulis test yang gagal**

Tambahkan ke `tests/finance/analytics.test.ts` dan ubah import:

```ts
import { calcAnalytics, calcBucketAnalytics } from '@/core/finance/analytics'
import { DEFAULT_BUCKETS, DEFAULT_CATEGORIES } from '@/core/db/repositories'

  it('menghitung iuran di kategori dan total belanja', () => {
    const result = calcAnalytics([
      tx({ type: 'income', amount: 1_000_000, categoryId: 'cat-gaji' }),
      tx({ amount: 100_000 }),
      tx({ type: 'iuran', amount: 50_000, categoryId: 'cat-iuran' }),
    ], DEFAULT_CATEGORIES)
    expect(result.expense).toBe(150_000)
    const iuran = result.categories.find(row => row.id === 'cat-iuran')
    expect(iuran?.name).toBe('Iuran / Cicilan')
    expect(iuran?.amount).toBe(50_000)
    expect(iuran?.percent).toBeCloseTo(33.333, 3)
    expect(result.categories.find(row => row.id === 'cat-makan')?.percent).toBeCloseTo(66.667, 3)
  })

  it('tidak memasukkan iuran ke grafik bucket', () => {
    const result = calcBucketAnalytics([
      tx({ amount: 100_000, bucketId: 'bucket-needs' }),
      tx({ type: 'iuran', amount: 50_000, categoryId: 'cat-iuran' }),
    ], DEFAULT_BUCKETS)
    expect(result.expense).toBe(100_000)
    expect(result.categories).toMatchObject([{ id: 'bucket-needs', amount: 100_000, percent: 100 }])
  })
```

- [ ] **Step 2: Jalankan test, pastikan gagal**

Run: `npx vitest run tests/finance/analytics.test.ts`
Expected: FAIL karena iuran belum dihitung di proyeksi kategori.

- [ ] **Step 3: Implementasi minimal**

Ganti isi `src/core/finance/analytics.ts`:

```ts
import type { Bucket, Category, Transaction } from './types'
import { calcBalance } from './balance'

export interface CategorySpending { id: string; name: string; color: string; amount: number; percent: number }

/** Pure projection of an already selected date range; never writes derived values. */
export function calcAnalytics(transactions: Transaction[], categories: Category[]) {
  return spendingProjection(transactions, categories, 'categoryId', 'Kategori tidak tersedia',
    new Set<Transaction['type']>(['expense', 'iuran']), false)
}

export function calcBucketAnalytics(transactions: Transaction[], buckets: Bucket[]) {
  return spendingProjection(transactions, buckets, 'bucketId', 'Bucket tidak tersedia',
    new Set<Transaction['type']>(['expense']), true)
}

function spendingProjection(
  transactions: Transaction[],
  groups: { id: string; name: string; color: string }[],
  groupKey: 'categoryId' | 'bucketId',
  fallback: string,
  types: ReadonlySet<Transaction['type']>,
  bucketOnly: boolean,
) {
  const balance = calcBalance(transactions)
  const definitions = new Map(groups.map(group => [group.id, group]))
  const amounts = new Map<string, number>()
  for (const transaction of transactions) {
    if (transaction.deleted || !types.has(transaction.type)) continue
    const amount = Math.max(0, transaction.amount - Math.max(0, transaction.refundedAmount ?? 0))
    if (amount > 0) {
      const id = transaction[groupKey] ?? 'unassigned'
      amounts.set(id, (amounts.get(id) ?? 0) + amount)
    }
  }
  const rowsTotal = [...amounts.values()].reduce((sum, amount) => sum + amount, 0)
  // Iuran sengaja tidak masuk donut bucket, jadi total dan persen bucket juga tidak menghitungnya.
  const expense = bucketOnly ? rowsTotal : balance.totalExpense
  const spending: CategorySpending[] = [...amounts].map(([id, amount]) => ({
    id, name: definitions.get(id)?.name ?? fallback, color: definitions.get(id)?.color ?? '#BCAE9A',
    amount, percent: expense ? amount / expense * 100 : 0,
  })).sort((a, b) => b.amount - a.amount || a.id.localeCompare(b.id))
  return { income: balance.totalIncome, expense, savingsDeposit: balance.totalSavingsDeposit, categories: spending }
}
```

- [ ] **Step 4: Jalankan test, pastikan lulus**

Run: `npx vitest run tests/finance/analytics.test.ts tests/finance/bucket-presentation.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/core/finance/analytics.ts tests/finance/analytics.test.ts
git commit -m "feat: hitung iuran di analytics kategori"
```

---

### Task 4: Kategori sistem iuran dan default kategori

**Files:**
- Modify: `src/core/db/repositories.ts:130-153`
- Modify: `src/core/finance/transaction-presentation.ts:3-10`
- Modify: `tests/db/category-actions.test.ts:42`, `tests/db/category-actions.test.ts:82`
- Modify: `tests/finance/repository.test.ts:142-148`
- Test: `tests/db/system-category.test.ts` (baru), `tests/finance/bucket-presentation.test.ts`

**Interfaces:**
- Consumes: `seedDefaultData`, `DEFAULT_CATEGORIES`
- Produces: kategori `cat-iuran` selalu ada; `defaultCategoryId(categories, 'iuran') === 'cat-iuran'`; tipe lain tidak memilih `cat-iuran`

- [ ] **Step 1: Tulis test yang gagal**

Buat `tests/db/system-category.test.ts`:

```ts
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
```

Tambahkan ke `tests/finance/bucket-presentation.test.ts` di test pertama:

```ts
    expect(defaultCategoryId(DEFAULT_CATEGORIES, 'iuran')).toBe('cat-iuran')
    expect(defaultCategoryId(DEFAULT_CATEGORIES, 'expense', 'cat-iuran')).toBe('cat-lain-exp')
```

Perbarui assert jumlah kategori yang sekarang bertambah satu:

```ts
// tests/db/category-actions.test.ts:42
    expect(await categoryRepo.getAll(db)).toHaveLength(16)
// tests/db/category-actions.test.ts:82
    expect(await categoryRepo.getAll(db)).toHaveLength(15)
```

Di `tests/finance/repository.test.ts` ganti test judul dan hitungan:

```ts
  it('15 kategori final: 11 expense + 4 income, ikon Lucide', async () => {
    const db = await openDatabase()
    await seedDefaultData(db)
    const cats = await categoryRepo.getAll(db)
    expect(cats).toHaveLength(15)
    expect(cats.filter(c => c.type === 'expense')).toHaveLength(11)
    expect(cats.filter(c => c.type === 'income')).toHaveLength(4)
    expect(cats.some(c => c.name === 'Tabungan')).toBe(true)
    expect(cats.some(c => c.name === 'Hadiah')).toBe(true)
    expect(cats.every(c => c.icon.length > 0 && c.color.startsWith('#'))).toBe(true)
  })
```

- [ ] **Step 2: Jalankan test, pastikan gagal**

Run: `npx vitest run tests/db/system-category.test.ts tests/finance/bucket-presentation.test.ts`
Expected: FAIL karena `cat-iuran` belum ada dan `defaultCategoryId` belum mengenal iuran.

- [ ] **Step 3: Implementasi minimal**

Di `src/core/db/repositories.ts` tambahkan entri sebelum `cat-gaji`:

```ts
  { id: 'cat-iuran',     name: 'Iuran / Cicilan', icon: 'shield',       color: '#DCE7EB', type: 'expense', isDefault: true },
```

Ganti `seedDefaultData`:

```ts
export async function seedDefaultData(db: MoneeDB): Promise<void> {
  const tx = db.transaction(['buckets', 'categories'], 'readwrite')
  const [buckets, categories] = await Promise.all([tx.objectStore('buckets').count(), tx.objectStore('categories').count()])
  if (!buckets) for (const bucket of DEFAULT_BUCKETS) await tx.objectStore('buckets').put(bucket)
  if (!categories) for (const category of DEFAULT_CATEGORIES) await tx.objectStore('categories').put(category)
  const categoriesStore = tx.objectStore('categories')
  if (!await categoriesStore.get('cat-iuran')) {
    await categoriesStore.put(DEFAULT_CATEGORIES.find(item => item.id === 'cat-iuran')!)
  }
  await tx.done
}
```

Di `src/core/finance/transaction-presentation.ts` ganti `defaultCategoryId`:

```ts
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
```

- [ ] **Step 4: Jalankan test, pastikan lulus**

Run: `npx vitest run tests/db/system-category.test.ts tests/finance/bucket-presentation.test.ts tests/db/session-store.test.ts tests/db/category-actions.test.ts tests/finance/repository.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/core/db/repositories.ts src/core/finance/transaction-presentation.ts tests/db/system-category.test.ts tests/finance/bucket-presentation.test.ts tests/db/category-actions.test.ts tests/finance/repository.test.ts
git commit -m "feat: seed kategori sistem iuran"
```

---

### Task 5: Presentasi transaksi iuran

**Files:**
- Modify: `src/core/finance/transaction-presentation.ts:12-21`
- Modify: `src/features/history/HistoryScreen.tsx:218`, `src/features/history/HistoryScreen.tsx:308`
- Modify: `src/features/onboarding/WelcomeDashboard.tsx:50-72`, `src/features/onboarding/WelcomeDashboard.tsx:288-289`
- Test: `tests/finance/bucket-presentation.test.ts`

**Interfaces:**
- Consumes: `Category` dan `cat-iuran` dari Task 4
- Produces: `transactionPresentation(transaction, buckets, categories)`

- [ ] **Step 1: Tulis test yang gagal**

Tambahkan ke `tests/finance/bucket-presentation.test.ts`:

```ts
  it('menampilkan iuran memakai nama dan ikon kategorinya', () => {
    const category = DEFAULT_CATEGORIES.find(item => item.id === 'cat-iuran')!
    const row = transactionPresentation({
      ...base, id: 'iuran', type: 'iuran', amount: 50_000, categoryId: 'cat-iuran',
    }, DEFAULT_BUCKETS, DEFAULT_CATEGORIES)
    expect(row).toEqual({ name: category.name, icon: category.icon, color: category.color })
  })
```

- [ ] **Step 2: Jalankan test, pastikan gagal**

Run: `npx vitest run tests/finance/bucket-presentation.test.ts`
Expected: FAIL karena `transactionPresentation` belum menerima kategori.

- [ ] **Step 3: Implementasi minimal**

Ganti fungsi di `src/core/finance/transaction-presentation.ts`:

```ts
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
```

Di `tests/finance/bucket-presentation.test.ts` ubah pemanggilan lama:

```ts
    expect(transactionPresentation(transactions[0]!, buckets, DEFAULT_CATEGORIES).name).toBe('Rumah')
```

Di `src/features/history/HistoryScreen.tsx`, tambahkan selector kategori di `HistoryScreen`:

```ts
  const categories = useMoneeStore(state => state.categories)
```

lalu ubah dua pemanggilan:

```ts
      const bucketName = transactionPresentation(transaction, buckets, categories).name
```

```ts
          const presentation = transactionPresentation(transaction, buckets, categories)
```

Di `src/features/onboarding/WelcomeDashboard.tsx`, ubah `RecentTransaction`:

```tsx
function RecentTransaction({ transaction, buckets, categories }: {
  transaction: NonNullable<ReturnType<typeof useMoneeStore.getState>['snapshot']>['recentTxs'][number]
  buckets: Bucket[]
  categories: Category[]
}) {
  const rupiah = useRupiah()
  const isIncome = transaction.type === 'income'
  const presentation = transactionPresentation(transaction, buckets, categories)
```

Tambahkan import tipe:

```ts
import type { Category } from '@/core/finance/types'
```

dan kirim prop di daftar:

```tsx
          {snapshot.recentTxs.map(transaction => <RecentTransaction key={transaction.id} transaction={transaction}
            buckets={buckets} categories={categories} />)}
```

- [ ] **Step 4: Jalankan test, pastikan lulus**

Run: `npx vitest run tests/finance/bucket-presentation.test.ts tests/ui/transaction-fuses.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/core/finance/transaction-presentation.ts src/features/history/HistoryScreen.tsx src/features/onboarding/WelcomeDashboard.tsx tests/finance/bucket-presentation.test.ts
git commit -m "feat: tampilkan label dan ikon iuran"
```

---

### Task 6: Validasi penyimpanan dan batas total aman

**Files:**
- Modify: `src/features/transactions/persistence.ts:19`, `src/features/transactions/persistence.ts:38-51`
- Modify: `src/core/finance/safe-totals.ts:16`
- Test: `tests/db/transaction-actions.test.ts`, `tests/finance/safe-totals.test.ts` (baru)

**Interfaces:**
- Consumes: `TxType` iuran, `cat-iuran`
- Produces: iuran tersimpan hanya dengan `cat-iuran` tanpa bucket; transaksi lain tidak boleh memakai `cat-iuran`

- [ ] **Step 1: Tulis test yang gagal**

Tambahkan ke `tests/db/transaction-actions.test.ts`:

```ts
it('menyimpan iuran tanpa bucket dan menolak bentuk iuran yang salah', async () => {
  const db = await openDatabase(); await seedDefaultData(db)
  await persistTransaction(db, income())
  const iuran: Transaction = { id: 'iuran', type: 'iuran', amount: 50_000, categoryId: 'cat-iuran', date: getToday(), createdAt: 2, updatedAt: 2 }
  await persistTransaction(db, iuran)
  expect(await db.get('transactions', 'iuran')).toMatchObject({ type: 'iuran', categoryId: 'cat-iuran', amount: 50_000 })
  await expect(persistTransaction(db, { ...iuran, id: 'iuran-bucket', bucketId: 'bucket-needs' }))
    .rejects.toThrow('ERR_TRANSACTION_INVALID')
  await expect(persistTransaction(db, { ...iuran, id: 'iuran-cat', categoryId: 'cat-makan' }))
    .rejects.toThrow('ERR_TRANSACTION_INVALID')
  await expect(persistTransaction(db, { id: 'expense-cat', type: 'expense', amount: 1_000,
    categoryId: 'cat-iuran', bucketId: 'bucket-needs', date: getToday(), createdAt: 3, updatedAt: 3 }))
    .rejects.toThrow('ERR_CATEGORY_INVALID')
})
```

Buat `tests/finance/safe-totals.test.ts`:

```ts
import { expect, it } from 'vitest'
import { hasSafeFinanceTotals } from '@/core/finance/safe-totals'

it('menghitung iuran pada akumulator pengeluaran', () => {
  const amount = Math.floor(Number.MAX_SAFE_INTEGER / 2) + 1
  const base = { type: 'iuran' as const, date: '2026-10-01', createdAt: 0, updatedAt: 0 }
  expect(hasSafeFinanceTotals([
    { ...base, id: 'one', amount },
    { ...base, id: 'two', amount },
  ], [])).toBe(false)
})
```

- [ ] **Step 2: Jalankan test, pastikan gagal**

Run: `npx vitest run tests/db/transaction-actions.test.ts tests/finance/safe-totals.test.ts`
Expected: FAIL karena tipe iuran ditolak persistence dan belum dihitung safe totals.

- [ ] **Step 3: Implementasi minimal**

Di `src/features/transactions/persistence.ts` ubah daftar tipe:

```ts
    if (!next.id.trim() || !['income', 'expense', 'iuran', 'savings_deposit', 'savings_expense'].includes(next.type)
```

Ganti blok validasi kategori di baris `if (next.type === 'savings_expense') { ... } else if (!next.categoryId ...)`. Biarkan sisanya (cek bucket income, cek cat-tabungan, cek setoran) apa adanya.

```ts
      if (next.type === 'savings_expense') {
        if (!next.note?.trim() || next.note.trim() === 'Darurat:') throw new Error('ERR_NOTE_REQUIRED — Catatan pengeluaran tabungan wajib diisi.')
        if (next.categoryId !== undefined || next.bucketId !== undefined) throw new Error('ERR_TRANSACTION_INVALID — Pengeluaran tabungan memakai sumber kompartemen.')
      } else if (next.type === 'iuran') {
        if (next.categoryId !== 'cat-iuran' || next.bucketId !== undefined || next.savingsSource !== undefined) {
          throw new Error('ERR_TRANSACTION_INVALID — Iuran memakai kategori Iuran / Cicilan tanpa bucket.')
        }
      } else if (!next.categoryId || next.categoryId === 'cat-iuran' || !categories.some(category => category.id === next.categoryId && category.type === (next.type === 'income' ? 'income' : 'expense'))) {
        throw new Error('ERR_CATEGORY_INVALID — Pilih kategori yang tersedia.')
      }
```

Catatan: `savings_deposit` tetap lolos blok `else if` karena `cat-tabungan` bertipe `expense`, lalu dicek ulang oleh aturan setoran di bawahnya.

Di `src/core/finance/safe-totals.ts` tambahkan setelah baris expense:

```ts
    if (item.type === 'iuran') spending += item.amount
```

- [ ] **Step 4: Jalankan test, pastikan lulus**

Run: `npx vitest run tests/db/transaction-actions.test.ts tests/finance/safe-totals.test.ts tests/db/backup.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/features/transactions/persistence.ts src/core/finance/safe-totals.ts tests/db/transaction-actions.test.ts tests/finance/safe-totals.test.ts
git commit -m "feat: validasi penyimpanan transaksi iuran"
```

---

### Task 7: Server menerima tipe iuran

**Files:**
- Modify: `server/accounts.ts:187`
- Test: `tests/server/accounts.test.ts`

**Interfaces:**
- Consumes: record transaksi dari klien
- Produces: sinkronisasi menerima `type: 'iuran'` tanpa field baru

- [ ] **Step 1: Tulis test yang gagal**

Tambahkan ke `tests/server/accounts.test.ts` di dalam `describe` utama:

```ts
  it('menerima transaksi iuran tanpa bucket', async () => {
    const boot = await worker.fetch(await request('/auth/bootstrap', { subject: 'person-one' }), env)
    const cookie = boot.headers.get('set-cookie')!.split(';')[0]!
    const push = await worker.fetch(await request('/api/sync', { method: 'POST', cookie, body: {
      changes: [{ opId: 'iuran-one', collection: 'transactions', id: 'tx-iuran', baseRevision: 0,
        record: { id: 'tx-iuran', type: 'iuran', amount: 50_000, date: '2026-10-24', categoryId: 'cat-iuran', createdAt: 1, updatedAt: 1 } }],
    } }), env)
    expect(push.status).toBe(200)
    expect(await push.json()).toMatchObject({ applied: ['iuran-one'] })
  })
```

- [ ] **Step 2: Jalankan test, pastikan gagal**

Run: `npx vitest run tests/server/accounts.test.ts`
Expected: FAIL karena `iuran` belum ada di daftar tipe yang valid.

- [ ] **Step 3: Implementasi minimal**

Di `server/accounts.ts` ubah:

```ts
      return ['income', 'expense', 'iuran', 'savings_deposit', 'savings_expense'].includes(String(record.type))
```

- [ ] **Step 4: Jalankan test, pastikan lulus**

Run: `npx vitest run tests/server/accounts.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/accounts.ts tests/server/accounts.test.ts
git commit -m "feat: izinkan tipe iuran di sinkronisasi server"
```

---

### Task 8: Validator backup menerima iuran

**Files:**
- Modify: `src/features/settings/backup.ts:90-102`
- Test: `tests/db/backup.test.ts`

**Interfaces:**
- Consumes: backup JSON dengan transaksi iuran
- Produces: iuran valid diimpor; iuran dengan bucket atau kategori lain ditolak

- [ ] **Step 1: Tulis test yang gagal**

Tambahkan ke `tests/db/backup.test.ts` di dalam `describe('backup import/export')`:

```ts
  it('memulihkan transaksi iuran dan menolak iuran yang memakai bucket', async () => {
    const db = await openDatabase()
    await db.put(STORES.transactions, { id: 'iuran', type: 'iuran', amount: 50_000, categoryId: 'cat-iuran', refundedAmount: 0, date: '2026-10-26', createdAt: 1, updatedAt: 1 })
    const contents = await exportBackup(db)
    await db.clear(STORES.transactions)
    await importBackup(db, contents)
    expect(await db.get(STORES.transactions, 'iuran')).toMatchObject({ type: 'iuran', categoryId: 'cat-iuran', amount: 50_000 })

    const envelope = JSON.parse(contents)
    envelope.stores.transactions.push({ id: 'bad-iuran', type: 'iuran', amount: 1_000, categoryId: 'cat-iuran', bucketId: 'bucket-needs', date: '2026-10-26', createdAt: 2, updatedAt: 2 })
    await expect(importBackup(db, JSON.stringify(envelope))).rejects.toBeInstanceOf(BackupError)
  })
```

- [ ] **Step 2: Jalankan test, pastikan gagal**

Run: `npx vitest run tests/db/backup.test.ts`
Expected: FAIL karena validator menolak tipe `iuran`.

- [ ] **Step 3: Implementasi minimal**

Di `src/features/settings/backup.ts` ubah daftar tipe:

```ts
    if (!isText(t?.id) || !['income', 'expense', 'iuran', 'savings_deposit', 'savings_expense'].includes(t.type)
```

Ubah validasi expense dan tambah validasi iuran:

```ts
    if (t.type === 'expense' && (!t.categoryId || t.categoryId === 'cat-tabungan' || t.categoryId === 'cat-iuran' || categoryById.get(t.categoryId)?.type !== 'expense' || bucketById.get(t.bucketId ?? '')?.isSavings !== false)) throw invalid('Kategori atau bucket pengeluaran tidak cocok.')
    if (t.type === 'iuran' && (t.categoryId !== 'cat-iuran' || t.bucketId !== undefined || (t.refundedAmount ?? 0) !== 0)) throw invalid('Transaksi iuran tidak cocok.')
```

- [ ] **Step 4: Jalankan test, pastikan lulus**

Run: `npx vitest run tests/db/backup.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/features/settings/backup.ts tests/db/backup.test.ts
git commit -m "feat: terima transaksi iuran di backup"
```

---

### Task 9: Pilihan iuran di form pengeluaran

**Files:**
- Modify: `src/features/transactions/QuickAddDialog.tsx:43-70`, `src/features/transactions/QuickAddDialog.tsx:94-111`, `src/features/transactions/QuickAddDialog.tsx:167-171`
- Modify: `src/features/transactions/quick-add.css`
- Test: `tests/ui/transaction-fuses.test.tsx`

**Interfaces:**
- Consumes: `cat-iuran`, `calcBalance(...).allocatable`, `validateTransaction`
- Produces: state `iuran` di form; transaksi `type: 'iuran'` tanpa `bucketId`

- [ ] **Step 1: Tulis test yang gagal**

Tambahkan ke `tests/ui/transaction-fuses.test.tsx`:

```tsx
it('mencatat iuran tanpa bucket dan mengecilkan dana bersih', async () => {
  render(<QuickAddDialog open onClose={() => {}} />)
  fireEvent.click(screen.getByRole('button', { name: 'Iuran / Cicilan' }))
  expect(screen.getByRole('button', { name: 'Iuran / Cicilan' })).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(screen.getByRole('button', { name: '10rb' }))
  fireEvent.click(screen.getByRole('button', { name: 'Simpan' }))
  await screen.findByRole('button', { name: 'Batal' }, { timeout: 5000 })
  const iuran = useMoneeStore.getState().transactions.find(item => item.type === 'iuran' && !item.deleted)!
  expect(iuran.bucketId).toBeUndefined()
  expect(iuran.categoryId).toBe('cat-iuran')
  expect(useMoneeStore.getState().snapshot?.balance.allocatable).toBe(990_000)
})
```

- [ ] **Step 2: Jalankan test, pastikan gagal**

Run: `npx vitest run tests/ui/transaction-fuses.test.tsx`
Expected: FAIL karena kartu iuran belum ada.

- [ ] **Step 3: Implementasi minimal**

Di `src/features/transactions/QuickAddDialog.tsx`, tambahkan state setelah `bucketId`:

```ts
  const [iuran, setIuran] = useState(false)
```

Tambahkan kategori iuran setelah `buckets`:

```ts
  const iuranCategory = categories.find(item => item.id === 'cat-iuran')
```

Ubah dasar progress di baris 57:

```ts
  const progress = calcBucketProgress(buckets, calcBucketBudgets(buckets, calcBalance(periodTxs).allocatable), periodTxs)
```

Ubah `savingsDeposit` dan `selectedCategoryId`:

```ts
  const savingsDeposit = !iuran && kind === 'expense' && availableBuckets.find(bucket => bucket.id === selectedBucketId)?.isSavings === true
  const selectedCategoryId = iuran ? 'cat-iuran' : defaultCategoryId(categories, savingsDeposit ? 'savings_deposit' : kind)
```

Ubah `switchKind`:

```ts
  function switchKind(value: string) {
    const next: TransactionKind = value === 'Pemasukan' ? 'income' : 'expense'
    setKind(next)
    if (next === 'income') setIuran(false)
    setError('')
  }
```

Di `prepare`, ubah cek bucket dan bentuk transaksi:

```ts
      if (kind === 'expense' && !iuran && !bucket) {
        setError('ERR_BUCKET_INVALID — Pilih bucket pengeluaran.')
        return false
      }
      const now = Date.now()
      const transaction: Transaction = {
        id: crypto.randomUUID(),
        type: iuran ? 'iuran' : savingsDeposit ? 'savings_deposit' : kind,
        amount: amountValue,
        date,
        categoryId: selectedCategoryId,
        ...(kind === 'expense' && !iuran && bucket ? { bucketId: bucket.id } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
        refundedAmount: 0,
        deleted: false,
        createdAt: now,
        updatedAt: now,
      }
```

Di bagian render, biarkan grup bucket lama dan tambahkan kartu khusus setelah grup. Kartu disembunyikan saat pilihan berubah menjadi setoran tabungan (`savingsDeposit`), sesuai spec. Grup terpisah dipakai supaya test lama yang menghitung 5 tombol di grup Bucket tetap valid.

```tsx
      {kind === 'expense' && <div className="quick-add-buckets" role="group" aria-label="Bucket">{availableBuckets.map(bucket => {
        const item = progress.find(item => item.bucket.id === bucket.id)
        const full = !bucket.allowOverbudget && (item?.remaining ?? 0) <= 0
        return <button type="button" key={bucket.id} disabled={full} aria-label={`${bucket.name}${full ? ' - penuh' : ''}`} aria-pressed={!iuran && selectedBucketId === bucket.id} onClick={() => { setBucketId(bucket.id); setIuran(false); setError('') }}><span className="quick-bucket-title"><CategoryIcon name={bucket.icon} size={18} />{bucket.name}{full ? ' - penuh' : ''}</span><progress aria-hidden="true" max="100" value={item?.progressPct ?? 0} /></button>
      })}</div>}
      {kind === 'expense' && !savingsDeposit && <div className="quick-add-special" role="group" aria-label="Pengeluaran khusus">
        <button type="button" aria-label={iuranCategory?.name ?? 'Iuran / Cicilan'} aria-pressed={iuran}
          onClick={() => { setIuran(true); setBucketId(''); setError('') }}>
          <span className="quick-bucket-title"><CategoryIcon name={iuranCategory?.icon ?? 'shield'} size={18} />{iuranCategory?.name ?? 'Iuran / Cicilan'}</span>
        </button>
      </div>}
```

Tambahkan gaya kartu iuran di `src/features/transactions/quick-add.css`:

```css
.quick-add-special { display:grid; gap:8px; }
.quick-add-special::before { content:'Pengeluaran khusus'; font-size:13px; font-weight:800; }
.quick-add-special button { display:grid; align-content:space-between; min-height:44px; min-width:0; padding:10px 12px; text-align:left; font-size:13px; border:1px solid var(--border-soft); background:var(--surface); border-radius:16px; color:inherit; cursor:pointer; }
.quick-add-special button[aria-pressed=true] { border-color:var(--accent); background:var(--accent-soft); color:var(--accent-ink); }
```

- [ ] **Step 4: Jalankan test, pastikan lulus**

Run: `npx vitest run tests/ui/transaction-fuses.test.tsx tests/ui/ocr.test.tsx`
Expected: PASS, termasuk test lama yang mengharapkan tepat 5 tombol di grup Bucket.

- [ ] **Step 5: Commit**

```bash
git add src/features/transactions/QuickAddDialog.tsx src/features/transactions/quick-add.css tests/ui/transaction-fuses.test.tsx
git commit -m "feat: pilihan iuran di form pengeluaran"
```

---

### Task 10: Riwayat, filter, dan edit iuran

**Files:**
- Modify: `src/features/history/HistoryScreen.tsx:55-60`, `src/features/history/HistoryScreen.tsx:70-118`, `src/features/history/HistoryScreen.tsx:145-170`, `src/features/history/HistoryScreen.tsx:210-212`, `src/features/history/HistoryScreen.tsx:287-291`
- Test: `tests/ui/transaction-fuses.test.tsx`

**Interfaces:**
- Consumes: `transactionPresentation` dengan kategori dari Task 5
- Produces: label iuran, filter `iuran`, edit hanya nominal/tanggal/catatan

- [ ] **Step 1: Tulis test yang gagal**

Tambahkan ke `tests/ui/transaction-fuses.test.tsx`:

```tsx
it('memfilter iuran dan membatasi edit ke nominal, tanggal, dan catatan', async () => {
  await useMoneeStore.getState().addTransaction({ id: 'iuran', type: 'iuran', amount: 50_000, categoryId: 'cat-iuran', date: getToday(), createdAt: 2, updatedAt: 2 })
  render(<HistoryScreen />)
  fireEvent.click(screen.getByText('Filter transaksi'))
  fireEvent.change(screen.getByLabelText('Filter bucket'), { target: { value: 'iuran' } })
  expect(screen.getByRole('button', { name: /^Iuran \/ Cicilan/ })).toBeVisible()
  expect(screen.queryByRole('button', { name: /^Pemasukan/ })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: /^Iuran \/ Cicilan/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Edit transaksi' }))
  expect(screen.queryByLabelText('Jenis')).not.toBeInTheDocument()
  expect(screen.queryByLabelText('Bucket')).not.toBeInTheDocument()
})
```

- [ ] **Step 2: Jalankan test, pastikan gagal**

Run: `npx vitest run tests/ui/transaction-fuses.test.tsx`
Expected: FAIL karena filter dan edit belum mengenal iuran.

- [ ] **Step 3: Implementasi minimal**

Di `src/features/history/HistoryScreen.tsx` biarkan `typeLabel` apa adanya untuk tipe lama. Nama kategori iuran harus mengikuti hasil rename, jadi tampilkan terpisah.

Di `TransactionDetail`, setelah `currentBucket`:

```ts
  const iuranName = categories.find(item => item.id === 'cat-iuran')?.name ?? 'Iuran / Cicilan'
```

Lalu ubah baris `<dd>{typeLabel(current.type)}</dd>`:

```tsx
        <div><dt>Jenis</dt><dd>{current.type === 'iuran' ? iuranName : typeLabel(current.type)}</dd></div>
```

Ubah state tipe di `TransactionDetail`:

```ts
  const [type, setType] = useState<Transaction['type']>(transaction.type)
```

Ubah kategori dan bucket terpilih:

```ts
  const selectableCategoryId = type === 'iuran' ? 'cat-iuran' : defaultCategoryId(categories, type, current.categoryId)
  const selectableBucketId = type === 'iuran' ? undefined : type === 'savings_deposit' ? buckets.find(item => item.isSavings)?.id
    : editableBuckets.some(item => item.id === bucketId) ? bucketId : editableBuckets[0]?.id
```

Ganti `saveEdit`:

```ts
  async function saveEdit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const amountValue = Number(amount)
    if (!Number.isSafeInteger(amountValue) || amountValue <= 0) { setError('ERR_AMOUNT_INVALID — Nominal harus lebih dari 0 rupiah utuh.'); return }
    if (type === 'expense' && amountValue < (current.refundedAmount ?? 0)) {
      setError(`ERR_REFUND_INVALID — Nominal minimal ${rupiah(current.refundedAmount ?? 0)} karena refund sudah tercatat.`); return
    }
    if (type !== 'iuran') {
      const selectedCategory = categories.find(item => item.id === selectableCategoryId)
      const selectedBucket = buckets.find(item => item.id === selectableBucketId)
      if (!selectedCategory || (type === 'expense' && (!selectedBucket || selectedBucket.isSavings))) {
        setError('Pilih bucket yang tersedia.'); return
      }
    }
    if (!date || date > getToday()) { setError('ERR_DATE_INVALID — Tanggal transaksi tidak boleh di masa depan.'); return }
    const updated: Transaction = { ...current, type, amount: amountValue, date, updatedAt: Date.now() }
    if (type === 'iuran') {
      updated.categoryId = 'cat-iuran'
      delete updated.bucketId
    } else {
      updated.categoryId = selectableCategoryId
      if (type === 'income') delete updated.bucketId
      else if (selectableBucketId) updated.bucketId = selectableBucketId
    }
    delete updated.savingsSource
    updated.refundedAmount = type === 'expense' ? current.refundedAmount ?? 0 : 0
    if (note.trim()) updated.note = note.trim()
    else delete updated.note
    const savingsAfterEdit = calcSavingsState(sweeps, transactions.map(item => item.id === current.id ? updated : item))
    if (savingsAfterEdit.sisaBalance < 0 || savingsAfterEdit.allocationBalance < 0) {
      setError('ERR_KOMPARTEMEN_KURANG — Koreksi ini membuat saldo kompartemen tabungan negatif.'); return
    }
    setBusy(true); setError('')
    try {
      await updateTransaction(updated, current)
      setCurrent(updated); setMode('view')
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Transaksi belum tersimpan.') }
    finally { setBusy(false) }
  }
```

Ubah tombol edit:

```tsx
        <Button variant="secondary" onClick={() => { setAmount(String(current.amount)); setType(current.type); setDate(current.date); setBucketId(current.bucketId ?? ''); setNote(current.note ?? ''); setMode('edit'); setError('') }}>Edit transaksi</Button>
```

Sembunyikan pilihan tipe dan bucket untuk iuran:

```tsx
      {type !== 'iuran' && <label htmlFor="history-edit-type">Jenis<select id="history-edit-type" value={type} disabled={busy} onChange={event => { setType(event.target.value as typeof type); setError('') }}>
        <option value="income">Pemasukan</option><option value="expense">Pengeluaran</option><option value="savings_deposit">Setoran tabungan</option>
      </select></label>}
```

```tsx
      {type !== 'income' && type !== 'iuran' && <label htmlFor="history-edit-bucket">Bucket<select id="history-edit-bucket" value={selectableBucketId} disabled={busy || type === 'savings_deposit'} onChange={event => setBucketId(event.target.value)}>
        {type === 'savings_deposit' ? buckets.filter(item => item.isSavings).map(item => <option key={item.id} value={item.id}>{item.name}</option>) : editableBuckets.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>}
```

Ubah filter bucket sesuai spec: opsi khusus iuran di samping bucket, dan filter bucket biasa tidak menampilkan iuran.

```ts
    if (bucketFilter === 'iuran') {
      if (transaction.type !== 'iuran') return false
    } else if (bucketFilter !== 'all' && transaction.bucketId !== bucketFilter) return false
```

Tambahkan opsi filter:

```tsx
          <option value="all">Semua bucket</option>
          <option value="iuran">Iuran / Cicilan</option>
```

- [ ] **Step 4: Jalankan test, pastikan lulus**

Run: `npx vitest run tests/ui/transaction-fuses.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/features/history/HistoryScreen.tsx tests/ui/transaction-fuses.test.tsx
git commit -m "feat: filter dan edit riwayat iuran"
```

---

### Task 11: Pengaturan nama dan ikon iuran

**Files:**
- Create: `src/features/settings/IuranSettingsSheet.tsx`
- Modify: `src/features/settings/SettingsScreen.tsx:19`, `src/features/settings/SettingsScreen.tsx:41`, `src/features/settings/SettingsScreen.tsx:79-89`, `src/features/settings/SettingsScreen.tsx:128-130`
- Test: `tests/ui/settings.test.tsx`

**Interfaces:**
- Consumes: `useMoneeStore().saveCategory(category, expected)`
- Produces: sheet nama + ikon, tanpa hapus; warna dan tipe tetap

- [ ] **Step 1: Tulis test yang gagal**

Tambahkan ke `tests/ui/settings.test.tsx` di dalam `describe('settings screen')`:

```tsx
  it('mengubah nama dan ikon iuran tanpa menyediakan hapus', async () => {
    render(<SettingsScreen />)
    fireEvent.click(row(/^Iuran \/ Cicilan/))
    const dialog = await screen.findByRole('dialog', { name: 'Iuran / Cicilan' })
    expect(within(dialog).queryByRole('button', { name: /hapus/i })).not.toBeInTheDocument()
    fireEvent.change(within(dialog).getByLabelText('Nama iuran'), { target: { value: 'Arisan' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Simpan iuran' }))
    await waitFor(() => expect(useMoneeStore.getState().categories.find(item => item.id === 'cat-iuran')?.name).toBe('Arisan'))
    expect(row(/^Arisan/)).toBeInTheDocument()
  })
```

- [ ] **Step 2: Jalankan test, pastikan gagal**

Run: `npx vitest run tests/ui/settings.test.tsx`
Expected: FAIL karena baris pengaturan iuran belum ada.

- [ ] **Step 3: Implementasi minimal**

Buat `src/features/settings/IuranSettingsSheet.tsx`:

```tsx
import { useId, useState } from 'react'
import { Button, TextField } from '@/components/ui/controls'
import { Dialog } from '@/components/ui/Dialog'
import { InlineError } from '@/components/ui/feedback'
import { CATEGORY_ICONS } from '@/core/finance/category-options'
import { useMoneeStore } from '@/store'

export function IuranSettingsSheet({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const formId = useId()
  const category = useMoneeStore(state => state.categories.find(item => item.id === 'cat-iuran'))
  const [expected] = useState(() => category)
  const [name, setName] = useState(category?.name ?? 'Iuran / Cicilan')
  const [icon, setIcon] = useState(category?.icon ?? 'shield')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !category) return
    setBusy(true); setError('')
    try {
      await useMoneeStore.getState().saveCategory({
        ...category, name: name.trim(), icon, color: '#DCE7EB', type: 'expense', isDefault: true,
      }, expected)
      onSaved()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Iuran belum tersimpan. Coba lagi, ya.')
    } finally { setBusy(false) }
  }

  return <Dialog open sheet title={category?.name ?? 'Iuran / Cicilan'} onClose={() => { if (!busy) onClose() }}
    footer={<Button type="submit" form={formId} loading={busy} disabled={!name.trim()}>Simpan iuran</Button>}>
    <form id={formId} className="settings-form" onSubmit={event => { void save(event) }}>
      <p className="ui-helper">Iuran dipotong dari dana bersih dan tidak memakai jatah bucket. Nama dan ikon boleh diubah. Warna #DCE7EB dan tipe pengeluaran tetap, dan kategori ini tidak bisa dihapus.</p>
      <TextField label="Nama iuran" value={name} maxLength={32} required disabled={busy}
        onChange={event => { setName(event.target.value); setError('') }} />
      <label htmlFor="iuran-icon">Ikon iuran<select id="iuran-icon" value={icon} disabled={busy}
        onChange={event => { setIcon(event.target.value); setError('') }}>
        {CATEGORY_ICONS.map(item => <option key={item} value={item}>{item.split('-').join(' ')}</option>)}
      </select></label>
      {error && <InlineError>{error}</InlineError>}
    </form>
  </Dialog>
}
```

Di `src/features/settings/SettingsScreen.tsx` tambahkan import:

```ts
import { IuranSettingsSheet } from '@/features/settings/IuranSettingsSheet'
```

Tambahkan `'iuran'` ke tipe `Sheet`:

```ts
type Sheet = 'name' | 'mascot' | 'currency' | 'allocation' | 'buckets' | 'period' | 'recurring' | 'iuran' | 'pin' | 'account-pin' | 'legacy' | 'about' | 'backup-export' | 'backup-import' | 'delete-all' | 'voice' | null
```

Tambahkan selector nama iuran setelah `buckets`:

```ts
  const iuranName = useMoneeStore(state => state.categories.find(item => item.id === 'cat-iuran')?.name ?? 'Iuran / Cicilan')
```

Tambahkan baris di grup "Uang & Bucket" setelah "Kelola Bucket":

```tsx
      <SettingRow icon={Banknote} tone="gold" label={iuranName} value="Nama & ikon" onClick={() => setSheet('iuran')} />
```

Render sheet:

```tsx
    {sheet === 'iuran' && <IuranSettingsSheet onClose={() => setSheet(null)}
      onSaved={() => saved('Iuran diperbarui.')} />}
```

- [ ] **Step 4: Jalankan test, pastikan lulus**

Run: `npx vitest run tests/ui/settings.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/features/settings/IuranSettingsSheet.tsx src/features/settings/SettingsScreen.tsx tests/ui/settings.test.tsx
git commit -m "feat: pengaturan nama dan ikon iuran"
```

---

### Task 12: Tes integrasi data iuran

**Files:**
- Create: `tests/db/iuran-flow.test.ts`

**Interfaces:**
- Consumes: `persistTransaction`, `calcBalance`, `seedDefaultData`, `categoryRepo`, `deleteCategory`, `exportBackup`, `importBackup`, `getConfiguredPeriod`
- Produces: bukti simpan, edit, hapus, rename, seed, backup lama, dan periode terkunci berjalan di database nyata

- [ ] **Step 1: Tulis test integrasi**

Buat `tests/db/iuran-flow.test.ts`:

```ts
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { webcrypto } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openDatabase, resetDbSingleton } from '@/core/db/migrations'
import { seedDefaultData } from '@/core/db/repositories'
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
```

- [ ] **Step 2: Jalankan test, pastikan lulus**

Run: `npx vitest run tests/db/iuran-flow.test.ts`
Expected: PASS. Kalau ada yang gagal, perbaiki implementasi task sebelumnya, bukan melemahkan test.

- [ ] **Step 3: Commit**

```bash
git add tests/db/iuran-flow.test.ts
git commit -m "test: integrasi data iuran"
```

---

### Task 13: Dokumentasi dan verifikasi penuh

**Files:**
- Modify: `docs/08-data-model.md`
- Modify: `docs/02-ia-user-flow.md`
- Modify: `docs/03-ux-interaction.md`
- Modify: `docs/task.md`
- Modify: `LOCAL_REPORT.md`

**Interfaces:**
- Consumes: seluruh implementasi Task 1 sampai 12
- Produces: dokumentasi konsisten dan bukti verifikasi

- [ ] **Step 1: Perbarui `docs/08-data-model.md`**

Tambahkan istilah di tabel §0:

```md
| **Iuran** | Pengeluaran wajib tanpa bucket yang mengurangi dana bersih dan jatah bucket | Bukan bucket, bukan tabungan |
| **Dana bersih** | `income(P) - iuran(P)` | Bukan saldo |
```

Ganti rumus §2:

```md
income(P)     = Σ income.amount
iuran(P)      = Σ iuran.amount
expense(P)    = Σ (expense.amount − refundedAmount) + iuran(P)
deposit(P)    = Σ savings_deposit.amount
saldo(P)      = income(P) − expense(P) − deposit(P)
danaBersih(P) = max(0, income(P) − iuran(P))
```

Di §3 ganti dasar jatah:

```md
jatah(b) = floor((b.allocPercent × danaBersih(P) / 100) / 100) × 100
```

Tambahkan baris tabel validasi:

```md
| `iuran` | tidak dicek | `amount ≤ saldo(P)` | saldo turun, total iuran naik, jatah semua bucket turun |
```

Di §7 tambahkan:

```md
- `iuran` tidak punya refund. Koreksi memakai edit nominal, tanggal, atau catatan, atau soft delete.
```

Di §12 tambahkan butir:

```md
19. Iuran 500rb dari income 10jt → dana bersih 9,5jt, jatah 40% = 3,8jt.
20. Iuran tidak pernah gagal `ERR_JATAH_HABIS`, tetapi tetap gagal `ERR_SALDO_KURANG`.
21. Analytics kategori mencakup iuran; analytics bucket tidak.
```

- [ ] **Step 2: Perbarui `docs/02-ia-user-flow.md` dan `docs/03-ux-interaction.md`**

Tambahkan satu alur singkat di bagian transaksi:

```md
- Pengeluaran iuran / cicilan: pilih kartu Iuran / Cicilan di form pengeluaran. Tidak ada pilihan bucket, tidak ada jatah. Simpan mengurangi saldo, total Belanja, dan jatah semua bucket. Kategori bisa diganti nama dan ikon di Atur.
```

- [ ] **Step 3: Perbarui `docs/task.md`**

Tambahkan di daftar implementasi saat ini:

```md
- Iuran / Cicilan tersedia sebagai pengeluaran tanpa bucket. Nominalnya mengurangi dana bersih dan jatah bucket, masuk total Belanja dan kategori, serta bisa diganti nama dan ikon dari Atur.
```

- [ ] **Step 4: Jalankan verifikasi penuh**

Run:

```bash
npm test
npm run typecheck
npm run lint
npm run build
```

Expected: semua lulus tanpa error baru.

- [ ] **Step 5: Catat bukti di `LOCAL_REPORT.md`**

Tambahkan satu baris hasil perintah dan sisa risiko:

```md
- 2026-12-01: `npm test`, `npm run typecheck`, `npm run lint`, `npm run build` lulus setelah fitur iuran. Risiko tersisa: klien lama yang belum memperbarui cache membaca iuran sebagai transaksi tak dikenal sampai PWA diperbarui.
```

- [ ] **Step 6: Commit**

```bash
git add docs/08-data-model.md docs/02-ia-user-flow.md docs/03-ux-interaction.md docs/task.md LOCAL_REPORT.md
git commit -m "docs: catat aturan dan verifikasi fitur iuran"
```

---

## Catatan eksekusi

- Deploy server (`server/accounts.ts`) lebih dulu daripada klien agar sinkronisasi iuran tidak ditolak.
- Jangan mengubah `DB_VERSION` atau membuat store baru.
- Jangan menambahkan refund, template berulang, atau pencatatan iuran lewat suara/struk.
- Kalau test lama gagal karena bentuk `BalanceState` berubah, perbarui ekspektasi field baru, jangan menghapus field.
