/**
 * 便签板「编辑器弹窗」：浮在列表页（BoardMain）之上的居中弹窗层。
 * 半透明遮罩 + 纸卡（主题表面底 + 便签环色渐变与描边），正文与控件走主题令牌。
 * 弹窗头部不再有独立「新建便签」标签行 —— 可编辑的便签标题由 NoteEditor 自己的
 * header 行承担（标题即 header，省一行），关闭钮也在该行右侧。
 * 由 notes-nav 的 editing 目标驱动渲染，target（create | edit+note）翻译成
 * NoteEditor 初值；保存/取消由上层数据控制器提供。
 * 新建/每条便签各一个编辑器实例由 key 保证（编辑器的初值即草稿内容）。
 *
 * 关闭请求：编辑器自己的入口（X / 「取消」/ Esc）在编辑器内部；点遮罩发生在本组件的
 * DOM 上，所以由编辑器把它的关闭闸（Esc 那条：先收弹层再进闸）填进 editorCloseRef，
 * 遮罩点击走同一条路 —— 否则「点外面」会绕过「有改动先问一句」，成了静默丢内容的暗门。
 * 外层浮层（快捷新建）与板子的兜底 Esc 监听更是在本组件之外，它们拿到的是本组件的关闭闸，
 * 由 requestCloseRef 交出去：同一条意义、不同一层，别拿它当编辑器的那个 ref 用。
 *
 * 遮罩点击还要多判一层「按下位置」（见 hooks/useBackdropDismiss）：在卡片里拉选区、把鼠标
 * 拖到卡片外松手时，浏览器仍会往遮罩上派一次 click，那不是「点了外面」，不能据此关闭（#3）。
 */

import { useEffect, useRef, useState } from 'react'
import type { MutableRefObject } from 'react'
import type { NoteColor, NoteLane, TaskStatus, TaskTargets } from '../../types.ts'
import { NoteEditor } from './NoteEditor.tsx'
import type { NoteSaveOptions, NoteTaskDraft } from './NoteEditor.tsx'
import { noteColorMeta } from '../core/note-colors.ts'
import type { EditorTarget } from '../core/notes-nav.ts'
import { t } from '../core/theme-tokens.ts'
import { useEditorPageDialog } from '../hooks/useEditorPageDialog.ts'
import { useBackdropDismiss } from '../hooks/useBackdropDismiss.ts'
import styles from '../styles/notes-board.module.css'

export interface EditorPageDialogProps {
  /** 当前编辑目标（打开编辑器弹窗必带）。 */
  readonly target: EditorTarget
  /** 标题留空时的默认标题（来自设置命名空间）。 */
  readonly defaultTitle: string
  /** 工作区候选（最近会话用过的 cwd；下拉只选不手填，标签只给文件夹名）。 */
  readonly workspaceOptions?: readonly string[]
  /** 工作区候选是否已加载完成（未就绪时不写「未配置」，避免提示一闪而过）。 */
  readonly workspaceReady?: boolean
  /** 任务执行目标目录（模型 / Agent 预设）；空目录即只有「宿主默认」可选。 */
  readonly taskTargets?: TaskTargets
  /**
   * 关闭请求出口（可选）：本弹窗的关闭闸 —— 有改动先问一句，没改动直接关。
   * 给挂在更外层的浮层用（快捷新建的 Esc 监听就在编辑器之外），拿到了才走得进闸；
   * 拿不到（首帧/卸载）时它应当退回自己的直接关。
   */
  readonly requestCloseRef?: MutableRefObject<(() => void) | null>
  /**
   * 允许「悬浮化」（仅全局新建弹窗传 true）：标题行 X 旁出现悬浮按钮，点它把弹窗变成
   * 可拖拽的浮动小窗，初始贴右下角，点外部不再关闭（遮罩收起）。再点即收回居中弹窗。
   */
  readonly floatable?: boolean
  readonly onCancel: () => void
  readonly onSave: (
    title: string,
    body: string,
    color: NoteColor,
    taskPatch: NoteTaskDraft,
    /** 保存选项：close/silent（自动保存、Ctrl+S 传 close:false）。 */
    options?: NoteSaveOptions,
  ) => void | Promise<void>
}

