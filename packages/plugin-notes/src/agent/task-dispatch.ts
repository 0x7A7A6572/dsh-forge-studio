/**
 * 任务执行运行时：解析/恢复执行会话，再往会话投一次 prompt。
 * sessionController 是晚挂的重服务，故调用时才惰性解析；租约绑定会话 id。
 * 预设 / 模型 / 权限必须在 prompt 之前落到会话；工作区无默认值，本层不兜底。
 *
 * 「每次开新会话」的问题：一个会话一个 Agent，定时任务每次新开会话会让上下文无限膨胀，
 * 用户也找不到「某个任务一直在哪个会话里跑」。故支持会话绑定：便签 lane.sessionId 有值即
 * 用 resolveAgent 恢复（resume）该会话并续投；无值则按工作区新建，首次执行后由 service
 * 把新会话 id 回写进 lane，此后固定复用同一个会话。
 */

import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
// type-only：载入 Context 增广（ctx.sessionController）与请求形状。
import type {
  SessionCreateRequest,
  SessionListRequest,
  SessionPromptRequest,
  SessionRequestId,
  SessionSelectModelRequest,
} from '@deepseek-ai/dsh-api-session-controller'
import type { NotesTaskRuntime } from '../service.ts'
import type { NoteId, TaskModelGroup, TaskPermissionOption, TaskTargets } from '../types.ts'

/** 工作区候选上限：会话列表按活动时间序，取最靠前的若干个。 */
export const WORKSPACE_CANDIDATE_LIMIT = 12

/** 工作区注册表的结构面：按路径反查 / 创建 / 挂会话。缺席即降级（会话会落「未分组」）。 */
interface WorkspaceRegistryLookup {
  resolveByPath(path: string): Promise<{ readonly id: string; attachSession(sessionId: string): Promise<void> } | undefined>
  create(path: string): Promise<{ readonly id: string; attachSession(sessionId: string): Promise<void> }>
}

/** 权限预设目录的结构面：同样不 import 该包，缺席即降级。 */
interface PermissionPresetLookup {
  catalog(): Promise<{
    readonly options: readonly { readonly value: string; readonly name: string }[]
  }>
  setPreset(request: { readonly sessionId: string; readonly preset: string }): Promise<unknown>
}

/**
 * 会话控制器的「解析/恢复」面：schedule 运行时也走这条路恢复既有会话。
 * 故意用结构面而非 import 具体类型，避免与宿主版本耦合。
 */
interface ResolveAgentLookup {
  resolveAgent(sessionId: string): Promise<
    { readonly agent: { readonly id: string } } | { readonly error: unknown }
  >
}

/** Agent 预设目录的结构面：同样不 import 该包，缺席时下拉只剩「宿主默认」。 */
interface PresetLookup {
  list(): Promise<readonly {
    readonly id: string
    readonly name?: string
    readonly broken?: string
  }[]>
}

/**
 * 模型目录的结构面：dsh 0.3 起模型目录由 llm 服务提供（listProviders +
 * listModels），不再挂在 sessionController.modelCatalog 上。同样用结构面，
 * 避免新增 dsh-llm 依赖。
 */
interface LlmCatalogLookup {
  listProviders?(): readonly unknown[]
  listModels?(provider: string): Promise<readonly unknown[]>
}

export const TASK_DISPATCH_MARK = '⇲'

/** 首行必须只是「标记 + 标题」：会话列表只显示首行，据此区分会话。 */
export function buildTaskDispatchMessage(input: { readonly noteId: NoteId; readonly title: string }): string {
  const title = input.title || '无标题'
  return `${TASK_DISPATCH_MARK} ${title}\n\n【任务执行】请执行便签「${title}」（id: ${input.noteId}）中描述的任务。`
}

