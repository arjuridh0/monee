import { Layers, ShieldCheck, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/controls'
import type { DebtCapacity, DebtSource } from '@/core/finance/types'
import { useRupiah } from '@/hooks/useRupiah'
import { DEBT_SOURCE_ORDER } from './source-helpers'

interface DebtSourcePickerProps {
  mode: 'outflow' | 'inflow'
  totalAmount: number
  capacity: DebtCapacity
  multiMode: boolean
  onMultiModeChange: (multi: boolean) => void
  source: DebtSource
  onSourceChange: (source: DebtSource) => void
  splitAmounts: Record<DebtSource, string>
  onSplitAmountChange: (source: DebtSource, value: string) => void
  onAutoFill: () => void
  disabled?: boolean
}

export function DebtSourcePicker({
  mode,
  totalAmount,
  capacity,
  multiMode,
  onMultiModeChange,
  source,
  onSourceChange,
  splitAmounts,
  onSplitAmountChange,
  onAutoFill,
  disabled,
}: DebtSourcePickerProps) {
  const rupiah = useRupiah()
  const isOutflow = mode === 'outflow'

  const options: Array<{
    id: DebtSource
    label: string
    amount: number
    sub?: string | undefined
  }> = [
    {
      id: 'debt_fund',
      label: 'Kas Hutang',
      amount: capacity.debtFundBalance,
      sub: isOutflow ? undefined : 'Siap dipakai lagi',
    },
    {
      id: 'main',
      label: 'Dana Utama',
      amount: isOutflow ? capacity.maxFromMain : capacity.mainBalance,
      sub: isOutflow && capacity.protectedBucketNames.length > 0 && capacity.maxFromMain < capacity.mainBalance
        ? `Aman dari ${rupiah(capacity.mainBalance)}`
        : undefined,
    },
    {
      id: 'sisa',
      label: 'Tabungan Sisa',
      amount: capacity.maxFromSisa,
    },
    {
      id: 'allocation',
      label: 'Tabungan Rencana',
      amount: capacity.maxFromAllocation,
    },
  ]

  const splitTotal = DEBT_SOURCE_ORDER.reduce((sum, src) => {
    const val = Number(splitAmounts[src])
    return sum + (Number.isFinite(val) && val > 0 ? Math.floor(val) : 0)
  }, 0)
  const diff = totalAmount > 0 ? totalAmount - splitTotal : 0

  return (
    <div className="debt-source-picker">
      {isOutflow && (
        <div className="debt-capacity-strip" aria-label="Batas aman dana">
          <div className="debt-capacity-strip__copy">
            <ShieldCheck size={15} aria-hidden="true" />
            <span>
              Maks. aman hari ini: <strong className="font-tabular">{rupiah(capacity.totalSafeMax)}</strong>
            </span>
          </div>
          <button
            type="button"
            className={`debt-multi-toggle${multiMode ? ' is-active' : ''}`}
            aria-pressed={multiMode}
            disabled={disabled}
            onClick={() => onMultiModeChange(!multiMode)}
          >
            <Layers size={14} aria-hidden="true" />
            {multiMode ? 'Satu sumber' : 'Gabung sumber'}
          </button>
        </div>
      )}

      {!multiMode || !isOutflow ? (
        <div className="debt-source-grid" role="radiogroup" aria-label={isOutflow ? 'Pilih sumber dana' : 'Pilih tujuan dana'}>
          {options.map(opt => {
            const active = source === opt.id
            const insufficient = isOutflow && totalAmount > 0 && totalAmount > opt.amount
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={active}
                className={`debt-source-chip${active ? ' is-active' : ''}${insufficient ? ' is-insufficient' : ''}`}
                disabled={disabled}
                onClick={() => onSourceChange(opt.id)}
              >
                <strong>{opt.label}</strong>
                <span className="font-tabular">
                  {isOutflow ? `Maks. ${rupiah(opt.amount)}` : rupiah(opt.amount)}
                </span>
                {opt.sub && <small>{opt.sub}</small>}
              </button>
            )
          })}
        </div>
      ) : (
        <div className="debt-split-editor">
          <div className="debt-split-header">
            <span className="debt-split-status font-tabular">
              {totalAmount <= 0
                ? 'Isi nominal di atas dulu'
                : diff === 0
                  ? `Pas ${rupiah(splitTotal)}`
                  : diff > 0
                    ? `Kurang ${rupiah(diff)} lagi`
                    : `Kelebihan ${rupiah(Math.abs(diff))}`}
            </span>
            <Button
              type="button"
              variant="secondary"
              disabled={disabled || totalAmount <= 0}
              onClick={onAutoFill}
            >
              <Sparkles size={14} aria-hidden="true" /> Bagi otomatis
            </Button>
          </div>

          <div className="debt-split-rows">
            {options.map(opt => {
              const raw = splitAmounts[opt.id]
              const val = Number(raw)
              const over = Number.isFinite(val) && val > opt.amount
              return (
                <div key={opt.id} className={`debt-split-row${over ? ' is-over' : ''}`}>
                  <div className="debt-split-row__info">
                    <label htmlFor={`split-${opt.id}`}>{opt.label}</label>
                    <small className="font-tabular">Maks. {rupiah(opt.amount)}</small>
                  </div>
                  <div className="debt-split-row__input-wrap">
                    <input
                      id={`split-${opt.id}`}
                      type="number"
                      inputMode="numeric"
                      min="0"
                      max={opt.amount}
                      step="1"
                      placeholder="0"
                      value={raw}
                      disabled={disabled || opt.amount === 0}
                      onChange={event => onSplitAmountChange(opt.id, event.target.value)}
                    />
                    <button
                      type="button"
                      className="debt-split-max-btn"
                      disabled={disabled || opt.amount === 0 || totalAmount <= 0}
                      onClick={() => {
                        const otherSum = splitTotal - (Number.isFinite(val) && val > 0 ? Math.floor(val) : 0)
                        const needed = Math.max(0, totalAmount - otherSum)
                        const next = Math.min(opt.amount, needed > 0 ? needed : opt.amount)
                        onSplitAmountChange(opt.id, next > 0 ? String(next) : '')
                      }}
                    >
                      Maks
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {isOutflow && capacity.protectedBucketNames.length > 0 && (
        <p className="debt-protected-note">
          Bucket terlindungi: <strong>{capacity.protectedBucketNames.join(', ')}</strong> — Dana Utama dibatasi agar jatah bulanan tetap aman.
        </p>
      )}
    </div>
  )
}