export function EditorPageDialog(props: EditorPageDialogProps): JSX.Element {
  const editing = props.target.mode === 'edit' ? props.target.note : undefined
  // 新建态的预填内容（助手消息「存成便签」带的回答）；不带就是空的编辑器。
  const draft = props.target.mode === 'create' ? props.target.draft : undefined
  // 编辑态带出便签既有 lane（驱动开关预选 + 只读结果区）；新建态不合成 lane（M4：
  // 结果区仅编辑模式），列头「＋新建任务」改用 initialLaneStatus 只预填开关 + 状态。
  const initialLane: NoteLane | undefined =
    props.target.mode === 'edit' ? props.target.note.lane : undefined
  const initialLaneStatus: TaskStatus | undefined =
    props.target.mode === 'create' ? props.target.laneStatus : undefined
  // 当前弹窗纸色：编辑带出便签既有色，新建默认黄；随底部取色器实时更新。
  const { paper, setPaper } = useEditorPageDialog(props.target)
  const paperMeta = noteColorMeta(paper)
  // 悬浮态开关（仅 props.floatable 时有意义）。
  const [floatingOn, setFloatingOn] = useState(false)
  const [narrow, setNarrow] = useState(false)
  const noop = (): void => {}
  // 编辑器填进来的关闭请求（有改动先确认）。编辑器还没填（首帧/卸载）就直接关。
  const editorCloseRef = useRef<(() => void) | null>(null)
  // NoteEditor 的公共入参：编辑态/新建态各自翻译成初值；悬浮与居中两种布局共用。
  const editorProps = {
    // 新建态用 nonce 当 key：预填内容变了要换一个编辑器实例，否则初值不生效（见 notes-nav）。
    key: editing ? editing.id : `create:${props.target.mode === 'create' ? (props.target.nonce ?? 0) : 0}`,
    initialTitle: editing ? editing.title : (draft?.title ?? ''),
    initialBody: editing ? editing.text : (draft?.text ?? ''),
    initialColor: editing ? editing.color : undefined,
    initialLane,
    initialLaneStatus,
    initialWorkspace: editing ? editing.workspace : draft?.workspace,
    initialSchedule: editing?.schedule,
    defaultTitle: props.defaultTitle,
    workspaceOptions: props.workspaceOptions,
    workspaceReady: props.workspaceReady,
    taskTargets: props.taskTargets,
    // 编辑既有便签才自动保存：新建态没有库记录（保存即创建），无从自动落盘。
    autoSave: props.target.mode === 'edit',
    narrowSheet: narrow,
    requestCloseRef: editorCloseRef,
    onColorChange: setPaper,
    onCancel: props.onCancel,
    onSave: props.onSave,
  }
  // 编辑器填进来的关闭请求（有改动先确认）。编辑器还没填（首帧/卸载）就直接关。
  const requestClose = (): void => {
    const inner = editorCloseRef.current
    if (inner) inner()
    else props.onCancel()
  }
  // 同一道闸交给外层浮层（快捷新建的 Esc）：每次渲染刷新，卸载时清空。
  useEffect(() => {
    const target = props.requestCloseRef
    if (!target) return
    target.current = requestClose
    return () => {
      target.current = null
    }
  })
  // 点遮罩关闭：走的是同一道闸（有改动先问一句），但只在「从遮罩上按下」时才算 ——
  // 卡片里拉选区拖到外面松手，浏览器仍会往遮罩派一次 click，那次不算点外面（issue #3）。
  // 悬浮态下没有遮罩、点外面也不关，故传 noop 当护盾。
  const floating = props.floatable === true && floatingOn
  const backdropDismiss = useBackdropDismiss(floating ? noop : requestClose)
  const overlayRef = useRef<HTMLDivElement | null>(null)
  // 悬浮位置（视口坐标，锚 top/left）；null = 还没拖过，用「贴右下角」的初始布局。
  const [floatPos, setFloatPos] = useState<{ left: number; top: number } | null>(null)
  const cardRef = useRef<HTMLDivElement | null>(null)

  /** 进入悬浮：先量当前卡片在视口里的位置作为起点，再平移到右下角，避免跳变。 */
  const enterFloat = (): void => {
    const rect = cardRef.current?.getBoundingClientRect()
    const margin = 16
    if (rect !== undefined) {
      const width = Math.min(420, rect.width)
      const left = Math.max(margin, window.innerWidth - width - margin)
      const top = Math.max(margin, window.innerHeight - 360 - margin)
      setFloatPos({ left, top })
    } else {
      setFloatPos(null)
    }
    setFloatingOn(true)
  }

  const toggleFloat = (): void => {
    if (floating) {
      setFloatingOn(false)
      setFloatPos(null)
    } else {
      enterFloat()
    }
  }

  // 拖拽：在标题栏（.dsh-float-handle）按下即拖，按 pointer 位移平移 top/left。
  const dragState = useRef<{ dx: number; dy: number } | null>(null)
  const onDragPointerDown = (e: React.PointerEvent): void => {
    if (!floating) return
    const el = e.target as HTMLElement | null
    // 标题输入框 / 按钮里按下不算拖拽（让它们正常交互）。
    if (el?.closest('input,button,textarea,a,select') !== null) return
    const rect = cardRef.current?.getBoundingClientRect()
    if (rect === undefined) return
    dragState.current = { dx: e.clientX - rect.left, dy: e.clientY - rect.top }
    e.currentTarget.setPointerCapture?.(e.pointerId)
    e.preventDefault()
  }
  const onDragPointerMove = (e: React.PointerEvent): void => {
    const d = dragState.current
    if (d === null) return
    const width = cardRef.current?.offsetWidth ?? 360
    const height = cardRef.current?.offsetHeight ?? 240
    const left = Math.min(Math.max(0, e.clientX - d.dx), Math.max(0, window.innerWidth - width))
    const top = Math.min(Math.max(0, e.clientY - d.dy), Math.max(0, window.innerHeight - height))
    setFloatPos({ left, top })
  }
  const onDragPointerUp = (e: React.PointerEvent): void => {
    dragState.current = null
    e.currentTarget.releasePointerCapture?.(e.pointerId)
  }

  useEffect(() => {
    const node = overlayRef.current
    if (node === null) return
    const probe = (): void => setNarrow(node.clientWidth < 640)
    probe()
    const observer = new ResizeObserver(probe)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  // 悬浮态：整卡改用 fixed 定位（贴右下角 / 拖到的位置），不再有遮罩。
  if (floating) {
    return (
      <div
        style={{
          position: 'fixed',
          right: floatPos === null ? 16 : undefined,
          bottom: floatPos === null ? 16 : undefined,
          left: floatPos?.left,
          top: floatPos?.top,
          zIndex: 1000,
          width: 'min(420px, calc(100vw - 24px))',
          maxHeight: 'calc(100vh - 24px)',
          display: 'flex',
          flexDirection: 'column',
          // 悬浮：只有小窗自己接指针事件，其余视口保持可点（宿主是 click-through）。
          pointerEvents: 'auto',
        }}
      >
        <div
          ref={cardRef}
          className={styles.dialog}
          style={{ ...cardStyle(paperMeta.ring), margin: 0, width: '100%', maxHeight: 'inherit', overflow: 'auto' }}
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-label={editing ? '编辑便签' : '新建便签'}
          data-float-handle
          onPointerDown={onDragPointerDown}
          onPointerMove={onDragPointerMove}
          onPointerUp={onDragPointerUp}
          onPointerCancel={onDragPointerUp}
        >
          <NoteEditor {...editorProps} onToggleFloat={toggleFloat} floating />
        </div>
      </div>
    )
  }

  return (
    <div
      ref={overlayRef}
      className={styles.overlay}
      style={narrow ? { ...overlayStyle, '--overlay-pad-right': '16px' } as React.CSSProperties : overlayStyle}
      {...backdropDismiss}
    >
      <div
        ref={cardRef}
        className={styles.dialog}
        style={cardStyle(paperMeta.ring)}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={editing ? '编辑便签' : '新建便签'}
      >
        <NoteEditor
          {...editorProps}
          {...(props.floatable === true ? { onToggleFloat: toggleFloat, floating: false } : {})}
        />
      </div>
    </div>
  )
}

/* ---------- 样式（纸卡：无边框，背景即纸色） ---------- */

const overlayStyle: React.CSSProperties = {
  position: 'absolute',
  inset: 0,
  zIndex: 10,
  display: 'flex',
  background: t.mask,
  // 遮罩自己 opt-in 指针事件（快捷新建的宿主容器是 click-through）。
  pointerEvents: 'auto',
  paddingTop: 16,
  paddingRight: 'var(--overlay-pad-right, 16px)',
  paddingBottom: 16,
  paddingLeft: 16,
  boxSizing: 'border-box',
  overflow: 'auto',
  transition: 'padding-right 300ms cubic-bezier(0.22, 0.61, 0.36, 1)',
}
/**
 * 便签纸卡片：主题表面底 + 便签环色角部渐变，2px 主题描边。
 * 阴影保留以与遮罩分层，用宿主 shadow-lv3 令牌随主题。
 */
const cardStyle = (ring: string): React.CSSProperties => ({
  margin: 'auto',
  width: 'min(680px, 100%)',
  boxSizing: 'border-box',
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  padding: 'var(--paper-pad, 14px)',
  backgroundColor: 'var(--dsw-alias-bg-layer-2)',
  backgroundImage: `linear-gradient(327deg, ${ring}, transparent 20%)`,
  border: '2px solid var(--dsw-alias-border-l1)',
  borderRadius: 18,
  boxShadow: t.shadowLv3,
})
