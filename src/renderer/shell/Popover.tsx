import { useEffect, useLayoutEffect, useRef, useState } from 'react'

/** Where a popover opens, in window coordinates. */
export interface Anchor { x: number; y: number }

const MARGIN = 8

/**
 * A floating panel of the sidebar, kept inside the window. Escape or a press outside closes it;
 * arrow keys move between its menu items. A trigger that toggles it must stop its own mousedown.
 */
export function Popover(props: { at: Anchor; onClose: () => void; className: string; role: 'menu' | 'dialog'; label: string; testId: string; children: React.ReactNode }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const close = useRef(props.onClose)
  close.current = props.onClose
  const [pos, setPos] = useState(props.at)

  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect()
    if (!box) return
    setPos({
      x: Math.max(MARGIN, Math.min(props.at.x, window.innerWidth - box.width - MARGIN)),
      y: Math.max(MARGIN, Math.min(props.at.y, window.innerHeight - box.height - MARGIN))
    })
  }, [props.at.x, props.at.y])

  useEffect(() => {
    const el = ref.current
    el?.querySelector<HTMLElement>('[role^="menuitem"], button')?.focus()
    const onDown = (e: MouseEvent): void => { if (el && !el.contains(e.target as Node)) close.current() }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') { e.preventDefault(); close.current(); return }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
      const items = [...(el?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])]
      if (items.length === 0) return
      const at = items.indexOf(document.activeElement as HTMLElement)
      const step = e.key === 'ArrowDown' ? 1 : items.length - 1
      e.preventDefault()
      items[at < 0 ? (step === 1 ? 0 : items.length - 1) : (at + step) % items.length].focus()
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [])

  return (
    <div ref={ref} className={`popover ${props.className}`} role={props.role} aria-label={props.label} data-testid={props.testId}
      style={{ left: pos.x, top: pos.y }} onContextMenu={(e) => e.preventDefault()}>
      {props.children}
    </div>
  )
}
