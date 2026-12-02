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
