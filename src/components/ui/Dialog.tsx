import { useEffect, useId, useRef, type ReactNode } from 'react'
import { ArrowLeft, X } from 'lucide-react'
import './ui.css'

let openDialogCount = 0

export interface DialogProps {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  footer?: ReactNode
  presentation?: 'standard' | 'immersive'
}

export function Dialog({ open, onClose, title, children, footer, sheet = false, presentation = 'standard' }: DialogProps & { sheet?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    if (!open) return
    const dialog = ref.current
    dialog?.showModal()
    openDialogCount += 1
    if (openDialogCount === 1) {
      document.documentElement.dataset.dialogOpen = 'true'
    }
    window.dispatchEvent(new CustomEvent('monee:dialog-count', { detail: openDialogCount }))
    const initialFocus = dialog?.querySelector<HTMLElement>('[data-autofocus="true"], [autofocus]')
      ?? dialog?.querySelector<HTMLElement>('input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled)')
    initialFocus?.focus({ preventScroll: true })
    return () => {
      dialog?.close()
      openDialogCount = Math.max(0, openDialogCount - 1)
      if (openDialogCount === 0) {
        delete document.documentElement.dataset.dialogOpen
      }
      window.dispatchEvent(new CustomEvent('monee:dialog-count', { detail: openDialogCount }))
    }
  }, [open])

  return <dialog ref={ref} aria-labelledby={titleId} className={`ui-dialog${sheet ? ' ui-dialog--sheet' : ''}${presentation === 'immersive' ? ' ui-dialog--immersive' : ''}`}
    onCancel={event => { event.preventDefault(); onClose() }}
    onKeyDown={event => {
      if (event.key !== 'Tab') return
      const nodes = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
        'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]',
      )).filter(node => !node.closest('[inert]'))
      const first = nodes[0]
      const last = nodes[nodes.length - 1]
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }}
    onClick={event => { if (event.target === event.currentTarget) onClose() }}>
    <div className="ui-dialog-panel">
      {sheet && <div className="ui-sheet-handle" aria-hidden="true" />}
      <header className="ui-dialog-header"><h2 id={titleId}>{title}</h2>
        <button type="button" className="ui-icon-button" aria-label={`${presentation === 'immersive' ? 'Kembali dari' : 'Tutup'} ${title}`} onClick={onClose}>
          {presentation === 'immersive' ? <ArrowLeft size={22} aria-hidden="true" /> : <X size={20} aria-hidden="true" />}
        </button>
      </header>
      <div className="ui-dialog-body">{children}</div>
      {footer && <footer className="ui-dialog-footer">{footer}</footer>}
    </div>
  </dialog>
}

export function BottomSheet(props: DialogProps) {
  return <Dialog {...props} sheet />
}
