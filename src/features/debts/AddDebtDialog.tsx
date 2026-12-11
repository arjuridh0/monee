import { useId, useState, type FormEvent } from 'react'
import { Button, TextField, Toggle } from '@/components/ui/controls'
import { DateField } from '@/components/ui/DateField'
import { Dialog } from '@/components/ui/Dialog'
import { InlineError } from '@/components/ui/feedback'
import { RubberSegment } from '@/components/reactbits/RubberSegment'
import { EMPTY_DEBT_CAPACITY } from '@/core/finance/debts'
import { getToday } from '@/core/finance/period'
import type { DebtDirection, DebtSource } from '@/core/finance/types'
import { useMoneeStore } from '@/store'
import { DebtSourcePicker } from './DebtSourcePicker'
import { buildAutoSplits, parseSplitRecord } from './source-helpers'

const EMPTY_SPLITS: Record<DebtSource, string> = {
  debt_fund: '',
  main: '',
  sisa: '',
  allocation: '',
}

export function AddDebtDialog({
  initialDirection = 'payable',
  onClose,
  onSaved,
}: {
  initialDirection?: DebtDirection
  onClose: () => void
  onSaved?: (message: string) => void
}) {
  const formId = useId()
  const snapshot = useMoneeStore(state => state.snapshot)
  const createDebt = useMoneeStore(state => state.createDebt)

  const capacity = snapshot?.debts.capacity ?? EMPTY_DEBT_CAPACITY

  const [direction, setDirection] = useState<DebtDirection>(initialDirection)
  const [personName, setPersonName] = useState('')
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(getToday())
  const [dueDate, setDueDate] = useState('')
  const [whatsapp, setWhatsapp] = useState('')
  const [note, setNote] = useState('')
  const [affectBalance, setAffectBalance] = useState(true)
  const [source, setSource] = useState<DebtSource>('main')
  const [multiMode, setMultiMode] = useState(false)
  const [splitAmounts, setSplitAmounts] = useState<Record<DebtSource, string>>(EMPTY_SPLITS)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const parsedAmount = Number(amount)
  const validAmount = Number.isSafeInteger(parsedAmount) && parsedAmount > 0 ? parsedAmount : 0
  const isOutflow = direction === 'receivable'

  function handleMultiModeChange(next: boolean) {
    setMultiMode(next)
    setError('')
    if (next && validAmount > 0) {
      setSplitAmounts(buildAutoSplits(validAmount, capacity))
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    if (!personName.trim()) {
      setError('Isi nama orang dulu, ya.')
      return
    }
    if (!validAmount) {
      setError('Nominal harus rupiah utuh lebih dari 0.')
      return
    }

    let splits = undefined
    if (affectBalance && isOutflow && multiMode) {
      splits = parseSplitRecord(splitAmounts)
      const splitSum = splits.reduce((sum, leg) => sum + leg.amount, 0)
      if (splits.length === 0 || splitSum !== validAmount) {
        setError('Total gabungan sumber dana harus sama persis dengan nominal.')
        return
      }
    }

    setBusy(true)
    setError('')
    try {
      await createDebt({
        direction,
        personName: personName.trim(),
        amount: validAmount,
        date,
        ...(dueDate ? { dueDate } : {}),
        ...(whatsapp.trim() ? { whatsapp: whatsapp.trim() } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
        affectBalance,
        ...(affectBalance ? (splits ? { splits } : { source }) : {}),
      })
      onSaved?.(direction === 'payable' ? 'Catatan hutang tersimpan.' : 'Catatan piutang tersimpan.')
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Catatan belum tersimpan. Coba lagi.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      sheet
      title="Catat Hutang / Piutang"
      onClose={() => { if (!busy) onClose() }}
      footer={
        <div className="debt-dialog-actions">
          <Button type="submit" form={formId} loading={busy}>
            Simpan catatan
          </Button>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            Batal
          </Button>
        </div>
      }
    >
      <form id={formId} className="debt-form" noValidate onSubmit={event => { void submit(event) }}>
        <RubberSegment
          aria-label="Jenis catatan"
          value={direction}
          disabled={busy}
          onChange={value => {
            setDirection(value as DebtDirection)
            setMultiMode(false)
            setError('')
          }}
          items={[
            { value: 'payable', label: 'Hutang saya' },
            { value: 'receivable', label: 'Piutang orang' },
          ]}
        />

        <p className="debt-form__hint">
          {direction === 'payable'
            ? 'Kamu meminjam uang dari orang lain (uang masuk sekarang, nanti perlu dibayar kembali).'
            : 'Kamu meminjamkan uang ke orang lain (uang keluar sekarang, nanti diterima kembali).'}
        </p>

        <TextField
          label={direction === 'payable' ? 'Pinjam dari siapa?' : 'Dipinjamkan ke siapa?'}
          placeholder="Misal: Budi, Rina, Warung Pak Eko"
          value={personName}
          maxLength={60}
          autoFocus
          required
          disabled={busy}
          onChange={event => { setPersonName(event.target.value); setError('') }}
        />

        <TextField
          label="Nominal (Rp)"
          type="number"
          inputMode="numeric"
          min="1"
          step="1"
          placeholder="200000"
          value={amount}
          required
          disabled={busy}
          onChange={event => { setAmount(event.target.value); setError('') }}
        />

        <div className="debt-form__row">
          <DateField
            label="Tanggal"
            value={date}
            max={getToday()}
            disabled={busy}
            onChange={next => { setDate(next); setError('') }}
          />
          <DateField
            label="Jatuh tempo (opsional)"
            value={dueDate}
            min={date || undefined}
            disabled={busy}
            clearable
            onChange={next => { setDueDate(next); setError('') }}
          />
        </div>

        <TextField
          label="No. WhatsApp (opsional)"
          type="tel"
          inputMode="tel"
          placeholder="0812xxxx — untuk tombol pengingat cepat"
          value={whatsapp}
          maxLength={32}
          disabled={busy}
          onChange={event => { setWhatsapp(event.target.value); setError('') }}
        />

        <TextField
          label="Catatan (opsional)"
          placeholder="Misal: Talangan makan siang atau pinjaman darurat"
          value={note}
          maxLength={200}
          disabled={busy}
          onChange={event => { setNote(event.target.value); setError('') }}
        />

        <div className="debt-balance-box">
          <Toggle
            label={direction === 'payable' ? 'Masukkan uang ke saldo sekarang' : 'Potong dari saldo sekarang'}
            checked={affectBalance}
            disabled={busy}
            onChange={checked => { setAffectBalance(checked); setError('') }}
          />
          <small className="debt-balance-box__desc">
            {affectBalance
              ? isOutflow
                ? 'Uang keluar dari Dana Utama otomatis menyesuaikan dana bersih bulanan. Pilih satu sumber atau gabungkan beberapa sumber.'
                : 'Saldo akan langsung terupdate sesuai tujuan yang kamu pilih.'
              : 'Hanya mencatat di buku hutang/piutang (cocok untuk hutang lama sebelum pakai Monee).'}
          </small>

          {affectBalance && (
            <DebtSourcePicker
              mode={isOutflow ? 'outflow' : 'inflow'}
              totalAmount={validAmount}
              capacity={capacity}
              multiMode={multiMode}
              onMultiModeChange={handleMultiModeChange}
              source={source}
              onSourceChange={next => { setSource(next); setError('') }}
              splitAmounts={splitAmounts}
              onSplitAmountChange={(src, val) => {
                setSplitAmounts(prev => ({ ...prev, [src]: val }))
                setError('')
              }}
              onAutoFill={() => {
                setSplitAmounts(buildAutoSplits(validAmount, capacity))
                setError('')
              }}
              disabled={busy}
            />
          )}
        </div>

        {error && <InlineError>{error}</InlineError>}
      </form>
    </Dialog>
  )
}
