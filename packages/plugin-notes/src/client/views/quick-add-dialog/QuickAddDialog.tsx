/**
 * 快捷新建浮层：订阅 boardStore.quickAdd，打开时铺满视口渲染「新建便签」编辑器
 * （复用 EditorPageDialog，观感与板内新建一致），**不开**便签板。
 *
 * 本组件由 components/NotesQuickAddOverlay 注册进 shell.overlay；生命周期归槽位管
 * （插件卸载自动收干净），不再自己往 body 挂 React Root。状态与动作见
 * hooks/useQuickAddDialog。
 */

import { EditorPageDialog } from '../../components/EditorPageDialog.tsx'
import { t } from '../../core/theme-tokens.ts'
import { useQuickAddDialog } from '../../hooks/useQuickAddDialog.ts'
import type { QuickCreateResult } from '../../hooks/useQuickAddDialog.ts'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type {
  NoteColor,
  NoteModelSelection,
  NotesConfig,
  TaskStatus,
  TaskTargets,
} from '../../../types.ts'

export type { QuickCreateResult }

export interface QuickAddDialogProps {
  /** 配置表单（读 defaultTitle）。 */
  readonly scope: ConfigForm<NotesConfig>
  /** 实际落库调用（index.ts 注入 notes.create + 错误映射）。 */
  readonly create: (input: {
    title?: string
    text: string
    color?: NoteColor
    laneStatus?: TaskStatus
    workspace?: string
    agentPreset?: string
    model?: NoteModelSelection
  }) => Promise<QuickCreateResult>
  /** 工作区候选（最近会话用过的 cwd）：挂载即拉一次；缺省 = 无候选。 */
  readonly listWorkspaces?: () => Promise<readonly string[]>
  /** 任务执行目标目录（模型 / Agent 预设）：同样挂载即拉；缺省 = 空目录。 */
  readonly listTaskTargets?: () => Promise<TaskTargets>
  /** 保存成功回调（补刷侧栏徽标等）。 */
  readonly onCreated: () => void
}

export function QuickAddDialog(props: QuickAddDialogProps): JSX.Element {
  const {
    open,
    draft,
    seq,
    error,
    workspaces,
    workspacesReady,
    taskTargets,
    defaultTitle,
    requestCloseRef,
    close,
    onSave,
  } = useQuickAddDialog(props)

  if (!open) return <></>

  return (
    <div style={hostStyle}>
      <EditorPageDialog
        target={{ mode: 'create', ...(draft === undefined ? {} : { draft }), nonce: seq }}
        defaultTitle={defaultTitle}
        workspaceOptions={workspaces}
        workspaceReady={workspacesReady}
        taskTargets={taskTargets}
        // 浮层的 Esc（在 useQuickAddDialog 里）要拿到这道闸才走得进「有改动先问一句」。
        requestCloseRef={requestCloseRef}
        // 全局新建弹窗支持悬浮化：标题行 X 旁的按钮把弹窗变成可拖拽小窗，点外部不关。
        floatable
        onCancel={close}
        onSave={onSave}
      />
      {error !== undefined && (
        <div style={errorStyle} role="alert">
          ⚠ {error}
        </div>
      )}
    </div>
  )
}

/* ---------- 样式（几何用内联：shell.overlay 是 click-through 层，条目要自己 opt-in 指针事件） ---------- */

/** shell.overlay 是 click-through 层（条目要自己 opt-in 指针事件），所以这里自己
 *  铺满视口作为 EditorPageDialog 的定位包含块。pointerEvents 交给内容层自己开：
 *  居中弹窗的遮罩会 opt-in，悬浮小窗只有卡片本体 opt-in —— 这样悬浮时不会挡住整个应用。 */
const hostStyle: React.CSSProperties = {
  position: 'fixed',
  inset: 0,
  width: '100%',
  height: '100%',
  boxSizing: 'border-box',
  pointerEvents: 'none',
  zIndex: 300,
}

/** 顶部错误条：fixed 到视口顶部居中，z 高于编辑器遮罩（z10），保证可见。 */
const errorStyle: React.CSSProperties = {
  position: 'fixed',
  top: 14,
  left: '50%',
  transform: 'translateX(-50%)',
  zIndex: 20,
  maxWidth: 'min(680px, calc(100vw - 48px))',
  boxSizing: 'border-box',
  padding: '6px 12px',
  borderRadius: 8,
  background: t.hoverDangerBg,
  color: t.danger,
  fontSize: 12,
  boxShadow: t.shadowLv3,
}
