import type { DebtCapacity, DebtFundingSplit, DebtSource } from '@/core/finance/types'

export const DEBT_SOURCE_ORDER: DebtSource[] = ['debt_fund', 'main', 'sisa', 'allocation']

export function sourceCapacityValue(source: DebtSource, capacity: DebtCapacity): number {
  if (source === 'debt_fund') return capacity.debtFundBalance
  if (source === 'main') return capacity.maxFromMain
  if (source === 'sisa') return capacity.maxFromSisa
  return capacity.maxFromAllocation
}

export function buildAutoSplits(totalAmount: number, capacity: DebtCapacity): Record<DebtSource, string> {
  const result: Record<DebtSource, string> = {
    debt_fund: '',
    main: '',
    sisa: '',
    allocation: '',
  }
  let remaining = Math.max(0, Math.floor(totalAmount))
  for (const src of DEBT_SOURCE_ORDER) {
    if (remaining <= 0) break
    const avail = sourceCapacityValue(src, capacity)
    if (avail <= 0) continue
    const take = Math.min(avail, remaining)
    result[src] = String(take)
    remaining -= take
  }
  return result
}

export function parseSplitRecord(splitAmounts: Record<DebtSource, string>): DebtFundingSplit[] {
  const splits: DebtFundingSplit[] = []
  for (const src of DEBT_SOURCE_ORDER) {
    const num = Number(splitAmounts[src])
    if (Number.isSafeInteger(num) && num > 0) {
      splits.push({ source: src, amount: num })
    }
  }
  return splits
}
