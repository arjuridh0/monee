import { useId, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Check, ChevronDown, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { Button, TextField, Toggle } from '@/components/ui/controls'
import { CategoryIcon } from '@/components/ui/CategoryIcon'
import { ColorPicker, IconPicker } from '@/components/ui/IconPicker'
import { Dialog } from '@/components/ui/Dialog'
import { InlineError } from '@/components/ui/feedback'
import { DEFAULT_BUCKETS } from '@/core/db/repositories'
import type { Bucket } from '@/core/finance/types'
import { useMoneeStore } from '@/store'

export function BucketManagerSheet({ onClose, onSaved }: { onClose: () => void; onSaved?: () => void }) {
  const formId = useId()
  const [baseline] = useState(() => useMoneeStore.getState().buckets.map(item => ({ ...item })))
  const [buckets, setBuckets] = useState(() => [...baseline].sort((a, b) => a.sortOrder - b.sortOrder))
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const total = buckets.reduce((sum, item) => sum + (Number.isFinite(item.allocPercent) ? item.allocPercent : 0), 0)
  const diff = Number((100 - total).toFixed(2))
  const isTotalValid = Math.abs(total - 100) <= 1e-8
    && buckets.every(item => Number.isFinite(item.allocPercent) && item.allocPercent >= 0 && item.allocPercent <= 100 && item.name.trim().length > 0)

  function update(id: string, patch: Partial<Bucket>) {
    setBuckets(items => items.map(item => item.id === id ? { ...item, ...patch } : item))
    setError('')
  }

  function applyPreset() {
    setError('')
    setBuckets(items => {
      const defaultsById = new Map(DEFAULT_BUCKETS.map(item => [item.id, item]))
      const matched = items.filter(item => defaultsById.has(item.id))
      if (matched.length === DEFAULT_BUCKETS.length && items.length === DEFAULT_BUCKETS.length) {
        return items.map(item => {
          const preset = defaultsById.get(item.id)!
          return { ...item, allocPercent: preset.allocPercent, allowOverbudget: preset.allowOverbudget }
        })
      }
      // Distribute cleanly across custom bucket counts while keeping Tabungan at 25% if possible.
      const count = items.length
      if (count === 0) return items
      const savings = items.find(item => item.isSavings)
      const savingsPct = savings ? Math.min(25, Math.floor(100 / count) + 5) : 0
      const restCount = Math.max(1, count - (savings ? 1 : 0))
      const basePct = Math.floor((100 - savingsPct) / restCount)
      let remainder = 100 - savingsPct - basePct * restCount
      return items.map(item => {
        if (item.isSavings) return { ...item, allocPercent: savingsPct, allowOverbudget: true }
        const extra = remainder > 0 ? 1 : 0
        if (remainder > 0) remainder -= 1
        return { ...item, allocPercent: basePct + extra, allowOverbudget: false }
      })
    })
  }

  function addBucket() {
    const newId = `bucket-${crypto.randomUUID()}`
    const remaining = Math.max(0, Number((100 - total).toFixed(1)))
    setBuckets(items => [...items, {
      id: newId,
      name: 'Bucket baru',
      icon: 'shapes',
      color: '#DDE9F7',
      allocPercent: remaining,
      sortOrder: items.length,
      isSavings: false,
      allowOverbudget: false,
    }])
    setExpandedId(newId)
    setError('')
  }

  async function save(event: React.FormEvent) {
    event.preventDefault()
    if (busy || !isTotalValid) return
    setBusy(true)
    setError('')
    try {
      await useMoneeStore.getState().saveBuckets(
        buckets.map((item, index) => ({ ...item, name: item.name.trim(), sortOrder: index })),
        baseline,
      )
      if (onSaved) onSaved()
      else onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Bucket belum bisa disimpan.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      sheet
      title="Bucket & Alokasi"
      onClose={() => { if (!busy) onClose() }}
      footer={
        <div className="settings-dialog-actions">
          <Button type="submit" form={formId} loading={busy} disabled={!isTotalValid}>
            Simpan perubahan
          </Button>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            Batal
          </Button>
        </div>
      }
    >
      <form id={formId} className="settings-form bucket-unified" onSubmit={event => { void save(event) }}>
        <div className="bucket-summary-card">
          <div className="bucket-summary-head">
            <div>
              <span className="bucket-summary-label">Total alokasi</span>
              <strong className={`bucket-summary-total${isTotalValid ? ' is-valid' : ''}`} role="status">
                {total.toLocaleString('id-ID', { maximumFractionDigits: 2 })}%
                {isTotalValid ? <Check size={16} aria-hidden="true" /> : null}
              </strong>
            </div>
            <button
              type="button"
              className="bucket-preset-btn"
              disabled={busy}
              onClick={applyPreset}
            >
              <RotateCcw size={13} aria-hidden="true" /> Reset preset
            </button>
          </div>

          <div className="bucket-meter" aria-hidden="true">
            {buckets.map(bucket => (
              <span
                key={bucket.id}
                className="bucket-meter__seg"
                style={{
                  width: `${Math.max(0, Math.min(100, bucket.allocPercent))}%`,
                  background: bucket.color,
                }}
              />
            ))}
          </div>

          <p className="bucket-summary-hint">
            {isTotalValid
              ? 'Total alokasi pas 100%. Ketuk bucket di bawah untuk ubah nama, ikon, atau warna.'
              : diff > 0
                ? `Kurang ${diff.toLocaleString('id-ID')}% lagi untuk mencapai 100%.`
                : `Kelebihan ${Math.abs(diff).toLocaleString('id-ID')}% dari batas 100%.`}
          </p>
        </div>

        <div className="bucket-card-list">
          {buckets.map((bucket, index) => {
            const expanded = expandedId === bucket.id
            const invalidPercent = !Number.isFinite(bucket.allocPercent) || bucket.allocPercent < 0 || bucket.allocPercent > 100
            return (
              <div
                key={bucket.id}
                className={`bucket-card${expanded ? ' is-expanded' : ''}`}
              >
                <div className="bucket-card__head">
                  <button
                    type="button"
                    className="bucket-card__toggle"
                    aria-expanded={expanded}
                    aria-label={`Atur ${bucket.name || `bucket ${index + 1}`}`}
                    disabled={busy}
                    onClick={() => setExpandedId(current => current === bucket.id ? null : bucket.id)}
                  >
                    <span className="bucket-card__icon" style={{ background: bucket.color }}>
                      <CategoryIcon name={bucket.icon} size={18} />
                    </span>
                    <span className="bucket-card__meta">
                      <strong>{bucket.name.trim() || `Bucket ${index + 1}`}</strong>
                      <small>
                        {bucket.isSavings
                          ? 'Tabungan · otomatis'
                          : bucket.allowOverbudget
                            ? 'Boleh lewat jatah'
                            : 'Ketuk untuk ubah ikon & warna'}
                      </small>
                    </span>
                  </button>

                  <span className="bucket-card__percent">
                    <input
                      className="settings-allocation-input"
                      type="number"
                      inputMode="decimal"
                      min={0}
                      max={100}
                      step="0.5"
                      aria-label={`Alokasi ${bucket.name || `bucket ${index + 1}`} (%)`}
                      aria-invalid={invalidPercent}
                      value={Number.isFinite(bucket.allocPercent) ? bucket.allocPercent : ''}
                      disabled={busy}
                      onChange={event => update(bucket.id, {
                        allocPercent: event.target.value === '' ? Number.NaN : Number(event.target.value),
                      })}
                    />
                    <span aria-hidden="true">%</span>
                  </span>

                  <button
                    type="button"
                    className="bucket-card__chevron-btn"
                    aria-label={expanded ? `Tutup detail ${bucket.name}` : `Buka detail ${bucket.name}`}
                    disabled={busy}
                    onClick={() => setExpandedId(current => current === bucket.id ? null : bucket.id)}
                  >
                    <ChevronDown size={16} aria-hidden="true" />
                  </button>
                </div>

                <AnimatePresence initial={false}>
                  {expanded && (
                    <motion.div
                      className="bucket-card__body"
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                    >
                      <div className="bucket-card__body-inner">
                        <TextField
                          label="Nama bucket"
                          value={bucket.name}
                          maxLength={32}
                          required
                          disabled={busy}
                          onChange={event => update(bucket.id, { name: event.target.value })}
                        />

                        <IconPicker
                          label="Ikon bucket"
                          value={bucket.icon}
                          previewColor={bucket.color}
                          disabled={busy}
                          onChange={icon => update(bucket.id, { icon })}
                        />

                        <ColorPicker
                          label="Warna bucket"
                          value={bucket.color}
                          disabled={busy}
                          onChange={color => update(bucket.id, { color })}
                        />

                        <Toggle
                          label="Boleh melewati jatah periode"
                          checked={bucket.allowOverbudget}
                          disabled={busy}
                          onChange={allowOverbudget => update(bucket.id, { allowOverbudget })}
                        />

                        {!bucket.isSavings && (
                          <button
                            type="button"
                            className="bucket-card__delete"
                            disabled={busy}
                            onClick={() => {
                              setBuckets(items => items.filter(item => item.id !== bucket.id))
                              setExpandedId(null)
                              setError('')
                            }}
                          >
                            <Trash2 size={14} aria-hidden="true" /> Hapus bucket ini
                          </button>
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )
          })}
        </div>

        <Button
          variant="secondary"
          disabled={busy || buckets.length >= 20}
          onClick={addBucket}
        >
          <Plus size={16} aria-hidden="true" /> Tambah bucket baru
        </Button>

        <p className="ui-helper">
          Bucket yang sudah dipakai transaksi tidak dapat dihapus. Perubahan alokasi berlaku pada periode terbuka.
        </p>

        {error && <InlineError>{error}</InlineError>}
      </form>
    </Dialog>
  )
}
