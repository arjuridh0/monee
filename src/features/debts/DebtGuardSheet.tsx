import { useMemo, useState } from 'react'
import { Check, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/controls'
import { Dialog } from '@/components/ui/Dialog'
import { InlineError } from '@/components/ui/feedback'
import { CategoryIcon } from '@/components/ui/CategoryIcon'
import { calcDebtCapacity } from '@/core/finance/debts'
import { isInPeriod } from '@/core/finance/period'
import { useRupiah } from '@/hooks/useRupiah'
import { useMoneeStore } from '@/store'

export function DebtGuardSheet({
  onClose,
  onSaved,
}: {
  onClose: () => void
  onSaved?: (message: string) => void
}) {
  const rupiah = useRupiah()
  const profile = useMoneeStore(state => state.profile)
  const buckets = useMoneeStore(state => state.buckets)
  const transactions = useMoneeStore(state => state.transactions)
  const snapshot = useMoneeStore(state => state.snapshot)
  const saveDebtProtectedBuckets = useMoneeStore(state => state.saveDebtProtectedBuckets)

  const initialIds = profile?.debtProtectedBucketIds ?? []
  const [selectedIds, setSelectedIds] = useState<string[]>(initialIds)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const spendingBuckets = useMemo(
    () => buckets.filter(b => !b.isSavings && b.allocPercent > 0).sort((a, b) => a.sortOrder - b.sortOrder),
    [buckets],
  )

  const progressById = useMemo(
    () => new Map((snapshot?.buckets ?? []).map(item => [item.bucket.id, item])),
    [snapshot?.buckets],
  )

  const previewCapacity = useMemo(() => {
    if (!snapshot) return null
    const periodTxs = transactions.filter(tx => !tx.deleted && isInPeriod(tx.date, snapshot.period))
    return calcDebtCapacity({
      periodTxs,
      buckets,
      savings: snapshot.savings,
      kasBalance: snapshot.debts.kasBalance,
      protectedBucketIds: selectedIds,
    })
  }, [snapshot, transactions, buckets, selectedIds])

  function toggleBucket(id: string) {
    setSelectedIds(prev => (prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]))
    setError('')
  }

  async function save() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await saveDebtProtectedBuckets(selectedIds)
      onSaved?.(
        selectedIds.length > 0
          ? `Batas aman hutang aktif untuk ${selectedIds.length} bucket.`
          : 'Batas aman bucket dimatikan.',
      )
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Pengaturan batas aman belum tersimpan.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      sheet
      title="Atur Batas Aman Hutang"
      onClose={() => { if (!busy) onClose() }}
      footer={
        <div className="debt-dialog-actions">
          <Button type="button" loading={busy} onClick={() => { void save() }}>
            Simpan batas aman
          </Button>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            Batal
          </Button>
        </div>
      }
    >
      <div className="debt-guard-sheet">
        <p className="debt-form__hint">
          Pilih bucket bulanan yang <strong>tidak boleh terganggu</strong> saat meminjamkan uang atau membayar hutang dari Dana Utama. Jika melebihi batas aman, Monee akan memblokir pemakaian Dana Utama.
        </p>

        <div className="debt-guard-list" role="group" aria-label="Pilih bucket terlindungi">
          {spendingBuckets.map(bucket => {
            const checked = selectedIds.includes(bucket.id)
            const prog = progressById.get(bucket.id)
            return (
              <button
                key={bucket.id}
                type="button"
                role="checkbox"
                aria-checked={checked}
                className={`debt-guard-item${checked ? ' is-checked' : ''}`}
                disabled={busy}
                onClick={() => toggleBucket(bucket.id)}
              >
                <span className="debt-guard-item__icon" style={{ background: bucket.color }} aria-hidden="true">
                  <CategoryIcon name={bucket.icon} size={17} />
                </span>
                <div className="debt-guard-item__copy">
                  <strong>{bucket.name}</strong>
                  <small className="font-tabular">
                    {bucket.allocPercent}% · Jatah {rupiah(prog?.budgetAmount ?? 0)} · Terpakai {rupiah(prog?.spentAmount ?? 0)}
                  </small>
                </div>
                <span className={`debt-guard-check${checked ? ' is-checked' : ''}`} aria-hidden="true">
                  {checked && <Check size={14} />}
                </span>
              </button>
            )
          })}
        </div>

        {previewCapacity && (
          <div className="debt-guard-preview" aria-live="polite">
            <div className="debt-guard-preview__title">
              <ShieldCheck size={16} aria-hidden="true" />
              <span>Simulasi batas aman hari ini</span>
            </div>
            <div className="debt-guard-preview__grid">
              <div>
                <span>Dana Utama aman</span>
                <strong className="font-tabular">{rupiah(previewCapacity.maxFromMain)}</strong>
                <small className="font-tabular">dari saldo {rupiah(previewCapacity.mainBalance)}</small>
              </div>
              <div>
                <span>Total maksimal keluar</span>
                <strong className="font-tabular">{rupiah(previewCapacity.totalSafeMax)}</strong>
                <small>Kas + Dana Utama aman + Tabungan</small>
              </div>
            </div>
          </div>
        )}

        {error && <InlineError>{error}</InlineError>}
      </div>
    </Dialog>
  )
}
