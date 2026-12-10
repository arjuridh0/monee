import { useId, useState, type FormEvent } from 'react'
import { Button, TextField, Toggle } from '@/components/ui/controls'
import { DateField } from '@/components/ui/DateField'
import { Dialog } from '@/components/ui/Dialog'
import { InlineError } from '@/components/ui/feedback'
import { RubberSegment } from '@/components/reactbits/RubberSegment'
import { getToday } from '@/core/finance/period'
import type { DebtDirection, DebtSource } from '@/core/finance/types'
import { useRupiah } from '@/hooks/useRupiah'
import { useMoneeStore } from '@/store'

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
  const rupiah = useRupiah()
  const snapshot = useMoneeStore(state => state.snapshot)
  const createDebt = useMoneeStore(state => state.createDebt)

  const [direction, setDirection] = useState<DebtDirection>(initialDirection)
  const [personName, setPersonName] = useState('')
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(getToday())
  const [dueDate, setDueDate] = useState('')
  const [whatsapp, setWhatsapp] = useState('')
  const [note, setNote] = useState('')
  const [affectBalance, setAffectBalance] = useState(true)
  const [source, setSource] = useState<DebtSource>('main')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const mainBalance = snapshot?.balance.balance ?? 0
  const sisaBalance = snapshot?.savings.sisaBalance ?? 0
  const allocBalance = snapshot?.savings.allocationBalance ?? 0

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const parsedAmount = Number(amount)
    if (!personName.trim()) {
      setError('Isi nama orang dulu, ya.')
      return
    }
    if (!Number.isSafeInteger(parsedAmount) || parsedAmount <= 0) {
      setError('Nominal harus rupiah utuh lebih dari 0.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await createDebt({
        direction,
        personName: personName.trim(),
        amount: parsedAmount,
        date,
        ...(dueDate ? { dueDate } : {}),
        ...(whatsapp.trim() ? { whatsapp: whatsapp.trim() } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
        affectBalance,
        ...(affectBalance ? { source } : {}),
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
          onChange={value => { setDirection(value as DebtDirection); setError('') }}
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
              ? 'Saldo akan langsung terupdate & tercatat di Riwayat tanpa mengubah persen jatah bucket bulan ini.'
              : 'Hanya mencatat di buku hutang/piutang (cocok untuk hutang lama sebelum pakai Monee).'}
          </small>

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
