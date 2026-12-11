import { useCallback, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowDownLeft, ArrowLeftRight, ArrowUpRight, CalendarClock, CheckCircle2, ChevronDown,
  MessageCircle, Plus, ShieldCheck, Trash2, Vault, Wallet,
} from 'lucide-react'
import { Button, Card, ProgressBar } from '@/components/ui/controls'
import { InlineError, Toast } from '@/components/ui/feedback'
import {
  buildWhatsappReminderUrl,
  debtSourceName,
  EMPTY_DEBT_CAPACITY,
  formatDebtSplits,
} from '@/core/finance/debts'
import type { DebtDirection, DebtFundingSplit, DebtProgress } from '@/core/finance/types'
import { useRupiah } from '@/hooks/useRupiah'
import { useMoneeStore } from '@/store'
import { AddDebtDialog } from './AddDebtDialog'
import { DebtGuardSheet } from './DebtGuardSheet'
import { DebtPaymentDialog } from './DebtPaymentDialog'
import { DebtTransferDialog } from './DebtTransferDialog'
import './debts.css'

type DebtFilter = 'all' | 'payable' | 'receivable' | 'settled'

function formatShortDate(date: string) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('id-ID', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  })
}

function formatSplitDetail(splits: DebtFundingSplit[] | undefined, rupiah: (n: number) => string): string | null {
  if (!splits || splits.length <= 1) return null
  return splits.map(leg => `${debtSourceName(leg.source)} ${rupiah(leg.amount)}`).join(' + ')
}

