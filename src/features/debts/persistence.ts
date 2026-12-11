import type { MoneeDB } from '@/core/db/migrations'
import type {
  DateStr, Debt, DebtDirection, DebtFundingSplit, DebtPayment, DebtSource, Id, Rupiah, SavingsSource, Transaction,
} from '@/core/finance/types'
import { calcDebtCapacity, calcDebtFundBalance, calcDebtProgress } from '@/core/finance/debts'
import { formatRupiah } from '@/core/finance/currency'
import { validateTransaction } from '@/core/finance/guards'
import { getToday, isInPeriod, isValidDateStr } from '@/core/finance/period'
import { getConfiguredPeriod } from '@/core/finance/period-config'
import { isPeriodLocked } from '@/core/finance/period-lock'
import { hasSafeFinanceTotals } from '@/core/finance/safe-totals'
import { calcSavingsState } from '@/core/finance/savings'

const VALID_DEBT_SOURCES = new Set<DebtSource>(['debt_fund', 'main', 'sisa', 'allocation'])

export interface CreateDebtInput {
  direction: DebtDirection
  personName: string
  whatsapp?: string
  amount: Rupiah
  date: DateStr
  dueDate?: DateStr
  note?: string
  affectBalance: boolean
  source?: DebtSource
  splits?: DebtFundingSplit[]
}

export interface RecordDebtPaymentInput {
  debtId: Id
  amount: Rupiah
  date: DateStr
  note?: string
  affectBalance: boolean
  source?: DebtSource
  splits?: DebtFundingSplit[]
}

export interface TransferDebtFundInput {
  amount: Rupiah
  date: DateStr
  target: 'main' | SavingsSource
  note?: string
}

export interface UpdateDebtMetaInput {
  debtId: Id
  personName: string
  whatsapp?: string
  dueDate?: DateStr
  note?: string
}

function normalizeOptionalText(value?: string, max = 200): string | undefined {
  const trimmed = value?.trim()
  if (!trimmed) return undefined
  return trimmed.slice(0, max)
}

function toSavingsSource(source?: DebtSource): SavingsSource | undefined {
  return source === 'sisa' || source === 'allocation' ? source : undefined
}

function assertValidSource(source?: DebtSource, fallback: DebtSource = 'main'): DebtSource {
  const resolved = source ?? fallback
  if (!VALID_DEBT_SOURCES.has(resolved)) {
    throw new Error('ERR_DEBT_INVALID — Sumber dana tidak valid.')
  }
  return resolved
}

function normalizeSplits(
  totalAmount: Rupiah,
  source: DebtSource | undefined,
  splits: DebtFundingSplit[] | undefined,
  fallbackSource: DebtSource,
): DebtFundingSplit[] {
  if (!splits || splits.length === 0) {
    return [{ source: assertValidSource(source, fallbackSource), amount: totalAmount }]
  }
  const merged = new Map<DebtSource, number>()
  let sum = 0
  for (const leg of splits) {
    const validSource = assertValidSource(leg.source)
    if (!Number.isSafeInteger(leg.amount) || leg.amount <= 0) {
      throw new Error('ERR_AMOUNT_INVALID — Setiap rincian sumber dana harus lebih dari 0.')
    }
    merged.set(validSource, (merged.get(validSource) ?? 0) + leg.amount)
    sum += leg.amount
  }
  if (sum !== totalAmount) {
    throw new Error('ERR_AMOUNT_INVALID — Total rincian sumber dana harus sama dengan nominal.')
  }
  return [...merged.entries()].map(([src, amt]) => ({ source: src, amount: amt }))
}

function buildInitialNote(direction: DebtDirection, personName: string, note?: string): string {
  const base = direction === 'payable' ? `Hutang dari ${personName}` : `Piutang ke ${personName}`
  return note ? `${base} · ${note}` : base
}

function buildPaymentNote(direction: DebtDirection, personName: string, note?: string): string {
  const base = direction === 'payable' ? `Bayar hutang ke ${personName}` : `Terima piutang dari ${personName}`
  return note ? `${base} · ${note}` : base
}

function buildTransferNote(target: 'main' | SavingsSource, note?: string): string {
  const base = target === 'main'
    ? 'Alokasi Kas Hutang ke Dana Utama'
    : target === 'sisa'
      ? 'Alokasi Kas Hutang ke Tabungan Sisa'
      : 'Alokasi Kas Hutang ke Tabungan Rencana'
  return note ? `${base} · ${note}` : base
}