/** 本层抛错一律交 taskExecute 转成 dispatch-failed。 */
export function installTaskRuntime(ctx: Context): NotesTaskRuntime {
  const controller = () => {
    const sessionController = ctx.get('sessionController')
    if (sessionController === undefined) {
      throw new Error('sessionController 不可用：宿主未装配会话控制器，任务执行无法新建会话')
    }
    return sessionController
  }

  const workspaceRegistry = (): WorkspaceRegistryLookup | undefined =>
    ctx.get('workspaceRegistry') as WorkspaceRegistryLookup | undefined

  /**
   * 取得「任务工作区」对应的 Workspace id（并确保它已注册）。只反查不够：目录若尚未登记成
   * 工作区，反查返回 undefined，create 只能带 cwd，会话就不会归到任何工作区（「未分组」）。
   * 故这里反查失败即 create 注册该目录。
   */
  const ensureWorkspaceId = async (path: string): Promise<string | undefined> => {
    const registry = workspaceRegistry()
    if (registry === undefined) return undefined
    try {
      const existing = await registry.resolveByPath(path)
      if (existing !== undefined) return existing.id
      const created = await registry.create(path)
      return created.id
    } catch {
      return undefined
    }
  }

  /**
   * 兜底把会话挂到该目录的 Workspace 下（即使 create 走了 cwd 分支没 attach）。
   * 失败只记日志，不阻断执行。
   */
  const joinWorkspace = async (sessionId: string, path: string): Promise<void> => {
    const registry = workspaceRegistry()
    if (registry === undefined) return
    try {
      const workspace = await registry.resolveByPath(path)
      await workspace?.attachSession(sessionId)
    } catch (error) {
      ctx.logger.warn(`[plugin-notes] 执行会话挂载到工作区失败：path=${path}`, error)
    }
  }

  /** 失败降级空数组，不抛：没有候选不是错误。 */
  const listWorkspaces = async (): Promise<readonly string[]> => {
    const sessionController = ctx.get('sessionController')
    if (sessionController === undefined) return []
    try {
      const request: SessionListRequest = {}
      const value = await sessionController.list(request, new AbortController().signal)
      const seen = new Set<string>()
      const workspaces: string[] = []
      for (const item of value.items) {
        const cwd = item.cwd?.trim()
        if (cwd === undefined || cwd === '' || seen.has(cwd)) continue
        seen.add(cwd)
        workspaces.push(cwd)
        if (workspaces.length >= WORKSPACE_CANDIDATE_LIMIT) break
      }
      return workspaces
    } catch {
      return []
    }
  }

  return {
    /** 优先 workspaceId（会话才归组）；本层不碰文件系统，路径由宿主解析。 */
    async createSession(input) {
      // 已绑定会话：直接走「解析/恢复（resume）该会话」，让定时任务稳定落在同一会话里。
      // 注意 create({sessionId}) 只会复用**空白**会话，非空会话会被换成新会话，
      // 所以这里必须用 resolveAgent 的 resume 路径，而不是 create。
      if (input.sessionId !== undefined && input.sessionId.trim() !== '') {
        const resumed = await resumeSession(input.sessionId.trim())
        if (resumed) {
          // 恢复的会话若显式指定了权限预设，同样写一次（幂等；无变更不重复落事件）。
          if (input.permissionPreset !== undefined && input.permissionPreset.trim() !== '') {
            await applyPermissionPreset(resumed, input.permissionPreset.trim())
          }
          // 兜底：恢复的会话也要挂在任务工作区下（否则会显示「未分组」）。
          await joinWorkspace(resumed, input.workspace)
          return resumed
        }
        // 绑定的会话已不存在（被删/归档）：降级为按工作区新建，避免任务永久失败。
      }
      const workspaceId = await ensureWorkspaceId(input.workspace)
      const request: SessionCreateRequest = {
        ...(workspaceId !== undefined
          ? { workspaceId: workspaceId as NonNullable<SessionCreateRequest['workspaceId']> }
          : { cwd: input.workspace }),
        ...(input.agentPreset !== undefined ? { agentPreset: input.agentPreset } : {}),
      }
      const created = await controller().create(request)
      const sessionId = String(created.sessionId)
      // 兜底：即使 create 没 attach（走了 cwd 分支），也把会话挂到工作区，避免「未分组」。
      await joinWorkspace(sessionId, input.workspace)
      // 权限预设必须在 prompt 之前落到新会话，否则首个 turn 仍按宿主默认权限跑。
      // 未装 permissionPresets 的纯 UI 宿主静默跳过（不阻断执行）。
      if (input.permissionPreset !== undefined && input.permissionPreset.trim() !== '') {
        await applyPermissionPreset(sessionId, input.permissionPreset.trim())
      }
      return sessionId
    },
    /** 必须在 prompt 之前调用：模型对第一个 turn 生效。 */
    async selectModel(input) {
      const request: SessionSelectModelRequest = {
        sessionId: input.sessionId as SessionSelectModelRequest['sessionId'],
        provider: input.model.provider,
        model: input.model.model,
        ...(input.model.reasoningEffort !== undefined
          ? { reasoningEffort: input.model.reasoningEffort }
          : {}),
      }
      await controller().selectModel(request)
    },
    /** queue：不打断会话里正在跑的 turn。 */
    async prompt(input) {
      const request: SessionPromptRequest = {
        requestId: randomUUID() as SessionRequestId,
        sessionId: input.sessionId as SessionPromptRequest['sessionId'],
        mode: 'queue',
        content: [{ type: 'text', text: buildTaskDispatchMessage({ noteId: input.noteId, title: input.title }) }],
      }
      await controller().prompt(request, new AbortController().signal)
    },
    listWorkspaces,
    /** 两个来源独立降级，永远返回可用的（可能为空的）目录。 */
    async listTaskTargets(): Promise<TaskTargets> {
      const [models, presets, permissions] = await Promise.all([
        listModels(),
        listPresets(),
        listPermissionPresets(),
      ])
      return { models, presets, permissions }
    },
  }

  /** 读取 llm 服务；未声明的服务访问可能直接抛，get 与属性访问两条都包住。 */
  function llmCatalog(): LlmCatalogLookup | undefined {
    try {
      const viaGet = (ctx as unknown as { get?: (key: string) => unknown }).get?.('llm')
      if (viaGet !== undefined && viaGet !== null) return viaGet as LlmCatalogLookup
    } catch { /* 落到属性访问 */ }
    try {
      const viaProp = (ctx as unknown as Record<string, unknown>).llm
      if (viaProp !== undefined && viaProp !== null) return viaProp as LlmCatalogLookup
    } catch { /* 没有这个服务 */ }
    return undefined
  }

  async function listModels(): Promise<readonly TaskModelGroup[]> {
    const llm = llmCatalog()
    const listProviders = llm?.listProviders
    const listModelsOf = llm?.listModels
    if (llm === undefined || listProviders === undefined || listModelsOf === undefined) return []
    let providers: readonly unknown[]
    try {
      providers = listProviders.call(llm)
    } catch {
      return []
    }
    if (!Array.isArray(providers)) return []
    const asRecord = (value: unknown): Record<string, unknown> | undefined =>
      value !== null && typeof value === 'object' && !Array.isArray(value)
        ? value as Record<string, unknown>
        : undefined
    const nameOf = (record: Record<string, unknown>, fallback: string): string =>
      typeof record.name === 'string' && record.name !== '' ? record.name : fallback
    const groups = await Promise.all(providers.map(async (raw): Promise<TaskModelGroup | undefined> => {
      const provider = asRecord(raw)
      const providerId = typeof provider?.id === 'string' ? provider.id : ''
      if (provider === undefined || providerId === '') return undefined
      let models: readonly unknown[]
      try {
        models = await listModelsOf.call(llm, providerId)
      } catch {
        return undefined
      }
      if (!Array.isArray(models)) return undefined
      const options: { readonly id: string; readonly name: string }[] = []
      for (const entry of models) {
        const model = asRecord(entry)
        const modelId = typeof model?.id === 'string' ? model.id : ''
        if (model === undefined || modelId === '') continue
        options.push({ id: modelId, name: nameOf(model, modelId) })
      }
      if (options.length === 0) return undefined
      return { id: providerId, name: nameOf(provider, providerId), models: options }
    }))
    return groups.filter((group): group is TaskModelGroup => group !== undefined)
  }

  async function listPresets(): Promise<readonly { readonly id: string; readonly name: string }[]> {
    const presets = ctx.get('agentPresets') as PresetLookup | undefined
    if (presets === undefined) return []
    try {
      const rows = await presets.list()
      return rows
        .filter((row) => row.broken === undefined)
        .map((row) => ({ id: row.id, name: row.name ?? row.id }))
    } catch {
      return []
    }
  }

  /**
   * 把权限预设写到新建的执行会话上。走 permissionPresets 的 `setPreset` Remote：
   * 它是「写 permission/preset 与两个 knob」的唯一写入路径，且要求目标会话在本进程存活
   * （刚创建的会话天然满足）。宿主未装配该服务时静默跳过，不阻断执行。
   */
  async function applyPermissionPreset(sessionId: string, preset: string): Promise<void> {
    const permissions = ctx.get('permissionPresets') as PermissionPresetLookup | undefined
    if (permissions === undefined) return
    try {
      await permissions.setPreset({ sessionId, preset })
    } catch (error) {
      ctx.logger.warn(`[plugin-notes] 执行会话权限预设写入失败（按宿主默认继续）：preset=${preset}`, error)
    }
  }

  /**
   * 解析/恢复一个已绑定会话。返回其 id（成功）或 undefined（会话已不存在 / 控制器不支持）。
   * 用 resolveAgent 的 resume 语义（与 schedule 运行时一致），而非 create 的「复用空白会话」。
   */
  async function resumeSession(sessionId: string): Promise<string | undefined> {
    const sessionController = ctx.get('sessionController') as ResolveAgentLookup | undefined
    if (sessionController === undefined) return undefined
    try {
      const result = await sessionController.resolveAgent(sessionId)
      if ('error' in result) return undefined
      return String(result.agent.id)
    } catch {
      return undefined
    }
  }

  async function listPermissionPresets(): Promise<readonly TaskPermissionOption[]> {
    const permissions = ctx.get('permissionPresets') as PermissionPresetLookup | undefined
    if (permissions === undefined) return []
    try {
      const catalog = await permissions.catalog()
      return catalog.options
        .filter((option) => option.value !== 'custom')
        .map((option) => ({ id: option.value, name: option.name }))
    } catch {
      return []
    }
  }
}
