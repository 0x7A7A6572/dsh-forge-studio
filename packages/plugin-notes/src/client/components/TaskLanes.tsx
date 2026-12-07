/**
 * 任务看板：列 = lane.status（core/task-lanes），列底是层级令牌的浅面板，卡片中性底。
 * 换列 = HTML5 拖放，同列放下无操作；归档便签不进看板（由 BoardMain 引导切纸卡墙）。
 */

import { useMemo, useState } from 'react'
import type { NoteId, NoteRecord } from '../../types.ts'
import { groupNotesByLane, type TaskStatus } from '../core/task-lanes.ts'
import type { LaneLayout } from '../core/board-store.ts'
import { TaskLaneCard } from './TaskLaneCard.tsx'
import { t } from '../core/theme-tokens.ts'
import { Columns3, Plus, Rows3 } from 'lucide-react'
import styles from '../styles/notes-board.module.css'

export interface TaskLanesProps {
  /** 已分区/已排序/已搜索的活动便签（看板内不再懒加载分批）。 */
  readonly notes: readonly NoteRecord[]
  /** 泳道布局：columns 竖版列（默认）/ rows 横版行。 */
  readonly layout: LaneLayout
  readonly onLayoutChange: (layout: LaneLayout) => void
  readonly busy: boolean
  readonly onEdit: (note: NoteRecord) => void
  readonly onTogglePin: (note: NoteRecord) => void
  readonly onToggleArchive: (note: NoteRecord) => void
  readonly onRemove: (note: NoteRecord) => void
  /** 拖拽换列：目标状态 ≠ 当前 lane.status 时才触发。 */
  readonly onMove: (noteId: NoteId, status: TaskStatus) => void
  /** 执行/重跑（非 running 卡主入口）。 */
  readonly onExecute: (note: NoteRecord) => void
  /** 重置为待办（running 卡主入口，手动接管）。 */
  readonly onReset: (note: NoteRecord) => void
  /** 列头「＋」新建任务：初始 lane.status = 该列状态。 */
  readonly onCreateTask: (status: TaskStatus) => void
  /** 卡片上设置/清除截止日期。 */
  readonly onSetDue: (note: NoteRecord, dueAt: number | undefined) => void
  readonly onToggleSchedule: (note: NoteRecord) => void
  /** 解除任务执行会话绑定。 */
  readonly onClearTaskSession: (note: NoteRecord) => void
  /** 跳转到任务的执行会话（未绑定 / 宿主不支持时缺省 → 不显示按钮）。 */
  readonly onJumpSession?: (note: NoteRecord) => void
}

/** 列头状态点的色：只借状态语义，不跟纸色走。 */
const STATUS_DOT: Record<TaskStatus, string> = {
  backlog: 'var(--dsw-alias-label-tertiary)',
  todo: 'var(--dsw-alias-label-secondary)',
  running: 'var(--dsw-alias-state-business-primary)',
  done: 'var(--dsw-alias-state-success-primary)',
  failed: 'var(--dsw-alias-state-error-primary)',
}