export async function createDebt(
  db: MoneeDB,
  input: CreateDebtInput,
): Promise<{ debt: Debt; transaction?: Transaction; transactions: Transaction[] }> {
  const personName = input.personName.trim()
  if (!personName || personName.length > 60) {
    throw new Error('ERR_DEBT_INVALID — Nama orang wajib diisi (maks. 60 karakter).')
  }
  if (input.direction !== 'payable' && input.direction !== 'receivable') {
    throw new Error('ERR_DEBT_INVALID — Pilih jenis hutang atau piutang.')
  }
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) {
    throw new Error('ERR_AMOUNT_INVALID — Nominal harus rupiah utuh lebih dari 0.')
  }
  if (!isValidDateStr(input.date) || input.date > getToday()) {
    throw new Error('ERR_DATE_INVALID — Tanggal tidak valid.')
  }
  if (input.dueDate && !isValidDateStr(input.dueDate)) {
    throw new Error('ERR_DATE_INVALID — Tanggal jatuh tempo tidak valid.')
  }

  const whatsapp = normalizeOptionalText(input.whatsapp, 32)
  const note = normalizeOptionalText(input.note, 200)
  const fallbackSource: DebtSource = 'main'
  const splits = input.affectBalance
    ? normalizeSplits(input.amount, input.source, input.splits, fallbackSource)
    : undefined
  const primarySource = splits?.[0]?.source

  const tx = db.transaction(['profile', 'buckets', 'transactions', 'monthSweeps', 'debts'], 'readwrite')
  try {
    const [profile, buckets, transactions, sweeps] = await Promise.all([
      tx.objectStore('profile').get('profile'),
      tx.objectStore('buckets').getAll(),
      tx.objectStore('transactions').getAll(),
      tx.objectStore('monthSweeps').getAll(),
    ])

    const now = Date.now()
    const debtId = crypto.randomUUID()
    const createdTxs: Transaction[] = []

    if (input.affectBalance && splits) {
      const period = getConfiguredPeriod(input.date, profile?.periodStartDay ?? 1, profile?.periodChanges)
      const touchesMain = splits.some(leg => leg.source === 'main')
      if (touchesMain && isPeriodLocked(period.key, sweeps)) {
        throw new Error('ERR_PERIODE_TERKUNCI — Periode ini sudah ditutup.')
      }

      const isOutflow = input.direction === 'receivable'
      const periodTxs = transactions.filter(item => isInPeriod(item.date, period))
      const savings = calcSavingsState(sweeps, transactions)
      const kasBalance = calcDebtFundBalance(transactions)

      if (isOutflow) {
        const capacity = calcDebtCapacity({
          periodTxs,
          buckets,
          savings,
          kasBalance,
          protectedBucketIds: profile?.debtProtectedBucketIds,
        })
        for (const leg of splits) {
          if (leg.source === 'debt_fund' && leg.amount > capacity.debtFundBalance) {
            throw new Error(`ERR_KOMPARTEMEN_KURANG — Saldo Kas Hutang tidak cukup (tersedia ${formatRupiah(capacity.debtFundBalance)}).`)
          }
          if (leg.source === 'main') {
            if (leg.amount > capacity.mainBalance) {
              throw new Error(`ERR_SALDO_KURANG — Dana Utama tidak cukup (tersedia ${formatRupiah(capacity.mainBalance)}).`)
            }
            if (leg.amount > capacity.maxFromMain) {
              const names = capacity.protectedBucketNames.join(', ')
              throw new Error(
                `ERR_BUCKET_TERLINDUNGI — Maksimal dari Dana Utama saat ini ${formatRupiah(capacity.maxFromMain)} agar jatah ${names} tetap aman.`,
              )
            }
          }
          if (leg.source === 'sisa' && leg.amount > capacity.maxFromSisa) {
            throw new Error(`ERR_KOMPARTEMEN_KURANG — Saldo Tabungan Sisa tidak cukup (tersedia ${formatRupiah(capacity.maxFromSisa)}).`)
          }
          if (leg.source === 'allocation' && leg.amount > capacity.maxFromAllocation) {
            throw new Error(`ERR_KOMPARTEMEN_KURANG — Saldo Tabungan Rencana tidak cukup (tersedia ${formatRupiah(capacity.maxFromAllocation)}).`)
          }
        }
      }

      const runningTxs = [...transactions]
      const txNote = buildInitialNote(input.direction, personName, note)
      for (const leg of splits) {
        const savingsSource = toSavingsSource(leg.source)
        const linkedTx: Transaction = {
          id: crypto.randomUUID(),
          type: isOutflow ? 'debt_out' : 'debt_in',
          amount: leg.amount,
          date: input.date,
          note: txNote,
          ...(leg.source === 'debt_fund' ? { debtFund: true } : {}),
          ...(savingsSource ? { savingsSource } : {}),
          debtId,
          deleted: false,
          createdAt: now,
          updatedAt: now,
        }

        const check = validateTransaction(linkedTx, {
          buckets,
          periodTxs: runningTxs.filter(item => isInPeriod(item.date, period)),
          savings: calcSavingsState(sweeps, runningTxs),
          debtFundBalance: calcDebtFundBalance(runningTxs),
          locked: false,
        })
        if (!check.ok) throw new Error(`${check.code} — ${check.message}`)

        runningTxs.push(linkedTx)
        createdTxs.push(linkedTx)
      }

      if (!hasSafeFinanceTotals(runningTxs, sweeps, profile)) {
        throw new Error('ERR_AMOUNT_INVALID — Total nominal melewati batas hitungan aman.')
      }
      const nextSavings = calcSavingsState(sweeps, runningTxs)
      if (nextSavings.sisaBalance < 0 || nextSavings.allocationBalance < 0) {
        throw new Error('ERR_KOMPARTEMEN_KURANG — Dana tabungan tidak mencukupi.')
      }
      if (calcDebtFundBalance(runningTxs) < 0) {
        throw new Error('ERR_KOMPARTEMEN_KURANG — Saldo Kas Hutang tidak mencukupi.')
      }

      for (const entry of createdTxs) {
        await tx.objectStore('transactions').put(entry)
      }
    }

    const debt: Debt = {
      id: debtId,
      direction: input.direction,
      personName,
      ...(whatsapp ? { whatsapp } : {}),
      amount: input.amount,
      date: input.date,
      ...(input.dueDate ? { dueDate: input.dueDate } : {}),
      ...(note ? { note } : {}),
      affectBalance: input.affectBalance,
      ...(primarySource ? { source: primarySource } : {}),
      ...(splits ? { splits } : {}),
      ...(createdTxs[0] ? { transactionId: createdTxs[0].id } : {}),
      ...(createdTxs.length > 0 ? { transactionIds: createdTxs.map(item => item.id) } : {}),
      payments: [],
      deleted: false,
      createdAt: now,
      updatedAt: now,
    }

    await tx.objectStore('debts').put(debt)
    await tx.done
    return createdTxs[0]
      ? { debt, transaction: createdTxs[0], transactions: createdTxs }
      : { debt, transactions: createdTxs }
  } catch (error) {
    try { tx.abort() } catch { /* Already ended. */ }
    await tx.done.catch(() => undefined)
    throw error
  }
}

