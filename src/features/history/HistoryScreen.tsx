import { getConfiguredPeriod, offsetPeriod } from '@/core/finance/period-config'
import { useMemo, useState } from 'react'
import { useInRouterContext, useNavigate } from 'react-router-dom'
import { ArrowLeft, ArrowRight, BarChart3, ChevronDown, Search, SlidersHorizontal, X } from 'lucide-react'
import { Button, Card, TextField } from '@/components/ui/controls'
import { DateField } from '@/components/ui/DateField'
import { InlineError } from '@/components/ui/feedback'
import { Dialog } from '@/components/ui/Dialog'
import { RubberSegment } from '@/components/reactbits/RubberSegment'
import { getToday, isInPeriod } from '@/core/finance/period'
import { calcBalance } from '@/core/finance/balance'
import { calcSavingsState } from '@/core/finance/savings'
import { isPeriodLocked } from '@/core/finance/period-lock'
import { isMainLedgerTransaction } from '@/core/finance/selectors'
import type { DateStr, Profile, Transaction } from '@/core/finance/types'
import { useRupiah } from '@/hooks/useRupiah'
import { useMoneeStore } from '@/store'
import { persistTransaction } from '@/features/transactions/persistence'
import { openDatabase } from '@/core/db/migrations'
import { FuseButton } from '@/components/reactbits/FuseButton'
import { CategoryIcon } from '@/components/ui/CategoryIcon'
import { MascotCanvas } from '@/features/mascot/MascotCanvas'
import { FinanceCharts } from '@/components/charts/FinanceCharts'
import { defaultCategoryId, transactionPresentation } from '@/core/finance/transaction-presentation'
import './history.css'

type PeriodMode = 'day' | 'week' | 'month' | 'year'
type TypeFilter = 'all' | Transaction['type']
interface DateRange { start: DateStr; end: DateStr; key: string }

function shiftDay(date: DateStr, offset: number): DateStr {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(year, month - 1, day + offset)).toISOString().slice(0, 10)
}

function getRange(mode: PeriodMode, today: DateStr, offset: number, periodStartDay: number, periodChanges: Profile['periodChanges']): DateRange {
  if (mode === 'day') {
    const date = shiftDay(today, offset)
    return { start: date, end: date, key: date }
  }
  if (mode === 'week') {
    const weekday = new Date(`${today}T00:00:00Z`).getUTCDay()
    const monday = shiftDay(today, -((weekday + 6) % 7) + offset * 7)
    return { start: monday, end: shiftDay(monday, 6), key: monday }
  }
  if (mode === 'month') {
    return offsetPeriod(today, offset, periodStartDay, periodChanges)
  }
  const year = Number(today.slice(0, 4)) + offset
  return { start: `${year}-01-01`, end: `${year}-12-31`, key: `${year}` }
}

function displayDate(date: DateStr, options: Intl.DateTimeFormatOptions) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('id-ID', { ...options, timeZone: 'UTC' })
}

function typeLabel(type: Transaction['type']) {
  if (type === 'income') return 'Pemasukan'
  if (type === 'savings_deposit') return 'Setoran tabungan'
  if (type === 'savings_expense') return 'Pengeluaran tabungan'
  if (type === 'debt_in') return 'Hutang / Piutang masuk'
  if (type === 'debt_out') return 'Hutang / Piutang keluar'
  if (type === 'debt_transfer') return 'Alokasi Kas Hutang'
  return 'Pengeluaran'
}

