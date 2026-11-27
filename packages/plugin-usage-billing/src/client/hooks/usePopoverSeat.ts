/**
 * 触发器锚定的 popup 座位：开合状态、视口内定位、点外部与 Esc 关闭。
 *
 * 定位与关闭都在本文件内自实现，**不依赖 primitives 的 useAnchoredPosition /
 * useDismissOnOutsidePointer**：宿主跨版本把这两个 hook 移除/改名过（0.2.3 起
 * primitives 不再导出 useAnchoredPosition，调用会抛 is not a function，整块入口崩掉）。
 * 这里用 getBoundingClientRect + fixed 定位，夹在视口边距内 —— 逻辑与宿主 popup 同构，
 * 但对宿主版本无耦合。侧栏底部那个触发点离窗口下沿很近，不夹的话面板会挂到屏幕外。
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, MutableRefObject } from 'react'

/** 视口边距（与宿主 popup 一致）。 */
const MARGIN = 12
/** 触发器与面板之间的距离。 */
const GAP = 8

/** 未定位的测量态：面板先隐藏参与布局，夹取才能拿到真实尺寸。 */
export const MEASURE_STYLE: CSSProperties = { visibility: 'hidden', left: 0, top: 0 }

export interface PopoverSeat {
  open: boolean
  toggle: () => void
  setOpen: (open: boolean) => void
  anchorRef: MutableRefObject<HTMLSpanElement | null>
  panelRef: MutableRefObject<HTMLDivElement | null>
  /** 展开时喂给面板的 fixed 坐标；null 表示还没测量（配 MEASURE_STYLE 用）。 */
  pos: CSSProperties | null
}

/** 把 rect 相对锚点算成 fixed 坐标，并夹进视口（边距 MARGIN）。 */
function anchoredPosition(
  anchor: DOMRect,
  panel: DOMRect,
  side: 'top' | 'bottom',
): CSSProperties {
  const vw = window.innerWidth
  const vh = window.innerHeight
  // 水平：左边缘对齐触发器，夹进 [MARGIN, vw - panelW - MARGIN]。
  let left = anchor.left
  left = Math.min(left, vw - panel.width - MARGIN)
  left = Math.max(left, MARGIN)
  // 垂直：side=top 优先放触发器上方，放不下翻到下方；反之亦然。
  let top: number
  if (side === 'top') {
    top = anchor.top - panel.height - GAP
    if (top < MARGIN) top = anchor.bottom + GAP
  } else {
    top = anchor.bottom + GAP
    if (top + panel.height > vh - MARGIN) top = anchor.top - panel.height - GAP
  }
  top = Math.min(top, vh - panel.height - MARGIN)
  top = Math.max(top, MARGIN)
  return { position: 'fixed', left: `${left}px`, top: `${top}px` }
}

export function usePopoverSeat(side: 'top' | 'bottom' = 'top'): PopoverSeat {
  const [open, setOpen] = useState(false)
  const anchorRef = useRef<HTMLSpanElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const [pos, setPos] = useState<CSSProperties | null>(null)

  // 展开后测量锚点与面板，算出 fixed 坐标；尺寸变化（窗口 resize / 面板内容变化）时重算。
  useLayoutEffect(() => {
    if (!open) {
      setPos(null)
      return
    }
    const measure = (): void => {
      const anchor = anchorRef.current
      const panel = panelRef.current
      if (anchor === null || panel === null) return
      setPos(anchoredPosition(anchor.getBoundingClientRect(), panel.getBoundingClientRect(), side))
    }
    measure()
    window.addEventListener('resize', measure)
    // 面板自身尺寸变化（内容异步到位）也重算一次。
    const ro = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    if (ro !== undefined && panelRef.current !== null) ro.observe(panelRef.current)
    return () => {
      window.removeEventListener('resize', measure)
      ro?.disconnect()
    }
  }, [open, side])

  // 点外部关闭：pointerdown 落在锚点与面板之外才关。
  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as Node | null
      if (target === null) return
      if (anchorRef.current?.contains(target) === true) return
      if (panelRef.current?.contains(target) === true) return
      setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => { document.removeEventListener('pointerdown', onPointerDown, true) }
  }, [open])

  // Esc 关闭。
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => { document.removeEventListener('keydown', onKeyDown) }
  }, [open])

  const toggle = useCallback(() => { setOpen((v) => !v) }, [])
  return { open, toggle, setOpen, anchorRef, panelRef, pos }
}