export async function recordDebtPayment(
  db: MoneeDB,
  input: RecordDebtPaymentInput,
): Promise<{ debt: Debt; payment: DebtPayment; transaction?: Transaction; transactions: Transaction[] }> {
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) {
    throw new Error('ERR_AMOUNT_INVALID — Nominal pembayaran harus lebih dari 0.')
  }
  if (!isValidDateStr(input.date) || input.date > getToday()) {
    throw new Error('ERR_DATE_INVALID — Tanggal pembayaran tidak valid.')
  }

  const note = normalizeOptionalText(input.note, 200)

  const tx = db.transaction(['profile', 'buckets', 'transactions', 'monthSweeps', 'debts'], 'readwrite')
  try {
    const [profile, buckets, transactions, sweeps, existing] = await Promise.all([
      tx.objectStore('profile').get('profile'),
      tx.objectStore('buckets').getAll(),
      tx.objectStore('transactions').getAll(),
      tx.objectStore('monthSweeps').getAll(),
      tx.objectStore('debts').get(input.debtId),
    ])

    if (!existing || existing.deleted) {
      throw new Error('ERR_DEBT_NOT_FOUND — Catatan hutang/piutang tidak ditemukan.')
    }

    const progress = calcDebtProgress(existing, getToday())
    if (progress.remainingAmount <= 0) {
      throw new Error('ERR_DEBT_SETTLED — Catatan ini sudah lunas.')
    }
    if (input.amount > progress.remainingAmount) {
      throw new Error('ERR_AMOUNT_INVALID — Nominal melebihi sisa yang belum dibayar.')
    }

    const isOutflow = existing.direction === 'payable'
    const fallbackSource: DebtSource = existing.direction === 'receivable' ? 'debt_fund' : 'main'
    const splits = input.affectBalance
      ? normalizeSplits(input.amount, input.source, input.splits, fallbackSource)
      : undefined
    const primarySource = splits?.[0]?.source

    const now = Date.now()
    const createdTxs: Transaction[] = []

    if (input.affectBalance && splits) {
      const period = getConfiguredPeriod(input.date, profile?.periodStartDay ?? 1, profile?.periodChanges)
      const touchesMain = splits.some(leg => leg.source === 'main')
      if (touchesMain && isPeriodLocked(period.key, sweeps)) {
        throw new Error('ERR_PERIODE_TERKUNCI — Periode ini sudah ditutup.')
      }

      const periodTxs = transactions.filter(item => isInPeriod(item.date, period))
      const savings = calcSavingsState(sweeps, transactions)
      const kasBalance = calcDebtFundBalance(transactions)

      if (isOutflow) {
        const capacity = calcDebtCapacity({
          periodTxs,
          buckets,
          savings,
          kasBalance,
          protectedBucketIds: profile?.debtProtectedBucketIds,
        })
        for (const leg of splits) {
          if (leg.source === 'debt_fund' && leg.amount > capacity.debtFundBalance) {
            throw new Error(`ERR_KOMPARTEMEN_KURANG — Saldo Kas Hutang tidak cukup (tersedia ${formatRupiah(capacity.debtFundBalance)}).`)
          }
          if (leg.source === 'main') {
            if (leg.amount > capacity.mainBalance) {
              throw new Error(`ERR_SALDO_KURANG — Dana Utama tidak cukup (tersedia ${formatRupiah(capacity.mainBalance)}).`)
            }
            if (leg.amount > capacity.maxFromMain) {
              const names = capacity.protectedBucketNames.join(', ')
              throw new Error(
                `ERR_BUCKET_TERLINDUNGI — Maksimal dari Dana Utama saat ini ${formatRupiah(capacity.maxFromMain)} agar jatah ${names} tetap aman.`,
              )
            }
          }
          if (leg.source === 'sisa' && leg.amount > capacity.maxFromSisa) {
            throw new Error(`ERR_KOMPARTEMEN_KURANG — Saldo Tabungan Sisa tidak cukup (tersedia ${formatRupiah(capacity.maxFromSisa)}).`)
          }
          if (leg.source === 'allocation' && leg.amount > capacity.maxFromAllocation) {
            throw new Error(`ERR_KOMPARTEMEN_KURANG — Saldo Tabungan Rencana tidak cukup (tersedia ${formatRupiah(capacity.maxFromAllocation)}).`)
          }
        }
      }

      const runningTxs = [...transactions]
      const txNote = buildPaymentNote(existing.direction, existing.personName, note)
      for (const leg of splits) {
        const savingsSource = toSavingsSource(leg.source)
        const linkedTx: Transaction = {
          id: crypto.randomUUID(),
          type: isOutflow ? 'debt_out' : 'debt_in',
          amount: leg.amount,
          date: input.date,
          note: txNote,
          ...(leg.source === 'debt_fund' ? { debtFund: true } : {}),
          ...(savingsSource ? { savingsSource } : {}),
          debtId: existing.id,
          deleted: false,
          createdAt: now,
          updatedAt: now,
        }

        const check = validateTransaction(linkedTx, {
          buckets,
          periodTxs: runningTxs.filter(item => isInPeriod(item.date, period)),
          savings: calcSavingsState(sweeps, runningTxs),
          debtFundBalance: calcDebtFundBalance(runningTxs),
          locked: false,
        })
        if (!check.ok) throw new Error(`${check.code} — ${check.message}`)

        runningTxs.push(linkedTx)
        createdTxs.push(linkedTx)
      }

      if (!hasSafeFinanceTotals(runningTxs, sweeps, profile)) {
        throw new Error('ERR_AMOUNT_INVALID — Total nominal melewati batas hitungan aman.')
      }
      const nextSavings = calcSavingsState(sweeps, runningTxs)
      if (nextSavings.sisaBalance < 0 || nextSavings.allocationBalance < 0) {
        throw new Error('ERR_KOMPARTEMEN_KURANG — Dana tabungan tidak mencukupi.')
      }
      if (calcDebtFundBalance(runningTxs) < 0) {
        throw new Error('ERR_KOMPARTEMEN_KURANG — Saldo Kas Hutang tidak mencukupi.')
      }

      for (const entry of createdTxs) {
        await tx.objectStore('transactions').put(entry)
      }
    }

    const payment: DebtPayment = {
      id: crypto.randomUUID(),
      amount: input.amount,
      date: input.date,
      ...(note ? { note } : {}),
      affectBalance: input.affectBalance,
      ...(primarySource ? { source: primarySource } : {}),
      ...(splits ? { splits } : {}),
      ...(createdTxs[0] ? { transactionId: createdTxs[0].id } : {}),
      ...(createdTxs.length > 0 ? { transactionIds: createdTxs.map(item => item.id) } : {}),
      createdAt: now,
    }

    const updated: Debt = {
      ...existing,
      payments: [...existing.payments, payment],
      updatedAt: now,
    }

    await tx.objectStore('debts').put(updated)
    await tx.done
    return createdTxs[0]
      ? { debt: updated, payment, transaction: createdTxs[0], transactions: createdTxs }
      : { debt: updated, payment, transactions: createdTxs }
  } catch (error) {
    try { tx.abort() } catch { /* Already ended. */ }
    await tx.done.catch(() => undefined)
    throw error
  }
}

