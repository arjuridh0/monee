import { useId, useState, type FormEvent } from 'react'
import { Button, TextField, Toggle } from '@/components/ui/controls'
import { DateField } from '@/components/ui/DateField'
import { Dialog } from '@/components/ui/Dialog'
import { InlineError } from '@/components/ui/feedback'
import { EMPTY_DEBT_CAPACITY } from '@/core/finance/debts'
import { getToday } from '@/core/finance/period'
import type { DebtProgress, DebtSource } from '@/core/finance/types'
import { useRupiah } from '@/hooks/useRupiah'
import { useMoneeStore } from '@/store'
import { DebtSourcePicker } from './DebtSourcePicker'
import { buildAutoSplits, parseSplitRecord } from './source-helpers'

const EMPTY_SPLITS: Record<DebtSource, string> = {
  debt_fund: '',
  main: '',
  sisa: '',
  allocation: '',
}

export function DebtPaymentDialog({
  item,
  onClose,
  onSaved,
}: {
  item: DebtProgress
  onClose: () => void
  onSaved?: (message: string) => void
}) {
  const formId = useId()
  const rupiah = useRupiah()
  const snapshot = useMoneeStore(state => state.snapshot)
  const recordDebtPayment = useMoneeStore(state => state.recordDebtPayment)

  const { debt, remainingAmount } = item
  const isPayable = debt.direction === 'payable'
  const capacity = snapshot?.debts.capacity ?? EMPTY_DEBT_CAPACITY

  const defaultSource: DebtSource = isPayable
    ? (capacity.debtFundBalance > 0 ? 'debt_fund' : (debt.source ?? 'main'))
    : 'debt_fund'

  const [amount, setAmount] = useState(String(remainingAmount))
  const [date, setDate] = useState(getToday())
  const [note, setNote] = useState('')
  const [affectBalance, setAffectBalance] = useState(true)
  const [source, setSource] = useState<DebtSource>(defaultSource)
  const [multiMode, setMultiMode] = useState(false)
  const [splitAmounts, setSplitAmounts] = useState<Record<DebtSource, string>>(EMPTY_SPLITS)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const parsedAmount = Number(amount)
  const validAmount = Number.isSafeInteger(parsedAmount) && parsedAmount > 0 ? parsedAmount : 0

  const quickPresets = [
    { label: '25%', value: Math.max(1, Math.round(remainingAmount * 0.25)) },
    { label: '50%', value: Math.max(1, Math.round(remainingAmount * 0.5)) },
    { label: 'Lunas', value: remainingAmount },
  ]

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
    if (!validAmount) {
      setError('Nominal pembayaran harus lebih dari 0.')
      return
    }
    if (validAmount > remainingAmount) {
      setError(`Maksimal ${rupiah(remainingAmount)} sesuai sisa yang belum lunas.`)
      return
    }

    let splits = undefined
    if (affectBalance && isPayable && multiMode) {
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
      await recordDebtPayment({
        debtId: debt.id,
        amount: validAmount,
        date,
        ...(note.trim() ? { note: note.trim() } : {}),
        affectBalance,
        ...(affectBalance ? (splits ? { splits } : { source }) : {}),
      })
      const isFull = validAmount === remainingAmount
      onSaved?.(
        isFull
          ? (isPayable ? `Hutang ke ${debt.personName} lunas!` : `Piutang dari ${debt.personName} lunas!`)
          : 'Cicilan berhasil dicatat.',
      )
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Cicilan belum tersimpan. Coba lagi.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      sheet
      title={isPayable ? `Bayar hutang · ${debt.personName}` : `Terima piutang · ${debt.personName}`}
      onClose={() => { if (!busy) onClose() }}
      footer={
        <div className="debt-dialog-actions">
          <Button type="submit" form={formId} loading={busy}>
            Simpan pembayaran
          </Button>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            Batal
          </Button>
        </div>
      }
    >
      <form id={formId} className="debt-form" noValidate onSubmit={event => { void submit(event) }}>
        <div className="debt-remaining-banner">
          <span>Sisa belum lunas</span>
          <strong className="font-tabular">{rupiah(remainingAmount)}</strong>
        </div>

        <div className="debt-quick-chips" role="group" aria-label="Pilih nominal cepat">
          {quickPresets.map(preset => (
            <button
              key={preset.label}
              type="button"
              className={`debt-quick-chip${Number(amount) === preset.value ? ' is-active' : ''}`}
              disabled={busy}
              onClick={() => {
                setAmount(String(preset.value))
                if (multiMode && isPayable) setSplitAmounts(buildAutoSplits(preset.value, capacity))
                setError('')
              }}
            >
              {preset.label} · {rupiah(preset.value)}
            </button>
          ))}
        </div>

        <TextField
          label="Nominal pembayaran / cicilan (Rp)"
          type="number"
          inputMode="numeric"
          min="1"
          max={remainingAmount}
          step="1"
          value={amount}
          required
          disabled={busy}
          onChange={event => { setAmount(event.target.value); setError('') }}
        />

        <DateField
          label="Tanggal pembayaran"
          value={date}
          max={getToday()}
          disabled={busy}
          onChange={next => { setDate(next); setError('') }}
        />

        <TextField
          label="Catatan cicilan (opsional)"
          placeholder="Misal: Transfer BCA cicilan ke-1"
          value={note}
          maxLength={200}
          disabled={busy}
          onChange={event => { setNote(event.target.value); setError('') }}
        />

        <div className="debt-balance-box">
          <Toggle
            label={isPayable ? 'Potong dari saldo sekarang' : 'Masukkan ke saldo / Kas Hutang'}
            checked={affectBalance}
            disabled={busy}
            onChange={checked => { setAffectBalance(checked); setError('') }}
          />
          <small className="debt-balance-box__desc">
            {affectBalance
              ? isPayable
                ? 'Pilih sumber dana pembayaran atau gabungkan beberapa sumber jika satu saldo belum cukup.'
                : 'Default masuk ke Kas Hutang agar jatah belanja bulan ini tetap rapi — bisa dialokasikan kapan saja.'
              : 'Hanya mengurangi sisa catatan hutang/piutang tanpa mengubah saldo.'}
          </small>

          {affectBalance && (
            <DebtSourcePicker
              mode={isPayable ? 'outflow' : 'inflow'}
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