export function TaskLanes(props: TaskLanesProps): JSX.Element {
  const lanes = useMemo(() => groupNotesByLane(props.notes), [props.notes])
  // 当前被拖拽经过的列（高亮投放目标）。
  const [dropOver, setDropOver] = useState<TaskStatus | null>(null)
  const notesById = useMemo(() => new Map(props.notes.map((note) => [note.id, note])), [props.notes])
  const rows = props.layout === 'rows'

  return (
    <div style={lanesWrapStyle}>
      {/* 横/竖版切换：侧栏窄时切横版（每条泳道一行横带），操作更顺手。 */}
      <div style={layoutSwitchStyle} role="group" aria-label="看板布局">
        <button
          type="button"
          aria-pressed={!rows}
          title="竖版：五列横排（默认）"
          aria-label="竖版布局"
          onClick={() => props.onLayoutChange('columns')}
          style={layoutBtn(!rows)}
        >
          <Columns3 size={13} />
          竖版
        </button>
        <button
          type="button"
          aria-pressed={rows}
          title="横版：每条泳道一行横带，适合窄侧栏"
          aria-label="横版布局"
          onClick={() => props.onLayoutChange('rows')}
          style={layoutBtn(rows)}
        >
          <Rows3 size={13} />
          横版
        </button>
      </div>
      <div
        style={rows ? lanesRowsStyle : lanesStyle}
        data-dsh-part="lanes"
        data-lane-layout={props.layout}
        aria-label="任务看板"
      >
      {lanes.map((lane) => {
        const count = lane.notes.length
        const dropping = dropOver === lane.status
        return (
          <section
            key={lane.status}
            data-dsh-part="lane"
            data-lane-layout={props.layout}
            data-dropping={dropping}
            className={styles.lane}
            style={{
              ...(rows ? laneRowStyle : laneStyle),
              ...(dropping ? { boxShadow: `inset 0 0 0 1.5px ${t.pinAccent}` } : {}),
            }}
            aria-label={`${lane.label}（${count} 张便签）`}
            onDragEnter={(e) => {
              e.preventDefault()
              setDropOver(lane.status)
            }}
            onDragOver={(e) => {
              // busy 时拒绝投放（防与执行中的更新竞争）。
              if (props.busy) return
              e.preventDefault()
              e.dataTransfer.dropEffect = 'move'
            }}
            onDragLeave={(e) => {
              // 离开整个列（而非进入子元素）才清除高亮。
              const related = e.relatedTarget
              if (!(related instanceof Node) || !e.currentTarget.contains(related)) {
                setDropOver((prev) => (prev === lane.status ? null : prev))
              }
            }}
            onDrop={(e) => {
              e.preventDefault()
              setDropOver((prev) => (prev === lane.status ? null : prev))
              if (props.busy) return
              const noteId = e.dataTransfer.getData('text/plain') as NoteId | ''
              if (!noteId) return
              const dropped = notesById.get(noteId)
              if (!dropped) return
              // 同列（lane.status 一致）放下 = 无操作，不触发无谓写入。
              if (dropped.lane?.status === lane.status) return
              props.onMove(noteId, lane.status)
            }}
          >
            <header style={rows ? laneHeaderRowStyle : laneHeaderStyle}>
              <i style={{ ...statusDot, background: STATUS_DOT[lane.status] }} aria-hidden="true" />
              <h3 style={rows ? laneTitleVertical : laneTitleStyle}>{lane.label}</h3>
              <span style={laneCountStyle}>{count}</span>
              <button
                type="button"
                title={`在「${lane.label}」列新建任务`}
                aria-label={`在「${lane.label}」列新建任务`}
                disabled={props.busy}
                onClick={() => props.onCreateTask(lane.status)}
                style={{ ...laneAddBtn, ...(props.busy ? laneAddBtnDisabled : {}) }}
              >
                <Plus size={13} />
              </button>
            </header>
            {count === 0 ? (
              <div style={rows ? laneEmptyRowStyle : laneEmptyStyle}>暂无事项</div>
            ) : (
              <ul className={styles.laneCards} style={rows ? laneListRowStyle : laneListStyle}>
                {lane.notes.map((note) => (
                  <TaskLaneCard
                    key={note.id}
                    note={note}
                    busy={props.busy}
                    {...(rows ? { fixedWidth: 240 } : {})}
                    onEdit={() => props.onEdit(note)}
                    onTogglePin={() => props.onTogglePin(note)}
                    onToggleArchive={() => props.onToggleArchive(note)}
                    onRemove={() => props.onRemove(note)}
                    onExecute={() => props.onExecute(note)}
                    onReset={() => props.onReset(note)}
                    onSetDue={(dueAt) => props.onSetDue(note, dueAt)}
                    onToggleSchedule={() => props.onToggleSchedule(note)}
                    onClearTaskSession={() => props.onClearTaskSession(note)}
                    {...(props.onJumpSession !== undefined && note.lane?.sessionId !== undefined
                      ? { onJumpSession: () => props.onJumpSession?.(note) }
                      : {})}
                  />
                ))}
              </ul>
            )}
          </section>
        )
      })}
      </div>
    </div>
  )
}

/* ---------- 样式 ---------- */

