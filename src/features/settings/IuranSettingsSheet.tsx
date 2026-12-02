import { useId, useState } from 'react'
import { Button, TextField } from '@/components/ui/controls'
import { Dialog } from '@/components/ui/Dialog'
import { InlineError } from '@/components/ui/feedback'
import { CATEGORY_ICONS } from '@/core/finance/category-options'
import { useMoneeStore } from '@/store'

export function IuranSettingsSheet({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const formId = useId()
  const category = useMoneeStore(state => state.categories.find(item => item.id === 'cat-iuran'))
  const [expected] = useState(() => category)
  const [name, setName] = useState(category?.name ?? 'Iuran / Cicilan')
  const [icon, setIcon] = useState(category?.icon ?? 'shield')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !category) return
    setBusy(true); setError('')
    try {
      await useMoneeStore.getState().saveCategory({
        ...category, name: name.trim(), icon, color: '#DCE7EB', type: 'expense', isDefault: true,
      }, expected)
      onSaved()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Iuran belum tersimpan. Coba lagi, ya.')
    } finally { setBusy(false) }
  }

  return <Dialog open sheet title={category?.name ?? 'Iuran / Cicilan'} onClose={() => { if (!busy) onClose() }}
    footer={<Button type="submit" form={formId} loading={busy} disabled={!name.trim()}>Simpan iuran</Button>}>
    <form id={formId} className="settings-form" onSubmit={event => { void save(event) }}>
      <p className="ui-helper">Iuran dipotong dari dana bersih dan tidak memakai jatah bucket. Nama dan ikon boleh diubah. Warna #DCE7EB dan tipe pengeluaran tetap, dan kategori ini tidak bisa dihapus.</p>
      <TextField label="Nama iuran" value={name} maxLength={32} required disabled={busy}
        onChange={event => { setName(event.target.value); setError('') }} />
      <label htmlFor="iuran-icon">Ikon iuran<select id="iuran-icon" value={icon} disabled={busy}
        onChange={event => { setIcon(event.target.value); setError('') }}>
        {CATEGORY_ICONS.map(item => <option key={item} value={item}>{item.split('-').join(' ')}</option>)}
      </select></label>
      {error && <InlineError>{error}</InlineError>}
    </form>
  </Dialog>
}