export async function transferDebtFund(
  db: MoneeDB,
  input: TransferDebtFundInput,
): Promise<Transaction> {
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) {
    throw new Error('ERR_AMOUNT_INVALID — Nominal alokasi harus lebih dari 0.')
  }
  if (!isValidDateStr(input.date) || input.date > getToday()) {
    throw new Error('ERR_DATE_INVALID — Tanggal alokasi tidak valid.')
  }
  if (input.target !== 'main' && input.target !== 'sisa' && input.target !== 'allocation') {
    throw new Error('ERR_DEBT_INVALID — Tujuan alokasi Kas Hutang tidak valid.')
  }

  const note = buildTransferNote(input.target, normalizeOptionalText(input.note, 200))

  const tx = db.transaction(['profile', 'buckets', 'transactions', 'monthSweeps'], 'readwrite')
  try {
    const [profile, buckets, transactions, sweeps] = await Promise.all([
      tx.objectStore('profile').get('profile'),
      tx.objectStore('buckets').getAll(),
      tx.objectStore('transactions').getAll(),
      tx.objectStore('monthSweeps').getAll(),
    ])

    const period = getConfiguredPeriod(input.date, profile?.periodStartDay ?? 1, profile?.periodChanges)
    if (input.target === 'main' && isPeriodLocked(period.key, sweeps)) {
      throw new Error('ERR_PERIODE_TERKUNCI — Periode ini sudah ditutup.')
    }

    const now = Date.now()
    const transferTx: Transaction = {
      id: crypto.randomUUID(),
      type: 'debt_transfer',
      amount: input.amount,
      date: input.date,
      note,
      ...(input.target !== 'main' ? { savingsSource: input.target } : {}),
      deleted: false,
      createdAt: now,
      updatedAt: now,
    }

    const check = validateTransaction(transferTx, {
      buckets,
      periodTxs: transactions.filter(item => isInPeriod(item.date, period)),
      savings: calcSavingsState(sweeps, transactions),
      debtFundBalance: calcDebtFundBalance(transactions),
      locked: false,
    })
    if (!check.ok) throw new Error(`${check.code} — ${check.message}`)

    const after = [...transactions, transferTx]
    if (!hasSafeFinanceTotals(after, sweeps, profile)) {
      throw new Error('ERR_AMOUNT_INVALID — Total nominal melewati batas hitungan aman.')
    }
    if (calcDebtFundBalance(after) < 0) {
      throw new Error('ERR_KOMPARTEMEN_KURANG — Saldo Kas Hutang tidak mencukupi.')
    }

    await tx.objectStore('transactions').put(transferTx)
    await tx.done
    return transferTx
  } catch (error) {
    try { tx.abort() } catch { /* Already ended. */ }
    await tx.done.catch(() => undefined)
    throw error
  }
}

