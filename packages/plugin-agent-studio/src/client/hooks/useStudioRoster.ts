/**
 * 智能体团队的会话数据源（§6.3）：合成模型输入 roster。零 RPC，全部来自框架已有的会话 store。
 *
 * 宿主 0.2.3（agent-team 投影 `stateVersion: 7`）把团队成员从旧的 `agentTeam.members`
 * 移走了：`agentTeam` 现在只带任务板（`{ enabled, tasks[], failure? }`），成员改由
 * `subagentCatalog` 投影单独提供（`SubagentCatalogEntry[]`：`{ id, createdAt, mode, label?, name? }`）。
 * 因此这里：
 *   - 成员 = `subagentCatalog` 的子会话行（全部按 teammate）；
 *   - 队长（lead）= 会话自身，投影里没有，这里合成一行 `role: 'lead'`，让像素办公室保留接待台形象；
 *   - 任务板 = `agentTeam.tasks`（新 `TeamTaskView`，字段与 `StudioSharedTaskProjection` 对齐）；
 *   - running = status store，缺失回退 sessions.byId。
 *
 * 宿主的 ui-session 适配器把 useSessions/useSessionStatus 并进 GlobalStandardProps、
 * useSession/sessionId 并进 SessionStandardProps；这里把快照当不透明值选中后再按
 * 本地视图类型读取，避免与宿主的类型合并发生 TS2717 冲突。
 */
