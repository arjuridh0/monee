/**
 * Debts - perhitungan murni status hutang & piutang + helper WhatsApp
 */
import type { DateStr, Debt, DebtProgress, DebtSummary } from './types'

export function calcDebtProgress(debt: Debt, today: DateStr): DebtProgress {
  const paidAmount = debt.payments.reduce((sum, payment) => sum + Math.max(0, payment.amount), 0)
  const remainingAmount = Math.max(0, debt.amount - paidAmount)
  const progressPct = debt.amount > 0 ? Math.min(100, (paidAmount / debt.amount) * 100) : 100
  const status = remainingAmount === 0 ? 'settled' : 'active'
  const isOverdue = status === 'active' && Boolean(debt.dueDate && debt.dueDate < today)
  return { debt, paidAmount, remainingAmount, progressPct, status, isOverdue }
}

export function calcDebtSummary(debts: Debt[], today: DateStr): DebtSummary {
  const activeDebts = debts.filter(item => !item.deleted)
  const items = activeDebts
    .map(debt => calcDebtProgress(debt, today))
    .sort((a, b) => {
      if (a.status !== b.status) return a.status === 'active' ? -1 : 1
      if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1
      return b.debt.date.localeCompare(a.debt.date) || b.debt.createdAt - a.debt.createdAt
    })

  let totalPayable = 0
  let totalReceivable = 0
  let activePayableCount = 0
  let activeReceivableCount = 0
  let overdueCount = 0

  for (const item of items) {
    if (item.status !== 'active') continue
    if (item.isOverdue) overdueCount += 1
    if (item.debt.direction === 'payable') {
      totalPayable += item.remainingAmount
      activePayableCount += 1
    } else {
      totalReceivable += item.remainingAmount
      activeReceivableCount += 1
    }
  }

  return {
    totalPayable,
    totalReceivable,
    activePayableCount,
    activeReceivableCount,
    overdueCount,
    items,
  }
}

/** Normalisasi nomor WhatsApp ke format digit internasional (62...) untuk tautan wa.me. */
export function normalizeWhatsapp(raw?: string): string {
  if (!raw) return ''
  const digits = raw.replace(/\D/g, '')
  if (!digits) return ''
  if (digits.startsWith('0')) return `62${digits.slice(1)}`
  return digits
}

export function buildWhatsappReminderUrl(debt: Debt, remainingAmount: number, formatMoney: (n: number) => string): string | null {
  const normalized = normalizeWhatsapp(debt.whatsapp)
  if (normalized.length < 8) return null
  const amountText = formatMoney(remainingAmount)
  const message = debt.direction === 'receivable'
    ? `Halo ${debt.personName}, sekadar mengingatkan catatan piutang sebesar ${amountText}${debt.note ? ` (${debt.note})` : ''}. Terima kasih ya.`
    : `Halo ${debt.personName}, aku mau konfirmasi rencana pelunasan hutang sebesar ${amountText}${debt.note ? ` (${debt.note})` : ''}. Terima kasih.`
  return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`
}