export async function updateDebtMeta(db: MoneeDB, input: UpdateDebtMetaInput): Promise<Debt> {
  const personName = input.personName.trim()
  if (!personName || personName.length > 60) {
    throw new Error('ERR_DEBT_INVALID — Nama orang wajib diisi (maks. 60 karakter).')
  }
  if (input.dueDate && !isValidDateStr(input.dueDate)) {
    throw new Error('ERR_DATE_INVALID — Tanggal jatuh tempo tidak valid.')
  }
  const whatsapp = normalizeOptionalText(input.whatsapp, 32)
  const note = normalizeOptionalText(input.note, 200)

  const tx = db.transaction('debts', 'readwrite')
  try {
    const existing = await tx.store.get(input.debtId)
    if (!existing || existing.deleted) {
      throw new Error('ERR_DEBT_NOT_FOUND — Catatan hutang/piutang tidak ditemukan.')
    }
    const updated: Debt = {
      ...existing,
      personName,
      updatedAt: Date.now(),
    }
    if (whatsapp) updated.whatsapp = whatsapp
    else delete updated.whatsapp
    if (input.dueDate) updated.dueDate = input.dueDate
    else delete updated.dueDate
    if (note) updated.note = note
    else delete updated.note

    await tx.store.put(updated)
    await tx.done
    return updated
  } catch (error) {
    try { tx.abort() } catch { /* Already ended. */ }
    await tx.done.catch(() => undefined)
    throw error
  }
}