export function DebtsPanel() {
  const rupiah = useRupiah()
  const snapshot = useMoneeStore(state => state.snapshot)
  const deleteDebt = useMoneeStore(state => state.deleteDebt)

  const [filter, setFilter] = useState<DebtFilter>('all')
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [addingDirection, setAddingDirection] = useState<DebtDirection | null>(null)
  const [payingItem, setPayingItem] = useState<DebtProgress | null>(null)
  const [showTransfer, setShowTransfer] = useState(false)
  const [showGuard, setShowGuard] = useState(false)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [toast, setToast] = useState('')
  const dismissToast = useCallback(() => setToast(''), [])

  const summary = snapshot?.debts ?? {
    totalPayable: 0,
    totalReceivable: 0,
    activePayableCount: 0,
    activeReceivableCount: 0,
    overdueCount: 0,
    kasBalance: 0,
    capacity: EMPTY_DEBT_CAPACITY,
    items: [],
  }
  const { capacity } = summary

  const filteredItems = useMemo(() => summary.items.filter(item => {
    if (filter === 'all') return true
    if (filter === 'settled') return item.status === 'settled'
    return item.debt.direction === filter && item.status === 'active'
  }), [summary.items, filter])

  async function handleDelete(debtId: string) {
    if (deleteBusy) return
    setDeleteBusy(true)
    setDeleteError('')
    try {
      await deleteDebt(debtId)
      setConfirmDeleteId(null)
      setExpandedId(null)
      setToast('Catatan hutang/piutang dihapus.')
    } catch (cause) {
      setDeleteError(cause instanceof Error ? cause.message : 'Catatan belum bisa dihapus.')
    } finally {
      setDeleteBusy(false)
    }
  }

  return (
    <section className="debts-panel" aria-label="Hutang dan Piutang">
      <div className="debts-fund-grid">
        <Card className="debts-fund-card debts-fund-card--kas">
          <div className="debts-fund-card__head">
            <span className="debts-fund-icon debts-fund-icon--kas" aria-hidden="true">
              <Vault size={17} />
            </span>
            <div>
              <h2>Kas Hutang</h2>
              <small>Dana kembalian piutang siap putar</small>
            </div>
          </div>
          <strong className="debts-fund-amount font-tabular">{rupiah(summary.kasBalance)}</strong>
          <p className="debts-fund-desc">
            {summary.kasBalance > 0
              ? 'Bisa dipakai lagi untuk hutang/piutang atau dialokasikan ke Dana Utama & Tabungan.'
              : 'Pelunasan piutang dari teman otomatis terkumpul di sini agar jatah bulan ini tetap rapi.'}
          </p>
          <Button
            variant="secondary"
            disabled={summary.kasBalance <= 0}
            onClick={() => setShowTransfer(true)}
          >
            <ArrowLeftRight size={15} aria-hidden="true" /> Alokasikan dana
          </Button>
        </Card>

        <Card className="debts-fund-card debts-fund-card--capacity">
          <div className="debts-fund-card__head">
            <span className="debts-fund-icon debts-fund-icon--safe" aria-hidden="true">
              <ShieldCheck size={17} />
            </span>
            <div>
              <h2>Batas aman hari ini</h2>
              <small>Maksimal dana keluar tanpa ganggu jatah penting</small>
            </div>
          </div>
          <strong className="debts-fund-amount font-tabular">{rupiah(capacity.totalSafeMax)}</strong>
          <dl className="debts-cap-breakdown" aria-label="Rincian batas aman per sumber dana">
            <div>
              <dt>Kas Hutang</dt>
              <dd className="font-tabular">{rupiah(capacity.debtFundBalance)}</dd>
            </div>
            <div>
              <dt>Dana Utama aman</dt>
              <dd className="font-tabular">{rupiah(capacity.maxFromMain)}</dd>
            </div>
            <div>
              <dt>Tabungan Sisa</dt>
              <dd className="font-tabular">{rupiah(capacity.maxFromSisa)}</dd>
            </div>
            <div>
              <dt>Tabungan Rencana</dt>
              <dd className="font-tabular">{rupiah(capacity.maxFromAllocation)}</dd>
            </div>
          </dl>
          <div className="debts-cap-footer">
            <span className="debts-cap-badge">
              {capacity.protectedBucketNames.length > 0
                ? `Melindungi: ${capacity.protectedBucketNames.join(', ')}`
                : 'Belum ada bucket dilindungi'}
            </span>
            <Button variant="ghost" onClick={() => setShowGuard(true)}>
              Atur batas aman
            </Button>
          </div>
        </Card>
      </div>

      <div className="debts-hero-grid">
        <Card className="debts-hero-card debts-hero-card--payable">
          <div className="debts-hero-top">
            <span className="debts-hero-icon"><ArrowUpRight size={16} aria-hidden="true" /></span>
            <span>Hutang saya</span>
          </div>
          <strong className="font-tabular">{rupiah(summary.totalPayable)}</strong>
          <small>
            {summary.activePayableCount > 0
              ? `${summary.activePayableCount} catatan aktif`
              : 'Tidak ada hutang aktif'}
          </small>
        </Card>

        <Card className="debts-hero-card debts-hero-card--receivable">
          <div className="debts-hero-top">
            <span className="debts-hero-icon"><ArrowDownLeft size={16} aria-hidden="true" /></span>
            <span>Piutang orang</span>
          </div>
          <strong className="font-tabular">{rupiah(summary.totalReceivable)}</strong>
          <small>
            {summary.activeReceivableCount > 0
              ? `${summary.activeReceivableCount} catatan aktif`
              : 'Tidak ada piutang aktif'}
          </small>
        </Card>
      </div>

      <div className="debts-toolbar">
        <div className="debts-filters" role="group" aria-label="Filter hutang dan piutang">
          {([
            ['all', 'Semua'],
            ['payable', 'Hutang saya'],
            ['receivable', 'Piutang'],
            ['settled', 'Lunas'],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={`debts-filter-pill${filter === value ? ' is-active' : ''}`}
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
            >
              {label}
            </button>
          ))}
        </div>

        <Button onClick={() => setAddingDirection('payable')}>
          <Plus size={16} aria-hidden="true" /> Catat baru
        </Button>
      </div>

      {filteredItems.length > 0 ? (
        <div className="debts-list">
          {filteredItems.map(item => {
            const { debt, paidAmount, remainingAmount, progressPct, status, isOverdue } = item
            const isPayable = debt.direction === 'payable'
            const expanded = expandedId === debt.id
            const waUrl = status === 'active' ? buildWhatsappReminderUrl(debt, remainingAmount, rupiah) : null
            const splitDetail = formatSplitDetail(debt.splits, rupiah)

            return (
              <article
                key={debt.id}
                className={`debt-card${expanded ? ' is-expanded' : ''}${status === 'settled' ? ' is-settled' : ''}`}
              >
                <div className="debt-card__head">
                  <button
                    type="button"
                    className="debt-card__summary"
                    aria-expanded={expanded}
                    onClick={() => {
                      setExpandedId(current => current === debt.id ? null : debt.id)
                      setConfirmDeleteId(null)
                      setDeleteError('')
                    }}
                  >
                    <span className={`debt-card__dir-badge debt-card__dir-badge--${debt.direction}`}>
                      {isPayable ? <ArrowUpRight size={15} aria-hidden="true" /> : <ArrowDownLeft size={15} aria-hidden="true" />}
                    </span>

                    <div className="debt-card__info">
                      <div className="debt-card__title-row">
                        <strong>{debt.personName}</strong>
                        <span className={`debt-pill debt-pill--${status === 'settled' ? 'settled' : isOverdue ? 'overdue' : debt.direction}`}>
                          {status === 'settled'
                            ? 'Lunas'
                            : isOverdue
                              ? 'Jatuh tempo'
                              : isPayable
                                ? 'Hutang saya'
                                : 'Piutang'}
                        </span>
                      </div>
                      <small className="debt-card__sub">
                        {debt.note ? `${debt.note} · ` : ''}
                        {debt.dueDate ? `Tempo ${formatShortDate(debt.dueDate)}` : formatShortDate(debt.date)}
                      </small>
                    </div>

                    <div className="debt-card__amount-col">
                      <strong className="font-tabular">
                        {status === 'settled' ? rupiah(debt.amount) : rupiah(remainingAmount)}
                      </strong>
                      <small className="font-tabular">
                        {status === 'settled' ? 'Sudah lunas' : `dari ${rupiah(debt.amount)}`}
                      </small>
                    </div>

                    <ChevronDown size={16} className="debt-card__chevron" aria-hidden="true" />
                  </button>

                  {status === 'active' && (
                    <div className="debt-card__quick-bar">
                      <ProgressBar label={`Pelunasan ${debt.personName}`} value={progressPct} />
                      <div className="debt-card__quick-meta">
                        <span>
                          {paidAmount > 0
                            ? `Terbayar ${rupiah(paidAmount)} (${Math.round(progressPct)}%)`
                            : 'Belum ada cicilan'}
                        </span>
                        <button
                          type="button"
                          className="debt-pay-btn"
                          onClick={() => setPayingItem(item)}
                        >
                          {isPayable ? 'Bayar / Cicil' : 'Catat terima'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <AnimatePresence initial={false}>
                  {expanded && (
                    <motion.div
                      className="debt-card__body"
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                    >
                      <div className="debt-card__body-inner">
                        <div className="debt-meta-grid">
                          <div>
                            <span>Tanggal catat</span>
                            <strong>{formatShortDate(debt.date)}</strong>
                          </div>
                          <div>
                            <span>Sumber / tujuan dana</span>
                            <strong>
                              <Wallet size={13} aria-hidden="true" />{' '}
                              {formatDebtSplits(debt.affectBalance, debt.source, debt.splits)}
                            </strong>
                            {splitDetail && <small className="debt-meta-sub font-tabular">{splitDetail}</small>}
                          </div>
                          {debt.dueDate && (
                            <div>
                              <span>Jatuh tempo</span>
                              <strong><CalendarClock size={13} aria-hidden="true" /> {formatShortDate(debt.dueDate)}</strong>
                            </div>
                          )}
                          {debt.whatsapp && (
                            <div>
                              <span>WhatsApp</span>
                              <strong>{debt.whatsapp}</strong>
                            </div>
                          )}
                        </div>

                        <div className="debt-detail-actions">
                          {status === 'active' && (
                            <Button variant="secondary" onClick={() => setPayingItem(item)}>
                              {isPayable ? 'Catat bayar / cicilan' : 'Catat penerimaan'}
                            </Button>
                          )}
                          {waUrl && (
                            <a
                              href={waUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="debt-wa-link"
                            >
                              <MessageCircle size={15} aria-hidden="true" /> Ingatkan via WA
                            </a>
                          )}
                        </div>

                        <div className="debt-payments">
                          <h3>Riwayat cicilan ({debt.payments.length})</h3>
                          {debt.payments.length > 0 ? (
                            <ol className="debt-payments__list">
                              {[...debt.payments].reverse().map(payment => {
                                const paySplitDetail = formatSplitDetail(payment.splits, rupiah)
                                return (
                                  <li key={payment.id}>
                                    <CheckCircle2 size={14} aria-hidden="true" />
                                    <div>
                                      <strong>{formatShortDate(payment.date)}</strong>
                                      <small>
                                        {paySplitDetail ?? formatDebtSplits(payment.affectBalance, payment.source, payment.splits)}
                                        {payment.note ? ` · ${payment.note}` : ''}
                                      </small>
                                    </div>
                                    <strong className="font-tabular">{rupiah(payment.amount)}</strong>
                                  </li>
                                )
                              })}
                            </ol>
                          ) : (
                            <p className="debt-payments__empty">Belum ada pembayaran atau cicilan yang dicatat.</p>
                          )}
                        </div>

                        {deleteError && <InlineError>{deleteError}</InlineError>}

                        {confirmDeleteId === debt.id ? (
                          <div className="debt-delete-confirm">
                            <p>Hapus catatan ini beserta transaksi saldo yang terhubung?</p>
                            <div>
                              <Button
                                variant="danger"
                                loading={deleteBusy}
                                onClick={() => { void handleDelete(debt.id) }}
                              >
                                Ya, hapus
                              </Button>
                              <Button variant="ghost" disabled={deleteBusy} onClick={() => setConfirmDeleteId(null)}>
                                Batal
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="debt-delete-btn"
                            onClick={() => { setConfirmDeleteId(debt.id); setDeleteError('') }}
                          >
                            <Trash2 size={14} aria-hidden="true" /> Hapus catatan
                          </button>
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </article>
            )
          })}
        </div>
      ) : (
        <Card className="debts-empty">
          <h2>{summary.items.length === 0 ? 'Belum ada catatan hutang atau piutang' : 'Tidak ada catatan di filter ini'}</h2>
          <p>
            {summary.items.length === 0
              ? 'Catat pinjaman atau talangan teman di sini. Batas aman menjaga jatah kebutuhan bulanan tetap terlindungi.'
              : 'Coba pilih filter lain atau tambahkan catatan baru.'}
          </p>
          <div className="debts-empty__actions">
            <Button onClick={() => setAddingDirection('payable')}>
              <Plus size={16} aria-hidden="true" /> Catat hutang saya
            </Button>
            <Button variant="secondary" onClick={() => setAddingDirection('receivable')}>
              Catat piutang orang
            </Button>
          </div>
        </Card>
      )}

      {addingDirection && (
        <AddDebtDialog
          initialDirection={addingDirection}
          onClose={() => setAddingDirection(null)}
          onSaved={setToast}
        />
      )}
      {payingItem && (
        <DebtPaymentDialog
          item={payingItem}
          onClose={() => setPayingItem(null)}
          onSaved={setToast}
        />
      )}
      {showTransfer && (
        <DebtTransferDialog
          onClose={() => setShowTransfer(false)}
          onSaved={setToast}
        />
      )}
      {showGuard && (
        <DebtGuardSheet
          onClose={() => setShowGuard(false)}
          onSaved={setToast}
        />
      )}
      {toast && <Toast message={toast} onDismiss={dismissToast} />}
    </section>
  )
}
