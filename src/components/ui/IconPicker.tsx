import { useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Check, ChevronDown, Palette, Search, Smile, Sparkles, X } from 'lucide-react'
import {
  CATEGORY_COLORS,
  EMOJI_PRESETS,
  ICON_CATALOG,
  ICON_CATEGORIES,
  extractEmoji,
  iconDisplayLabel,
  isEmojiIcon,
  type IconCategoryId,
} from '@/core/finance/category-options'
import { CategoryIcon } from './CategoryIcon'
import './IconPicker.css'

export interface IconPickerProps {
  label: string
  value: string
  onChange: (next: string) => void
  previewColor?: string
  disabled?: boolean
  allowEmpty?: boolean
  defaultOpen?: boolean
}

export function IconPicker({
  label,
  value,
  onChange,
  previewColor,
  disabled = false,
  allowEmpty = false,
  defaultOpen = false,
}: IconPickerProps) {
  const [open, setOpen] = useState(defaultOpen)
  const [mode, setMode] = useState<'lucide' | 'emoji'>(() => (isEmojiIcon(value) ? 'emoji' : 'lucide'))
  const [category, setCategory] = useState<IconCategoryId>('all')
  const [query, setQuery] = useState('')
  const [customEmoji, setCustomEmoji] = useState(() => (isEmojiIcon(value) ? extractEmoji(value) : ''))

  const filteredIcons = useMemo(() => {
    const q = query.trim().toLowerCase()
    return ICON_CATALOG.filter(item => {
      if (category !== 'all' && item.category !== category) return false
      if (!q) return true
      return item.label.toLowerCase().includes(q) || item.name.toLowerCase().includes(q)
    })
  }, [category, query])

  function pick(next: string) {
    onChange(next)
    if (!defaultOpen) setOpen(false)
  }

  function applyCustomEmoji(raw: string) {
    setCustomEmoji(raw)
    const trimmed = raw.trim()
    if (!trimmed) return
    const firstCluster = Array.from(trimmed).slice(0, 4).join('')
    if (firstCluster) onChange(`emoji:${firstCluster}`)
  }

  return (
    <div className="icon-picker">
      <div className="icon-picker__header">
        <span className="icon-picker__label">{label}</span>
        {allowEmpty && value && (
          <button
            type="button"
            className="icon-picker__clear"
            disabled={disabled}
            onClick={() => onChange('')}
          >
            <X size={13} aria-hidden="true" /> Hapus ikon
          </button>
        )}
      </div>

      <button
        type="button"
        className={`icon-picker__trigger${open ? ' is-open' : ''}`}
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(current => !current)}
      >
        <span
          className="icon-picker__preview"
          style={previewColor ? { background: previewColor } : undefined}
        >
          <CategoryIcon name={value || 'target'} size={18} />
        </span>
        <span className="icon-picker__trigger-copy">
          <strong>{value ? iconDisplayLabel(value) : 'Tanpa ikon khusus'}</strong>
          <small>{open ? 'Tutup pilihan ikon' : 'Ketuk untuk lihat & pilih ikon'}</small>
        </span>
        <ChevronDown size={16} className="icon-picker__chevron" aria-hidden="true" />
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            className="icon-picker__panel"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="icon-picker__panel-inner">
              <div className="icon-picker__tabs" role="tablist" aria-label="Jenis ikon">
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'lucide'}
                  className={mode === 'lucide' ? 'is-active' : undefined}
                  onClick={() => setMode('lucide')}
                >
                  <Sparkles size={14} aria-hidden="true" /> Ikon Monee
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'emoji'}
                  className={mode === 'emoji' ? 'is-active' : undefined}
                  onClick={() => setMode('emoji')}
                >
                  <Smile size={14} aria-hidden="true" /> Emoji Bebas
                </button>
              </div>

              {mode === 'lucide' ? (
                <>
                  <div className="icon-picker__search">
                    <Search size={15} aria-hidden="true" />
                    <input
                      type="search"
                      value={query}
                      placeholder="Cari ikon (mis. makan, mobil, kopi)..."
                      aria-label="Cari ikon"
                      onChange={event => setQuery(event.target.value)}
                    />
                  </div>

                  <div className="icon-picker__cats" role="group" aria-label="Kategori ikon">
                    {ICON_CATEGORIES.map(cat => (
                      <button
                        key={cat.id}
                        type="button"
                        className={`icon-picker__cat${category === cat.id ? ' is-active' : ''}`}
                        aria-pressed={category === cat.id}
                        onClick={() => setCategory(cat.id)}
                      >
                        {cat.label}
                      </button>
                    ))}
                  </div>

                  {filteredIcons.length > 0 ? (
                    <div className="icon-picker__grid" role="listbox" aria-label={`Daftar ${label}`}>
                      {filteredIcons.map(item => {
                        const selected = value === item.name
                        return (
                          <button
                            key={item.name}
                            type="button"
                            role="option"
                            aria-selected={selected}
                            aria-label={item.label}
                            title={item.label}
                            className={`icon-picker__tile${selected ? ' is-selected' : ''}`}
                            style={selected && previewColor ? { background: previewColor } : undefined}
                            disabled={disabled}
                            onClick={() => pick(item.name)}
                          >
                            <CategoryIcon name={item.name} size={19} />
                            <span>{item.label}</span>
                          </button>
                        )
                      })}
                    </div>
                  ) : (
                    <p className="icon-picker__empty">Ikon tidak ditemukan. Coba kata lain atau tab Emoji.</p>
                  )}
                </>
              ) : (
                <div className="icon-picker__emoji-pane">
                  <div className="icon-picker__emoji-grid" role="listbox" aria-label="Pilihan emoji">
                    {EMOJI_PRESETS.map(emoji => {
                      const encoded = `emoji:${emoji}`
                      const selected = value === encoded
                      return (
                        <button
                          key={emoji}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          aria-label={`Emoji ${emoji}`}
                          className={`icon-picker__emoji-tile${selected ? ' is-selected' : ''}`}
                          disabled={disabled}
                          onClick={() => {
                            setCustomEmoji(emoji)
                            pick(encoded)
                          }}
                        >
                          {emoji}
                        </button>
                      )
                    })}
                  </div>
                  <label className="icon-picker__custom-emoji">
                    <span>Atau ketik emoji bebas dari keyboard:</span>
                    <input
                      type="text"
                      value={customEmoji}
                      maxLength={8}
                      placeholder="Contoh: 🍜 atau 🏍️"
                      disabled={disabled}
                      onChange={event => applyCustomEmoji(event.target.value)}
                    />
                  </label>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

export interface ColorPickerProps {
  label: string
  value: string
  onChange: (hex: string) => void
  disabled?: boolean
}

export function ColorPicker({ label, value, onChange, disabled = false }: ColorPickerProps) {
  const normalized = value.toUpperCase()
  const isCustom = !CATEGORY_COLORS.some(hex => hex.toUpperCase() === normalized)

  return (
    <div className="color-picker">
      <span className="color-picker__label">{label}</span>
      <div className="color-picker__swatches" role="radiogroup" aria-label={label}>
        {CATEGORY_COLORS.map(hex => {
          const selected = normalized === hex.toUpperCase()
          return (
            <button
              key={hex}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={`Warna ${hex}`}
              className={`color-picker__swatch${selected ? ' is-selected' : ''}`}
              style={{ background: hex }}
              disabled={disabled}
              onClick={() => onChange(hex)}
            >
              {selected && <Check size={14} strokeWidth={2.8} aria-hidden="true" />}
            </button>
          )
        })}

        <label
          className={`color-picker__swatch color-picker__swatch--custom${isCustom ? ' is-selected' : ''}`}
          style={isCustom ? { background: value } : undefined}
          title="Pilih warna kustom"
        >
          <input
            type="color"
            aria-label={`Warna kustom ${label}`}
            value={/^#[\da-f]{6}$/i.test(value) ? value : '#DDE9F7'}
            disabled={disabled}
            onChange={event => onChange(event.target.value)}
          />
          <Palette size={14} aria-hidden="true" />
        </label>
      </div>
    </div>
  )
}