export async function deleteDebt(db: MoneeDB, debtId: Id): Promise<void> {
  const tx = db.transaction(['profile', 'transactions', 'monthSweeps', 'debts'], 'readwrite')
  try {
    const [profile, transactions, sweeps, existing] = await Promise.all([
      tx.objectStore('profile').get('profile'),
      tx.objectStore('transactions').getAll(),
      tx.objectStore('monthSweeps').getAll(),
      tx.objectStore('debts').get(debtId),
    ])

    if (!existing || existing.deleted) {
      throw new Error('ERR_DEBT_NOT_FOUND — Catatan hutang/piutang tidak ditemukan.')
    }

    const linkedIds = new Set<string>()
    if (existing.transactionId) linkedIds.add(existing.transactionId)
    for (const id of existing.transactionIds ?? []) linkedIds.add(id)
    for (const payment of existing.payments) {
      if (payment.transactionId) linkedIds.add(payment.transactionId)
      for (const id of payment.transactionIds ?? []) linkedIds.add(id)
    }

    const linkedTxs = transactions.filter(item => !item.deleted && (linkedIds.has(item.id) || item.debtId === debtId))
    for (const entry of linkedTxs) {
      if (!entry.savingsSource && !entry.debtFund) {
        const period = getConfiguredPeriod(entry.date, profile?.periodStartDay ?? 1, profile?.periodChanges)
        if (isPeriodLocked(period.key, sweeps)) {
          throw new Error('ERR_PERIODE_TERKUNCI — Transaksi hutang ini berada di periode yang sudah ditutup.')
        }
      }
    }

    const now = Date.now()
    const nextTransactions = transactions.map(item =>
      linkedTxs.some(linked => linked.id === item.id)
        ? { ...item, deleted: true, updatedAt: now }
        : item,
    )

    const nextSavings = calcSavingsState(sweeps, nextTransactions)
    if (nextSavings.sisaBalance < 0 || nextSavings.allocationBalance < 0) {
      throw new Error('ERR_KOMPARTEMEN_KURANG — Dana tabungan terkait catatan ini sudah terpakai.')
    }
    if (calcDebtFundBalance(nextTransactions) < 0) {
      throw new Error('ERR_KOMPARTEMEN_KURANG — Saldo Kas Hutang dari catatan ini sudah terpakai atau dialokasikan.')
    }

    for (const linked of linkedTxs) {
      await tx.objectStore('transactions').put({ ...linked, deleted: true, updatedAt: now })
    }
    await tx.objectStore('debts').put({ ...existing, deleted: true, updatedAt: now })
    await tx.done
  } catch (error) {
    try { tx.abort() } catch { /* Already ended. */ }
    await tx.done.catch(() => undefined)
    throw error
  }
}
