import { useId, useState, type FormEvent } from 'react'
import { Button, TextField, Toggle } from '@/components/ui/controls'
import { DateField } from '@/components/ui/DateField'
import { Dialog } from '@/components/ui/Dialog'
import { InlineError } from '@/components/ui/feedback'
import { getToday } from '@/core/finance/period'
import type { DebtProgress, DebtSource } from '@/core/finance/types'
import { useRupiah } from '@/hooks/useRupiah'
import { useMoneeStore } from '@/store'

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

  const [amount, setAmount] = useState(String(remainingAmount))
  const [date, setDate] = useState(getToday())
  const [note, setNote] = useState('')
  const [affectBalance, setAffectBalance] = useState(true)
  const [source, setSource] = useState<DebtSource>(debt.source ?? 'main')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const mainBalance = snapshot?.balance.balance ?? 0
  const sisaBalance = snapshot?.savings.sisaBalance ?? 0
  const allocBalance = snapshot?.savings.allocationBalance ?? 0

  const quickPresets = [
    { label: '25%', value: Math.max(1, Math.round(remainingAmount * 0.25)) },
    { label: '50%', value: Math.max(1, Math.round(remainingAmount * 0.5)) },
    { label: 'Lunas', value: remainingAmount },
  ]

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const parsed = Number(amount)
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
      setError('Nominal pembayaran harus lebih dari 0.')
      return
    }
    if (parsed > remainingAmount) {
      setError(`Maksimal ${rupiah(remainingAmount)} sesuai sisa yang belum lunas.`)
      return
    }
    setBusy(true)
    setError('')
    try {
      await recordDebtPayment({
        debtId: debt.id,
        amount: parsed,
        date,
        ...(note.trim() ? { note: note.trim() } : {}),
        affectBalance,
        ...(affectBalance ? { source } : {}),
      })
      const isFull = parsed === remainingAmount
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
              onClick={() => { setAmount(String(preset.value)); setError('') }}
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
            label={isPayable ? 'Potong dari saldo sekarang' : 'Masukkan ke saldo sekarang'}
            checked={affectBalance}
            disabled={busy}
            onChange={checked => { setAffectBalance(checked); setError('') }}
          />
          {affectBalance && (
            <div className="debt-source-grid" role="radiogroup" aria-label="Sumber atau tujuan dana">
              <button
                type="button"
                role="radio"
                aria-checked={source === 'main'}
                className={`debt-source-chip${source === 'main' ? ' is-active' : ''}`}
                disabled={busy}
                onClick={() => setSource('main')}
              >
                <strong>Saldo utama</strong>
                <span className="font-tabular">{rupiah(mainBalance)}</span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={source === 'sisa'}
                className={`debt-source-chip${source === 'sisa' ? ' is-active' : ''}`}
                disabled={busy}
                onClick={() => setSource('sisa')}
              >
                <strong>Tabungan Sisa</strong>
                <span className="font-tabular">{rupiah(sisaBalance)}</span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={source === 'allocation'}
                className={`debt-source-chip${source === 'allocation' ? ' is-active' : ''}`}
                disabled={busy}
                onClick={() => setSource('allocation')}
              >
                <strong>Allocation</strong>
                <span className="font-tabular">{rupiah(allocBalance)}</span>
              </button>
            </div>
          )}
        </div>

        {error && <InlineError>{error}</InlineError>}
      </form>
    </Dialog>
  )
}
