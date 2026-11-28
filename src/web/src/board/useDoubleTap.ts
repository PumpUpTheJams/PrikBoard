import { useRef, type MouseEvent, type PointerEvent } from 'react'

/** What a tap or click on a control does itself, so two of them don't also open the editor (ticking an item twice, a link). */
const CONTROLS = 'a, button, input:not([readonly]), textarea:not([readonly]), select, label'

/** How close in time (ms) and place (px) two taps are to count as a double-tap. */
const DOUBLE_TAP_MS = 350
const DOUBLE_TAP_PX = 24

/**
 * Handlers that call `onEdit` on a double-tap or a double-click, as an edit button does (the mobile card's labels and
 * components). Phones don't reliably send dblclick for a double-tap (or zoom instead, see `touch-action: manipulation`
 * on `.double-tap`), so taps are timed here; the mouse keeps the browser's own double-click. Without `onEdit`, none.
 */
export function useDoubleTap(onEdit: (() => void) | undefined) {
  const last = useRef<{ time: number; x: number; y: number } | null>(null)
  /** When a double-tap last opened the editor. */
  const opened = useRef(-Infinity)
  if (!onEdit) return {}
  const onControl = (target: EventTarget) => target instanceof Element && target.closest(CONTROLS) !== null
  return {
    onPointerUp(e: PointerEvent<HTMLElement>) {
      if (e.pointerType === 'mouse' || onControl(e.target)) return
      const before = last.current
      const twice = !!before && e.timeStamp - before.time < DOUBLE_TAP_MS && Math.hypot(e.clientX - before.x, e.clientY - before.y) < DOUBLE_TAP_PX
      last.current = twice ? null : { time: e.timeStamp, x: e.clientX, y: e.clientY }
      if (twice) {
        e.preventDefault()
        opened.current = performance.now()
        onEdit()
      }
    },
    onDoubleClick(e: MouseEvent<HTMLElement>) {
      if (onControl(e.target)) return
      // A double-tap the browser also sends as a dblclick opened the editor already, on its second tap.
      if (performance.now() - opened.current < 600) return
      window.getSelection()?.removeAllRanges()
      onEdit()
    },
  }
}