import { useMemo } from 'react'
import type { SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots'
import type { StudioRosterMember } from '../core/pixel/studio-model.ts'
import type { StudioSharedTaskProjection } from '../core/pixel/task-model.ts'

/** `subagentCatalog` 投影一行的最小切片（@deepseek-ai/dsh-subagent 的 SubagentCatalogEntry）。 */
export interface StudioSubagentCatalogEntry {
  readonly id: string
  /** `one-shot` / `external` / `continuable` / `unknown`。 */
  readonly mode: 'one-shot' | 'external' | 'continuable' | 'unknown'
  /** 持久化创建标签；continuable / external 一定有。 */
  readonly label?: string
  /** 在父会话子节点中唯一的名字；历史条目可能缺失。 */
  readonly name?: string
}

/** agentTeam 投影的最小切片（0.2.3 起只有任务板，没有 members）。 */
export interface StudioTeamProjection {
  /** 团队共享任务板（TeamTaskView）：ownerName 归属、status、ready、writeScopes。 */
  readonly tasks?: readonly StudioSharedTaskProjection[]
  readonly failure?: string
  /** 旧宿主（≤0.2.2）曾有 members，保留可选以兼容读取（不再使用）。 */
  readonly members?: readonly unknown[]
}

/** 本地视图类型：只描述本面板读取的字段（对宿主快照做结构性收窄）。 */
export interface StudioSessionsView {
  readonly byId?: Readonly<Record<string, { running?: boolean } | undefined>>
  readonly phase?: string
  readonly projectionsBySession?: Readonly<
    Record<string, {
      readonly state?: string
      readonly values?: {
        readonly agentTeam?: StudioTeamProjection
        readonly subagentCatalog?: readonly StudioSubagentCatalogEntry[]
      }
    }>
  >
}

export interface StudioStatusView {
  get(memberId: string): { running?: boolean } | undefined
}

export interface StudioSessionView {
  readonly subagent?: { readonly address: { readonly parentSessionId?: string } } | null
}

/** slot 标准 props 里被本面板消费的三个 hook（运行时由宿主按 scope 注入）。 */
export interface StudioSessionHooks {
  useSessions: SnapshotSelectorHook<unknown>
  useSessionStatus: SnapshotSelectorHook<unknown>
  useSession: SnapshotSelectorHook<unknown>
}

export type StudioProjectionPhase = 'ready' | 'pending' | 'missing'

export interface StudioRosterState {
  /** lead 会话 id：teammate 会话里上溯父会话（官方同款公式）。 */
  readonly leadId: string
  readonly members: readonly StudioRosterMember[]
  /** lead 会话 agentTeam 投影里的共享任务板；投影未就绪时为空数组。 */
  readonly tasks: readonly StudioSharedTaskProjection[]
  readonly projection: StudioProjectionPhase
  readonly failure?: string
}

/** 投影未就绪时的稳定空任务板（避免每次渲染造新数组击穿下游 memo）。 */
const EMPTY_TASKS: readonly StudioSharedTaskProjection[] = []

/** 队长行的显示名：宿主投影不带 lead，这里给一个固定名（像素办公室里就是接待台那位）。 */
const LEAD_DISPLAY_NAME = 'Lead'

/**
 * 复刻宿主 `entryName`：continuable / external 用 name 再退 label / id，其余（one-shot / unknown）用 id。
 * @param entry - 一行 catalog。
 * @returns 该行的显示名。
 */
function entryName(entry: StudioSubagentCatalogEntry): string {
  return entry.mode === 'continuable' || entry.mode === 'external'
    ? entry.name ?? entry.label ?? entry.id
    : entry.name ?? entry.id
}

/**
 * 合成模型输入 roster。
 *
 * 选择器只回传快照内的稳定引用，避免 selector 每次造新对象触发重渲染。
 */
export function useStudioRoster(
  sessionId: string,
  hooks: StudioSessionHooks,
): StudioRosterState {
  const parentSessionId = hooks.useSession(
    (snapshot) => (snapshot as StudioSessionView | undefined)?.subagent?.address.parentSessionId,
  )
  const leadId = parentSessionId ?? sessionId
  const catalog = hooks.useSessions(
    (snapshot) =>
      (snapshot as StudioSessionsView | undefined)?.projectionsBySession?.[leadId]?.values
        ?.subagentCatalog,
  )
  const team = hooks.useSessions(
    (snapshot) =>
      (snapshot as StudioSessionsView | undefined)?.projectionsBySession?.[leadId]?.values
        ?.agentTeam,
  )
  const entryState = hooks.useSessions(
    (snapshot) =>
      (snapshot as StudioSessionsView | undefined)?.projectionsBySession?.[leadId]?.state,
  )
  const listPhase = hooks.useSessions((snapshot) => (snapshot as StudioSessionsView | undefined)?.phase)
  const byId = hooks.useSessions((snapshot) => (snapshot as StudioSessionsView | undefined)?.byId)
  const status = hooks.useSessionStatus((snapshot) => snapshot) as StudioStatusView | undefined

  const members = useMemo<readonly StudioRosterMember[]>(() => {
    const rows = Array.isArray(catalog) ? catalog : []
    // 队长：投影不带 lead（0.2.3），合成一行坐接待台；sessionId 取 lead 会话 id。
    const lead: StudioRosterMember = {
      id: leadId,
      name: LEAD_DISPLAY_NAME,
      role: 'lead',
      phase: 'active',
    }
    // 成员：catalog 的子会话行，全部按 teammate；running 取 status / byId 回退。
    const teammates = rows
      .filter((entry) => entry.id !== leadId)
      .map((entry): StudioRosterMember => {
        const running = status?.get(entry.id)?.running ?? byId?.[entry.id]?.running
        return {
          id: entry.id,
          name: entryName(entry),
          role: 'teammate',
          phase: running === true ? 'active' : 'active',
          ...(running === undefined ? {} : { running }),
        }
      })
    return [lead, ...teammates]
  }, [catalog, leadId, status, byId])

  // 就绪判定：catalog 是成员来源，team 是任务板来源；任一已到即算 ready。
  const ready = catalog !== undefined || team !== undefined
  const projection: StudioProjectionPhase = ready
    ? 'ready'
    : entryState === 'loading' || listPhase === 'pending'
      ? 'pending'
      : 'missing'
  return {
    leadId,
    members,
    tasks: team?.tasks ?? EMPTY_TASKS,
    projection,
    ...(team?.failure !== undefined ? { failure: team.failure } : {}),
  }
}
