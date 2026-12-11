import { useId, useState, type FormEvent } from 'react'
import { Button, TextField } from '@/components/ui/controls'
import { DateField } from '@/components/ui/DateField'
import { Dialog } from '@/components/ui/Dialog'
import { InlineError } from '@/components/ui/feedback'
import { getToday } from '@/core/finance/period'
import type { SavingsSource } from '@/core/finance/types'
import { useRupiah } from '@/hooks/useRupiah'
import { useMoneeStore } from '@/store'

type TransferTarget = 'main' | SavingsSource

export function DebtTransferDialog({
  onClose,
  onSaved,
}: {
  onClose: () => void
  onSaved?: (message: string) => void
}) {
  const formId = useId()
  const rupiah = useRupiah()
  const snapshot = useMoneeStore(state => state.snapshot)
  const transferDebtFund = useMoneeStore(state => state.transferDebtFund)

  const kasBalance = snapshot?.debts.kasBalance ?? 0
  const [amount, setAmount] = useState(kasBalance > 0 ? String(kasBalance) : '')
  const [target, setTarget] = useState<TransferTarget>('main')
  const [date, setDate] = useState(getToday())
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const presets = kasBalance > 0
    ? [
      { label: '25%', value: Math.max(1, Math.round(kasBalance * 0.25)) },
      { label: '50%', value: Math.max(1, Math.round(kasBalance * 0.5)) },
      { label: 'Semua', value: kasBalance },
    ]
    : []

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const parsed = Number(amount)
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
      setError('Nominal alokasi harus lebih dari 0.')
      return
    }
    if (parsed > kasBalance) {
      setError(`Maksimal ${rupiah(kasBalance)} sesuai saldo Kas Hutang.`)
      return
    }
    setBusy(true)
    setError('')
    try {
      await transferDebtFund({
        amount: parsed,
        date,
        target,
        ...(note.trim() ? { note: note.trim() } : {}),
      })
      const targetName = target === 'main' ? 'Dana Utama' : target === 'sisa' ? 'Tabungan Sisa' : 'Tabungan Rencana'
      onSaved?.(`${rupiah(parsed)} dialokasikan ke ${targetName}.`)
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Alokasi belum tersimpan. Coba lagi.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      sheet
      title="Alokasikan Kas Hutang"
      onClose={() => { if (!busy) onClose() }}
      footer={
        <div className="debt-dialog-actions">
          <Button type="submit" form={formId} loading={busy} disabled={kasBalance <= 0}>
            Pindahkan dana
          </Button>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            Batal
          </Button>
        </div>
      }
    >
      <form id={formId} className="debt-form" noValidate onSubmit={event => { void submit(event) }}>
        <div className="debt-remaining-banner">
          <span>Saldo Kas Hutang tersedia</span>
          <strong className="font-tabular">{rupiah(kasBalance)}</strong>
        </div>

        <p className="debt-form__hint">
          Pindahkan dana kembalian piutang ke Dana Utama (menambah jatah bucket periode ini) atau simpan ke Tabungan.
        </p>

        {presets.length > 0 && (
          <div className="debt-quick-chips" role="group" aria-label="Pilih nominal cepat">
            {presets.map(preset => (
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
        )}

        <TextField
          label="Nominal yang dipindahkan (Rp)"
          type="number"
          inputMode="numeric"
          min="1"
          max={kasBalance}
          step="1"
          value={amount}
          required
          disabled={busy || kasBalance <= 0}
          onChange={event => { setAmount(event.target.value); setError('') }}
        />

        <div className="debt-balance-box">
          <strong className="debt-transfer-label">Tujuan alokasi dana</strong>
          <div className="debt-source-grid debt-source-grid--three" role="radiogroup" aria-label="Tujuan alokasi Kas Hutang">
            <button
              type="button"
              role="radio"
              aria-checked={target === 'main'}
              className={`debt-source-chip${target === 'main' ? ' is-active' : ''}`}
              disabled={busy}
              onClick={() => setTarget('main')}
            >
              <strong>Dana Utama</strong>
              <small>Masuk dana belanja periode ini</small>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={target === 'sisa'}
              className={`debt-source-chip${target === 'sisa' ? ' is-active' : ''}`}
              disabled={busy}
              onClick={() => setTarget('sisa')}
            >
              <strong>Tabungan Sisa</strong>
              <small>Dana darurat & cadangan</small>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={target === 'allocation'}
              className={`debt-source-chip${target === 'allocation' ? ' is-active' : ''}`}
              disabled={busy}
              onClick={() => setTarget('allocation')}
            >
              <strong>Tabungan Rencana</strong>
              <small>Tambah dana tujuan impian</small>
            </button>
          </div>
        </div>

        <DateField
          label="Tanggal alokasi"
          value={date}
          max={getToday()}
          disabled={busy}
          onChange={next => { setDate(next); setError('') }}
        />

        <TextField
          label="Catatan (opsional)"
          placeholder="Misal: Tambah dana belanja minggu ini"
          value={note}
          maxLength={200}
          disabled={busy}
          onChange={event => setNote(event.target.value)}
        />

        {error && <InlineError>{error}</InlineError>}
      </form>
    </Dialog>
  )
}