function DebtShortcutButton({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate()
  return (
    <Button variant="secondary" onClick={() => { onClose(); navigate('/tabungan?tab=hutang') }}>
      Kelola di Tabungan → Hutang
    </Button>
  )
}

function TransactionDetail({ transaction, onClose, locked }: { transaction: Transaction; onClose: () => void; locked: boolean }) {
  const rupiah = useRupiah()
  const inRouter = useInRouterContext()
  const categories = useMoneeStore(state => state.categories)
  const buckets = useMoneeStore(state => state.buckets)
  const transactions = useMoneeStore(state => state.transactions)
  const sweeps = useMoneeStore(state => state.sweeps)
  const updateTransaction = useMoneeStore(state => state.updateTransaction)
  const [current, setCurrent] = useState(transaction)
  const [mode, setMode] = useState<'view' | 'edit' | 'refund' | 'delete'>('view')
  const [amount, setAmount] = useState(String(transaction.amount))
  const [type, setType] = useState<Transaction['type']>(transaction.type)
  const [date, setDate] = useState(transaction.date)
  const [bucketId, setBucketId] = useState(transaction.bucketId ?? '')
  const [note, setNote] = useState(transaction.note ?? '')
  const [refundAmount, setRefundAmount] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [phase, setPhase] = useState('idle')
  const isDebtTx = current.type === 'debt_in' || current.type === 'debt_out' || current.type === 'debt_transfer'
  const currentBucket = buckets.find(item => item.id === current.bucketId)
  const iuranName = categories.find(item => item.id === 'cat-iuran')?.name ?? 'Iuran / Cicilan'
  const editableBuckets = buckets.filter(item => !item.isSavings).sort((a, b) => a.sortOrder - b.sortOrder)
  const selectableCategoryId = type === 'iuran' ? 'cat-iuran' : defaultCategoryId(categories, type, current.categoryId)
  const selectableBucketId = type === 'iuran' ? undefined : type === 'savings_deposit' ? buckets.find(item => item.isSavings)?.id
    : editableBuckets.some(item => item.id === bucketId) ? bucketId : editableBuckets[0]?.id

  async function saveEdit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const amountValue = Number(amount)
    if (!Number.isSafeInteger(amountValue) || amountValue <= 0) { setError('ERR_AMOUNT_INVALID — Nominal harus lebih dari 0 rupiah utuh.'); return }
    if (type === 'expense' && amountValue < (current.refundedAmount ?? 0)) {
      setError(`ERR_REFUND_INVALID — Nominal minimal ${rupiah(current.refundedAmount ?? 0)} karena refund sudah tercatat.`); return
    }
    const selectedCategory = categories.find(item => item.id === selectableCategoryId)
    const selectedBucket = buckets.find(item => item.id === selectableBucketId)
    if (type !== 'iuran' && (!selectedCategory || (type === 'expense' && (!selectedBucket || selectedBucket.isSavings)))) {
      setError('Pilih bucket yang tersedia.'); return
    }
    if (!date || date > getToday()) { setError('ERR_DATE_INVALID — Tanggal transaksi tidak boleh di masa depan.'); return }
    const updated: Transaction = { ...current, type, amount: amountValue, date, updatedAt: Date.now() }
    if (type === 'iuran') {
      updated.categoryId = 'cat-iuran'
      delete updated.bucketId
    } else {
      updated.categoryId = selectedCategory!.id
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

  async function saveRefund() {
    const value = Number(refundAmount)
    const available = current.amount - (current.refundedAmount ?? 0)
    if (!Number.isSafeInteger(value) || value <= 0 || value > available) {
      throw new Error(`ERR_REFUND_INVALID — Refund maksimal ${rupiah(Math.max(0, available))}.`)
    }
    setBusy(true); setError('')
    try {
      const updated = { ...current, refundedAmount: (current.refundedAmount ?? 0) + value, updatedAt: Date.now() }
      await updateTransaction(updated, current); setCurrent(updated)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Refund belum tersimpan.'); throw cause }
    finally { setBusy(false) }
  }

  async function confirmDelete() {
    setBusy(true); setError('')
    const deleted = { ...current, deleted: true, updatedAt: Date.now() }
    try { await updateTransaction(deleted, current) }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Transaksi belum terhapus.'); throw cause }
    finally { setBusy(false) }
  }

  return <Dialog open title="Detail transaksi" onClose={() => { if (!busy && phase === 'idle') onClose() }} sheet>
    {mode === 'view' && <>
      <dl className="history-detail">
        <div><dt>Jenis</dt><dd>{current.type === 'iuran' ? iuranName : typeLabel(current.type)}</dd></div>
        <div><dt>Nominal</dt><dd className="font-tabular">{rupiah(current.amount)}</dd></div>
        <div><dt>Tanggal</dt><dd>{displayDate(current.date, { day: 'numeric', month: 'long', year: 'numeric' })}</dd></div>
        {currentBucket && <div><dt>Bucket</dt><dd>{currentBucket.name}</dd></div>}
        {current.note && <div><dt>Catatan</dt><dd>{current.note}</dd></div>}
        {(current.refundedAmount ?? 0) > 0 && <div><dt>Refund</dt><dd>{rupiah(current.refundedAmount ?? 0)}</dd></div>}
      </dl>
      {isDebtTx ? (
        <div className="history-actions">
          <p className="history-locked-note" role="status">
            Transaksi ini terhubung dengan buku Hutang &amp; Kas Hutang agar saldo dan cicilan selalu cocok.
          </p>
          {inRouter && <DebtShortcutButton onClose={onClose} />}
        </div>
      ) : locked ? <p className="history-locked-note" role="status">Periode ini sudah ditutup. Transaksi hanya bisa dilihat.</p> : <div className="history-actions">
        <Button variant="secondary" onClick={() => { setAmount(String(current.amount)); setType(current.type); setDate(current.date); setBucketId(current.bucketId ?? ''); setNote(current.note ?? ''); setMode('edit'); setError('') }}>Edit transaksi</Button>
        {current.type === 'expense' && (current.refundedAmount ?? 0) < current.amount && <Button variant="secondary" onClick={() => { setMode('refund'); setError('') }}>Refund</Button>}
        <Button variant="ghost" onClick={() => { setMode('delete'); setError('') }}>Hapus transaksi</Button>
      </div>}
    </>}
    {mode === 'edit' && <form className="history-edit-form" onSubmit={event => { void saveEdit(event) }}>
      {type !== 'iuran' && <label htmlFor="history-edit-type">Jenis<select id="history-edit-type" value={type} disabled={busy} onChange={event => { setType(event.target.value as typeof type); setError('') }}>
        <option value="income">Pemasukan</option><option value="expense">Pengeluaran</option><option value="savings_deposit">Setoran tabungan</option>
      </select></label>}
      <TextField label="Nominal transaksi" type="number" inputMode="numeric" min="1" step="1" value={amount} onChange={event => { setAmount(event.target.value); setError('') }} />
      <DateField label="Tanggal transaksi" max={getToday()} value={date} disabled={busy} onChange={value => { setDate(value); setError('') }} />
      {type !== 'income' && type !== 'iuran' && <label htmlFor="history-edit-bucket">Bucket<select id="history-edit-bucket" value={selectableBucketId} disabled={busy || type === 'savings_deposit'} onChange={event => setBucketId(event.target.value)}>
        {type === 'savings_deposit' ? buckets.filter(item => item.isSavings).map(item => <option key={item.id} value={item.id}>{item.name}</option>) : editableBuckets.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>}
      <TextField label="Catatan transaksi" value={note} maxLength={200} onChange={event => setNote(event.target.value)} />
      {error && <InlineError>{error}</InlineError>}
      <div className="history-actions"><Button type="submit" loading={busy}>Simpan perubahan</Button><Button variant="ghost" disabled={busy || phase !== 'idle'} onClick={() => setMode('view')}>Batal</Button></div>
    </form>}
    {mode === 'refund' && <form className="history-edit-form" onSubmit={event => event.preventDefault()}>
      <p>Refund mengurangi pengeluaran dan menambah saldo periode. Refund tersisa {rupiah(current.amount - (current.refundedAmount ?? 0))}.</p>
      <TextField label="Nominal refund" type="number" inputMode="numeric" min="1" step="1" max={current.amount - (current.refundedAmount ?? 0)} value={refundAmount} disabled={phase !== 'idle'} onChange={event => { setRefundAmount(event.target.value); setError('') }} />
      {error && <InlineError>{error}</InlineError>}
      <div className="history-actions"><FuseButton label="Simpan refund" doneLabel="Refund tersimpan" undoWindow={4000} commitOn="fuseEnd" settle="reset" onPhaseChange={setPhase} onSettled={onClose}
        beforeArm={async () => { const value = Number(refundAmount); if (!Number.isSafeInteger(value) || value <= 0 || value > current.amount - (current.refundedAmount ?? 0)) { setError('ERR_REFUND_INVALID - Periksa nominal refund.'); return false } try { await persistTransaction(await openDatabase(), { ...current, refundedAmount: (current.refundedAmount ?? 0) + value }, current, true); return true } catch (cause) { setError(cause instanceof Error ? cause.message : 'Refund belum dapat disimpan.'); return false } }}
        onCommit={saveRefund} onUndo={() => {}} getErrorMessage={cause => cause instanceof Error ? cause.message : 'Refund belum tersimpan.'} /><Button variant="ghost" disabled={busy || phase !== 'idle'} onClick={() => setMode('view')}>Batal</Button></div>
    </form>}
    {mode === 'delete' && <div className="history-edit-form"><p>Transaksi ini akan dihapus dari ringkasan. Perubahan saldo dan jatah akan dihitung ulang.</p>
      {error && <InlineError>{error}</InlineError>}
      <div className="history-actions"><FuseButton label="Ya, hapus" doneLabel="Transaksi dihapus" undoWindow={4000} commitOn="fuseEnd" settle="reset" onPhaseChange={setPhase} onSettled={onClose} beforeArm={async () => { try { await persistTransaction(await openDatabase(), { ...current, deleted: true }, current, true); return true } catch (cause) { setError(cause instanceof Error ? cause.message : 'Transaksi belum dapat dihapus.'); return false } }} onCommit={confirmDelete} onUndo={() => {}} getErrorMessage={cause => cause instanceof Error ? cause.message : 'Transaksi belum terhapus.'} /><Button variant="ghost" disabled={busy || phase !== 'idle'} onClick={() => setMode('view')}>Batal</Button></div>
    </div>}
  </Dialog>
}

export function HistoryScreen() {
  const rupiah = useRupiah()
  const transactions = useMoneeStore(state => state.transactions)
  const buckets = useMoneeStore(state => state.buckets)
  const categories = useMoneeStore(state => state.categories)
  const iuranName = categories.find(item => item.id === 'cat-iuran')?.name ?? 'Iuran / Cicilan'
  const profile = useMoneeStore(state => state.profile)
  const sweeps = useMoneeStore(state => state.sweeps)
  const [mode, setMode] = useState<PeriodMode>('month')
  const [offset, setOffset] = useState(0)
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all')
  const [bucketFilter, setBucketFilter] = useState('all')
  const [minimum, setMinimum] = useState('')
  const [maximum, setMaximum] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<Transaction | null>(null)
  const today = getToday()
  const customRange = Boolean(dateFrom || dateTo)
  const range = customRange
    ? { start: dateFrom || '0001-01-01', end: dateTo || today, key: 'custom' }
    : getRange(mode, today, offset, profile?.periodStartDay ?? 1, profile?.periodChanges)
  const mainTransactions = transactions.filter(isMainLedgerTransaction)
  const periodTransactions = mainTransactions.filter(transaction => isInPeriod(transaction.date, range))
  const summary = calcBalance(periodTransactions)
  const visibleTransactions = periodTransactions.filter(transaction => {
    if (typeFilter !== 'all' && transaction.type !== typeFilter) return false
    if (bucketFilter === 'iuran') {
      if (transaction.type !== 'iuran') return false
    } else if (bucketFilter !== 'all' && transaction.bucketId !== bucketFilter) return false
    if (minimum && transaction.amount < Number(minimum)) return false
    if (maximum && transaction.amount > Number(maximum)) return false
    if (dateFrom && transaction.date < dateFrom) return false
    if (dateTo && transaction.date > dateTo) return false
    if (query) {
      const bucketName = transactionPresentation(transaction, buckets, categories).name
      if (!`${transaction.note ?? ''} ${bucketName}`.toLocaleLowerCase('id-ID').includes(query.toLocaleLowerCase('id-ID'))) return false
    }
    return true
  }).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt)

  const groups = useMemo(() => {
    const map = new Map<DateStr, Transaction[]>()
    for (const transaction of visibleTransactions) {
      const group = map.get(transaction.date) ?? []
      group.push(transaction)
      map.set(transaction.date, group)
    }
    return [...map.entries()].map(([date, items]) => ({ date, items, totals: calcBalance(items) }))
  }, [visibleTransactions])

  const rangeLabel = customRange
    ? `${dateFrom ? displayDate(dateFrom, { day: 'numeric', month: 'short', year: 'numeric' }) : 'Awal pencatatan'} – ${displayDate(range.end, { day: 'numeric', month: 'short', year: 'numeric' })}`
    : mode === 'day'
    ? displayDate(range.start, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    : `${displayDate(range.start, { day: 'numeric', month: 'short' })} – ${displayDate(range.end, { day: 'numeric', month: 'short', year: 'numeric' })}`
  const canGoForward = !customRange && range.end < today
  const filterCount = [typeFilter !== 'all', bucketFilter !== 'all', Boolean(minimum || maximum), customRange, Boolean(query)].filter(Boolean).length
  const clearDates = () => { setDateFrom(''); setDateTo('') }
  const recentDays = (days: number) => { setDateFrom(shiftDay(today, 1 - days)); setDateTo(today) }
  const resetFilters = () => {
    setTypeFilter('all'); setBucketFilter('all')
    setMinimum(''); setMaximum(''); setDateFrom(''); setDateTo(''); setQuery('')
  }

  return <section className="history-screen" aria-label="Riwayat transaksi">
    <header className="history-header"><div><h1>Riwayat</h1><p>Semua pemasukan dan pengeluaran</p></div>{mainTransactions.length > 0 && <MascotCanvas mascotId={profile?.mascotId ?? 'mochi'} state="thinking" size={72} />}</header>
    <RubberSegment aria-label="Periode riwayat" items={[
      { value: 'day', label: 'Hari' }, { value: 'week', label: 'Minggu' },
      { value: 'month', label: 'Bulan' }, { value: 'year', label: 'Tahun' },
    ]} value={mode} onChange={value => { setMode(value as PeriodMode); setOffset(0); clearDates() }} />
    <div className="history-range">
      <button type="button" aria-label="Periode sebelumnya" disabled={customRange} onClick={() => setOffset(value => value - 1)}><ArrowLeft size={18} /></button>
      <div className="history-range-copy"><strong aria-live="polite">{rangeLabel}</strong>{customRange && <button type="button" className="history-range-reset" onClick={clearDates}>Kembali ke periode</button>}</div>
      <button type="button" aria-label="Periode selanjutnya" disabled={!canGoForward}
        onClick={() => setOffset(value => value + 1)}><ArrowRight size={18} /></button>
    </div>
    <section className="history-summary" aria-label="Ringkasan periode">
      <Card><span>Pemasukan</span><strong className="font-tabular">{rupiah(summary.totalIncome)}</strong></Card>
      <Card><span>Uang keluar</span><strong className="font-tabular">{rupiah(summary.totalExpense + summary.totalSavingsDeposit)}</strong>
        {summary.totalSavingsDeposit > 0 && <small>Termasuk setoran tabungan</small>}</Card>
      <Card><span>Sisa periode</span><strong className="font-tabular">{rupiah(summary.balance)}</strong></Card>
    </section>
    <div className="history-search">
      <Search size={17} className="history-search-icon" aria-hidden="true" />
      <label htmlFor="history-search-input" className="sr-only">Kata kunci</label>
      <input
        id="history-search-input"
        type="search"
        value={query}
        onChange={event => setQuery(event.target.value)}
        placeholder="Cari catatan atau bucket..."
      />
      {query && (
        <button type="button" className="history-search-clear" aria-label="Hapus pencarian" onClick={() => setQuery('')}>
          <X size={16} aria-hidden="true" />
        </button>
      )}
    </div>
    <details className="history-filters">
      <summary><SlidersHorizontal size={17} aria-hidden="true" /><span>Filter transaksi</span>{filterCount > 0 && <span className="history-filter-count" aria-label={`${filterCount} filter aktif`}>{filterCount}</span>}<ChevronDown size={17} aria-hidden="true" /></summary>
      <div className="history-filter-grid">
        <fieldset className="history-date-range">
          <legend>Rentang tanggal</legend>
          <div className="history-date-presets" role="group" aria-label="Pintasan tanggal">
            <button type="button" aria-pressed={dateFrom === shiftDay(today, -6) && dateTo === today} onClick={() => recentDays(7)}>7 hari terakhir</button>
            <button type="button" aria-pressed={dateFrom === shiftDay(today, -29) && dateTo === today} onClick={() => recentDays(30)}>30 hari terakhir</button>
            <button type="button" aria-pressed={!customRange && mode === 'month' && offset === 0} onClick={() => { clearDates(); setMode('month'); setOffset(0) }}>Periode ini</button>
          </div>
          <div className="history-date-fields">
            <DateField label="Dari tanggal" value={dateFrom} max={dateTo || today} onChange={setDateFrom} clearable />
            <DateField label="Sampai tanggal" value={dateTo} min={dateFrom || undefined} max={today} onChange={setDateTo} clearable />
          </div>
          {customRange && <p className="history-date-hint">Rentang pilihanmu berlaku untuk ringkasan dan daftar transaksi.</p>}
        </fieldset>
        <label htmlFor="history-type">Jenis transaksi<select id="history-type" aria-label="Filter tipe" value={typeFilter}
          onChange={event => setTypeFilter(event.target.value as TypeFilter)}>
          <option value="all">Semua jenis</option><option value="income">Pemasukan</option>
          <option value="expense">Pengeluaran</option><option value="savings_deposit">Setoran tabungan</option>
          <option value="debt_in">Hutang / Piutang masuk</option><option value="debt_out">Hutang / Piutang keluar</option>
          <option value="debt_transfer">Alokasi Kas Hutang</option>
        </select></label>
        <label htmlFor="history-bucket">Bucket<select id="history-bucket" aria-label="Filter bucket" value={bucketFilter}
          onChange={event => setBucketFilter(event.target.value)}>
          <option value="all">Semua bucket</option>
          <option value="iuran">{iuranName}</option>
          {buckets.map(bucket => <option key={bucket.id} value={bucket.id}>{bucket.name}</option>)}
        </select></label>
        <TextField label="Nominal minimum" type="number" min="0" value={minimum} onChange={event => setMinimum(event.target.value)} />
        <TextField label="Nominal maksimum" type="number" min="0" value={maximum} onChange={event => setMaximum(event.target.value)} />
        <Button variant="ghost" onClick={resetFilters}>Reset filter</Button>
      </div>
    </details>
    <details className="history-analytics">
      <summary><BarChart3 size={17} aria-hidden="true" /><span>Grafik periode</span><ChevronDown size={17} aria-hidden="true" /></summary>
      <div className="history-analytics-body">
        <p>Mengikuti periode dan filter yang kamu pilih.</p>
        <FinanceCharts transactions={visibleTransactions} buckets={buckets} />
      </div>
    </details>
    <section className="history-list" aria-label="Daftar riwayat">
      {groups.length > 0 ? groups.map(group => <section className="history-day" key={group.date} aria-label={displayDate(group.date, { weekday: 'long', day: 'numeric', month: 'long' })}>
        <header><h2>{displayDate(group.date, { weekday: 'long', day: 'numeric', month: 'short' })}</h2>
          <span className="font-tabular">{rupiah(group.totals.balance)}</span></header>
        <Card><ul>{group.items.map(transaction => {
          const incoming = transaction.type === 'income' || transaction.type === 'debt_in' || transaction.type === 'debt_transfer'
          const presentation = transactionPresentation(transaction, buckets, categories)
          const label = presentation.name
          return <li key={transaction.id}>
            <button type="button" className="history-transaction" onClick={() => setSelected(transaction)}
              aria-label={`${label}${transaction.note ? `, ${transaction.note}` : ''}, ${rupiah(transaction.amount - (transaction.type === 'expense' ? transaction.refundedAmount ?? 0 : 0))}${transaction.refundedAmount ? `, refund ${rupiah(transaction.refundedAmount)}` : ''}`}>
              <span className={`history-transaction-icon${incoming ? ' is-income' : ''}`} style={{ background: presentation.color }} aria-hidden="true">
                <CategoryIcon name={presentation.icon} size={18} />
              </span>
              <span className="history-transaction-copy"><strong>{label}</strong>{transaction.note && <small>{transaction.note}</small>}
                {!!transaction.refundedAmount && <small>Refund {rupiah(transaction.refundedAmount)} · awal {rupiah(transaction.amount)}</small>}</span>
              <strong className={`font-tabular ${incoming ? 'history-amount-income' : 'history-amount-expense'}`}>{incoming ? '+' : '−'}{rupiah(transaction.amount - (transaction.type === 'expense' ? transaction.refundedAmount ?? 0 : 0))}</strong>
            </button>
          </li>
        })}</ul></Card>
      </section>) : <div className={`history-empty${periodTransactions.length === 0 ? ' history-empty--initial' : ''}`}>
        {periodTransactions.length === 0 && <div className="history-empty-blob"><MascotCanvas mascotId={profile?.mascotId ?? 'mochi'} state="idle" size={144} /></div>}
        <h2>{periodTransactions.length === 0 ? 'Belum ada transaksi' : 'Tidak ada transaksi yang cocok'}</h2>
        <p>{periodTransactions.length === 0 ? 'Yuk, catat pengeluaran pertamamu. Mulai dari kopi, ojek, atau makan siang.' : 'Coba ubah atau reset filter transaksi.'}</p>
        {periodTransactions.length === 0 && <><Button onClick={() => window.dispatchEvent(new CustomEvent('monee:quick-add'))}>Tambah transaksi pertama</Button><p>{profile?.mascotId === 'luna' ? 'Luna' : profile?.mascotId === 'bumi' ? 'Bumi' : 'Mochi'} akan menjaga sisanya dulu.</p></>}
        {periodTransactions.length > 0 && <Button variant="secondary" onClick={resetFilters}>Reset filter</Button>}
      </div>}
    </section>
    {selected && <TransactionDetail transaction={selected} locked={isPeriodLocked(
      getConfiguredPeriod(selected.date, profile?.periodStartDay ?? 1, profile?.periodChanges).key,
      sweeps,
    )} onClose={() => setSelected(null)} />}
  </section>
}
