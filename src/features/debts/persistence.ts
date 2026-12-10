import type { MoneeDB } from '@/core/db/migrations'
import type {
  DateStr, Debt, DebtDirection, DebtPayment, DebtSource, Id, Rupiah, SavingsSource, Transaction,
} from '@/core/finance/types'
import { calcDebtProgress } from '@/core/finance/debts'
import { validateTransaction } from '@/core/finance/guards'
import { getToday, isInPeriod, isValidDateStr } from '@/core/finance/period'
import { getConfiguredPeriod } from '@/core/finance/period-config'
import { isPeriodLocked } from '@/core/finance/period-lock'
import { hasSafeFinanceTotals } from '@/core/finance/safe-totals'
import { calcSavingsState } from '@/core/finance/savings'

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
}

export interface RecordDebtPaymentInput {
  debtId: Id
  amount: Rupiah
  date: DateStr
  note?: string
  affectBalance: boolean
  source?: DebtSource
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

function assertValidSource(source?: DebtSource): DebtSource {
  const resolved = source ?? 'main'
  if (resolved !== 'main' && resolved !== 'sisa' && resolved !== 'allocation') {
    throw new Error('ERR_DEBT_INVALID — Sumber dana tidak valid.')
  }
  return resolved
}

function buildInitialNote(direction: DebtDirection, personName: string, note?: string): string {
  const base = direction === 'payable' ? `Hutang dari ${personName}` : `Piutang ke ${personName}`
  return note ? `${base} · ${note}` : base
}

function buildPaymentNote(direction: DebtDirection, personName: string, note?: string): string {
  const base = direction === 'payable' ? `Bayar hutang ke ${personName}` : `Terima piutang dari ${personName}`
  return note ? `${base} · ${note}` : base
}

export async function createDebt(db: MoneeDB, input: CreateDebtInput): Promise<{ debt: Debt; transaction?: Transaction }> {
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
  const source = input.affectBalance ? assertValidSource(input.source) : undefined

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
    let linkedTx: Transaction | undefined

    if (input.affectBalance) {
      const period = getConfiguredPeriod(input.date, profile?.periodStartDay ?? 1, profile?.periodChanges)
      if (isPeriodLocked(period.key, sweeps)) {
        throw new Error('ERR_PERIODE_TERKUNCI — Periode ini sudah ditutup.')
      }
      const savingsSource = toSavingsSource(source)
      linkedTx = {
        id: crypto.randomUUID(),
        type: input.direction === 'payable' ? 'debt_in' : 'debt_out',
        amount: input.amount,
        date: input.date,
        note: buildInitialNote(input.direction, personName, note),
        ...(savingsSource ? { savingsSource } : {}),
        debtId,
        deleted: false,
        createdAt: now,
        updatedAt: now,
      }

      const check = validateTransaction(linkedTx, {
        buckets,
        periodTxs: transactions.filter(item => isInPeriod(item.date, period)),
        savings: calcSavingsState(sweeps, transactions),
        locked: false,
      })
      if (!check.ok) throw new Error(`${check.code} — ${check.message}`)

      const after = [...transactions, linkedTx]
      if (!hasSafeFinanceTotals(after, sweeps, profile)) {
        throw new Error('ERR_AMOUNT_INVALID — Total nominal melewati batas hitungan aman.')
      }
      const nextSavings = calcSavingsState(sweeps, after)
      if (nextSavings.sisaBalance < 0 || nextSavings.allocationBalance < 0) {
        throw new Error('ERR_KOMPARTEMEN_KURANG — Dana tabungan tidak mencukupi.')
      }

      await tx.objectStore('transactions').put(linkedTx)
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
      ...(source ? { source } : {}),
      ...(linkedTx ? { transactionId: linkedTx.id } : {}),
      payments: [],
      deleted: false,
      createdAt: now,
      updatedAt: now,
    }

    await tx.objectStore('debts').put(debt)
    await tx.done
    return linkedTx ? { debt, transaction: linkedTx } : { debt }
  } catch (error) {
    try { tx.abort() } catch { /* Already ended. */ }
    await tx.done.catch(() => undefined)
    throw error
  }
}

export async function recordDebtPayment(
  db: MoneeDB,
  input: RecordDebtPaymentInput,
): Promise<{ debt: Debt; payment: DebtPayment; transaction?: Transaction }> {
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) {
    throw new Error('ERR_AMOUNT_INVALID — Nominal pembayaran harus lebih dari 0.')
  }
  if (!isValidDateStr(input.date) || input.date > getToday()) {
    throw new Error('ERR_DATE_INVALID — Tanggal pembayaran tidak valid.')
  }

  const note = normalizeOptionalText(input.note, 200)
  const source = input.affectBalance ? assertValidSource(input.source) : undefined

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

    const now = Date.now()
    let linkedTx: Transaction | undefined

    if (input.affectBalance) {
      const period = getConfiguredPeriod(input.date, profile?.periodStartDay ?? 1, profile?.periodChanges)
      if (isPeriodLocked(period.key, sweeps)) {
        throw new Error('ERR_PERIODE_TERKUNCI — Periode ini sudah ditutup.')
      }
      const savingsSource = toSavingsSource(source)
      linkedTx = {
        id: crypto.randomUUID(),
        type: existing.direction === 'payable' ? 'debt_out' : 'debt_in',
        amount: input.amount,
        date: input.date,
        note: buildPaymentNote(existing.direction, existing.personName, note),
        ...(savingsSource ? { savingsSource } : {}),
        debtId: existing.id,
        deleted: false,
        createdAt: now,
        updatedAt: now,
      }

      const check = validateTransaction(linkedTx, {
        buckets,
        periodTxs: transactions.filter(item => isInPeriod(item.date, period)),
        savings: calcSavingsState(sweeps, transactions),
        locked: false,
      })
      if (!check.ok) throw new Error(`${check.code} — ${check.message}`)

      const after = [...transactions, linkedTx]
      if (!hasSafeFinanceTotals(after, sweeps, profile)) {
        throw new Error('ERR_AMOUNT_INVALID — Total nominal melewati batas hitungan aman.')
      }
      const nextSavings = calcSavingsState(sweeps, after)
      if (nextSavings.sisaBalance < 0 || nextSavings.allocationBalance < 0) {
        throw new Error('ERR_KOMPARTEMEN_KURANG — Dana tabungan tidak mencukupi.')
      }

      await tx.objectStore('transactions').put(linkedTx)
    }

    const payment: DebtPayment = {
      id: crypto.randomUUID(),
      amount: input.amount,
      date: input.date,
      ...(note ? { note } : {}),
      affectBalance: input.affectBalance,
      ...(source ? { source } : {}),
      ...(linkedTx ? { transactionId: linkedTx.id } : {}),
      createdAt: now,
    }

    const updated: Debt = {
      ...existing,
      payments: [...existing.payments, payment],
      updatedAt: now,
    }

    await tx.objectStore('debts').put(updated)
    await tx.done
    return linkedTx ? { debt: updated, payment, transaction: linkedTx } : { debt: updated, payment }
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
    for (const payment of existing.payments) {
      if (payment.transactionId) linkedIds.add(payment.transactionId)
    }

    const linkedTxs = transactions.filter(item => !item.deleted && (linkedIds.has(item.id) || item.debtId === debtId))
    for (const entry of linkedTxs) {
      const period = getConfiguredPeriod(entry.date, profile?.periodStartDay ?? 1, profile?.periodChanges)
      if (isPeriodLocked(period.key, sweeps)) {
        throw new Error('ERR_PERIODE_TERKUNCI — Transaksi hutang ini berada di periode yang sudah ditutup.')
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