/** 外层：布局切换条 + 泳道主体（纵向撑满）。 */
const lanesWrapStyle: React.CSSProperties = {
  height: '100%',
  minHeight: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
}
const layoutSwitchStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 2,
  flex: 'none',
  alignSelf: 'flex-end',
}
function layoutBtn(active: boolean): React.CSSProperties {
  return {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    height: 26,
    padding: '0 9px',
    border: `0.5px solid ${t.borderL1}`,
    borderRadius: 8,
    fontSize: 12,
    cursor: 'pointer',
    color: active ? t.onPrimary : t.labelSecondary,
    background: active ? t.primaryFill : 'transparent',
  }
}
const lanesStyle: React.CSSProperties = {
  height: '100%',
  minHeight: 0,
  display: 'grid',
  gridAutoFlow: 'column',
  gridAutoColumns: 'minmax(280px, 1fr)',
  gap: 10,
  overflowX: 'auto',
  overflowY: 'hidden',
  padding: '2px 0',
}
/** 横版泳道主体：每条泳道一行横带，上下堆叠，整体纵向滚动。 */
const lanesRowsStyle: React.CSSProperties = {
  flex: 1,
  minHeight: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  overflowY: 'auto',
  overflowX: 'hidden',
  padding: '2px 0',
}
/** 横版单条泳道：左侧标题 + 右侧横向滚动的卡片带。 */
const laneRowStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'stretch',
  gap: 8,
  minWidth: 0,
  boxSizing: 'border-box',
  borderRadius: 12,
  flex: 'none',
  padding: '6px 8px',
  background: 'var(--dsw-alias-bg-layer-1, transparent)',
}
const laneHeaderRowStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'flex-start',
  gap: 6,
  padding: '6px 4px',
  flex: '0 0 40px',
  minWidth: 0,
}
const laneListRowStyle: React.CSSProperties = {
  listStyle: 'none',
  margin: 0,
  padding: 0,
  display: 'flex',
  flexDirection: 'row',
  gap: 8,
  flex: '1 1 auto',
  minWidth: 0,
  overflowX: 'auto',
  overflowY: 'hidden',
  alignItems: 'stretch',
}
const laneEmptyRowStyle: React.CSSProperties = {
  flex: '1 1 auto',
  display: 'flex',
  alignItems: 'center',
  fontSize: 12,
  color: t.labelTertiary,
  padding: '0 6px',
}
const laneStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  minWidth: 0,
  height: '100%',
  boxSizing: 'border-box',
  borderRadius: 12,
  overflow: 'hidden',
}
const laneHeaderStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 7,
  padding: '10px 10px 8px',
  flex: 'none',
}
const statusDot: React.CSSProperties = {
  width: 8,
  height: 8,
  borderRadius: 4,
  flex: 'none',
  display: 'inline-block',
}
const laneTitleStyle: React.CSSProperties = {
  margin: 0,
  flex: 1,
  minWidth: 0,
  fontSize: 13,
  fontWeight: 600,
  color: t.labelPrimary,
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
}
/** 竖版列头：类型标题竖排（垂直文字），竖长条，给卡片腾出整列宽度。 */
const laneTitleVertical: React.CSSProperties = {
  margin: 0,
  writingMode: 'vertical-rl',
  textOrientation: 'upright',
  fontSize: 13,
  fontWeight: 600,
  letterSpacing: 1,
  color: t.labelPrimary,
  whiteSpace: 'nowrap',
}
const laneCountStyle: React.CSSProperties = {
  flex: 'none',
  fontSize: 12,
  color: t.labelTertiary,
  fontVariantNumeric: 'tabular-nums',
}
const laneAddBtn: React.CSSProperties = {
  flex: 'none',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 22,
  height: 22,
  padding: 0,
  border: 'none',
  borderRadius: 6,
  background: 'transparent',
  color: t.labelSecondary,
  cursor: 'pointer',
}
const laneAddBtnDisabled: React.CSSProperties = {
  opacity: 0.45,
  cursor: 'default',
}
const laneListStyle: React.CSSProperties = {
  flex: 1,
  minHeight: 0,
  margin: 0,
  padding: '0 8px 8px',
  listStyle: 'none',
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
  overflowY: 'auto',
}
const laneEmptyStyle: React.CSSProperties = {
  flex: 1,
  margin: '0 8px 8px',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  border: `1px dashed ${t.borderL2}`,
  borderRadius: 8,
  color: t.labelTertiary,
  fontSize: 12,
}
