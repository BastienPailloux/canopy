import { useEffect, useLayoutEffect, useRef, useState } from 'react'

/** Where a popover opens, in window coordinates. */
export interface Anchor { x: number; y: number }

const MARGIN = 8

/**
 * Gives the focus back to what opened a closed popover, or to what `find` names when the action rendered it anew.
 * Focus the user or the action moved elsewhere (a name field, another control) stays there.
 */
export function returnFocus(opener: HTMLElement | null, popover: Node | null, find?: () => HTMLElement | null): void {
  const now = document.activeElement
  if (now && now !== document.body && !popover?.contains(now)) return
  const target = opener?.isConnected ? opener : find?.() ?? null
  target?.focus()
}

/**
 * A floating panel of the sidebar, kept inside the window. Escape or a press outside closes it;
 * arrow keys move between its menu items. A trigger that toggles it must stop its own mousedown. On close the focus
 * goes back to the element that had it, or to `opener()` when that element is gone.
 */
export function Popover(props: { at: Anchor; onClose: () => void; className: string; role: 'menu' | 'dialog'; label: string; testId: string; opener?: () => HTMLElement | null; children: React.ReactNode }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const close = useRef(props.onClose)
  close.current = props.onClose
  const find = useRef(props.opener)
  find.current = props.opener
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
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    el?.querySelector<HTMLElement>('[role^="menuitem"], button')?.focus()
    const onDown = (e: MouseEvent): void => { if (el && !el.contains(e.target as Node)) close.current() }
    const onKey = (e: KeyboardEvent): void => {
      // Stopped: an Escape that closes the popover must not also close what is behind it.
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close.current(); return }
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
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
      returnFocus(opener, el, () => find.current?.() ?? null)
    }
  }, [])

  return (
    <div ref={ref} className={`popover ${props.className}`} role={props.role} aria-label={props.label} data-testid={props.testId}
      style={{ left: pos.x, top: pos.y }} onContextMenu={(e) => e.preventDefault()}>
      {props.children}
    </div>
  )
}
