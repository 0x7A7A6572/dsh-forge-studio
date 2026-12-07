/**
 * notes storage domain 声明：identity、格式版本与 zod 记录 schema。
 * 数据持久化只走 ctx.storage（storage-json 后端）之上的 storage-domain，
 * 不自造持久化。
 */

import type { ZodType } from 'zod'
import { z } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { DEFAULT_NOTE_COLOR, NOTE_COLORS, NOTE_ORIGINS, normalizeNoteColor } from './types.ts'
import type { NoteId, NoteRecord } from './types.ts'

/**
 * 任务状态枚举（与 types.ts 的 TaskStatus 保持同步）。写死字面量数组以防
 * domain ↔ types 出现 import 环；改动 types.ts 的 TaskStatus 时须同步此处。
 */
const NOTE_TASK_STATUSES = ['backlog', 'todo', 'running', 'done', 'failed'] as const

/**
 * 定时形态枚举（与 types.ts 的 ScheduleMode 保持同步）。同上写死字面量数组，
 * 避免 domain ↔ types 的 import 环；改动 types.ts 时须同步此处。
 */
const NOTE_SCHEDULE_MODES = ['once', 'interval', 'daily', 'weekly', 'monthly'] as const

/**
 * 便签记录 schema：存储边界校验（storage-domain 打开时全量校验）。
 * color 带默认值：旧记录（v1 无该字段）打开时不炸，解析即回填默认黄。
 * zod 的 brand 与自有 Branded<NoteId> 符号不互通，这里用形状收窄声明，
 * 运行时校验仍覆盖全部字段。
 */
export const noteRecordSchema = z.object({
  id: z.string(),
  title: z.string(),
  text: z.string(),
  pinned: z.boolean(),
  // archived 带默认值：v1 旧记录（无该字段）打开时不炸，解析即回填 false。
  archived: z.boolean().default(false),
  // color 带默认值：旧记录（v1 无该字段）打开时不炸，解析即回填默认黄。
  // preprocess 归一历史紫色（v1 曾含紫，任务泳道分类收敛后移除）→ 灰，防旧数据炸库。
  color: z.preprocess(
    (v) => normalizeNoteColor(v) ?? v,
    z.enum(NOTE_COLORS).default(DEFAULT_NOTE_COLOR),
  ),
  // origin 带默认值：v1 旧记录（无该字段）打开时不炸，解析即回填 'user'。
  origin: z.enum(NOTE_ORIGINS).default('user'),
  // lane 可选（无默认、不回填）：存在即任务（进泳道），缺省 = 普通便签。
  // 旧记录天然无该字段，解析不炸；status 用五状态字面量枚举，run 帧
  // startedAt 必填、finishedAt/ok/summary 可选。
  // agentPreset / model 是可选执行目标（M2）：缺省 = 宿主默认；同样 optional，
  // 旧记录与新记录都能过。
  lane: z
    .object({
      status: z.enum(NOTE_TASK_STATUSES),
      run: z
        .object({
          startedAt: z.number(),
          finishedAt: z.number().optional(),
          ok: z.boolean().optional(),
          summary: z.string().optional(),
          // 发起方（旧记录无 → optional，视同 'user'）；见 types.ts NoteRun。
          by: z.enum(['user', 'schedule']).optional(),
        })
        .optional(),
      runs: z
        .array(
          z.object({
            startedAt: z.number(),
            finishedAt: z.number().optional(),
            ok: z.boolean().optional(),
            summary: z.string().optional(),
            by: z.enum(['user', 'schedule']).optional(),
          }),
        )
        .optional(),
      agentPreset: z.string().optional(),
      model: z
        .object({
          provider: z.string(),
          model: z.string(),
          reasoningEffort: z.string().optional(),
        })
        .optional(),
      // 执行会话权限预设（旧记录无 → optional；见 types.ts NoteLane.permissionPreset）。
      permissionPreset: z.string().optional(),
      // 绑定的执行会话 id（旧记录无 → optional；见 types.ts NoteLane.sessionId）。
      sessionId: z.string().optional(),
    })
    .optional(),
  // schedule 可选（无默认、不回填）：任务定时执行日程（仅任务便签有意义）。
  // 旧记录天然无该字段，解析不炸；缺省 = 不定时。nextAt 为 host 计算的权威下次时刻
  // （必填），其余触发参数按 mode 取用。旧数据里不存在的字段一律 optional。
  schedule: z
    .object({
      enabled: z.boolean(),
      mode: z.enum(NOTE_SCHEDULE_MODES),
      at: z.number().optional(),
      everyMin: z.number().optional(),
      time: z.string().optional(),
      weekdays: z.array(z.number()).optional(),
      monthDay: z.number().optional(),
      endAt: z.number().optional(),
      nextAt: z.number(),
      lastFiredAt: z.number().optional(),
      lastResult: z.string().optional(),
      // 错误边界计数（旧记录无 → optional；见 types.ts NoteSchedule）。
      failureStreak: z.number().optional(),
      runCount: z.number().optional(),
    })
    .optional(),
  // workspace 可选（无默认、不回填）：任务执行工作区（绝对目录路径）。旧记录
  // 天然无该字段，解析不炸；缺省 = 执行会被拒（任务必须有工作区，M1-4）。
  workspace: z.string().optional(),
  // dueAt 可选（无默认、不回填）：截止时刻（绝对 ms）。旧记录天然无该字段。
  dueAt: z.number().optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
}) as unknown as ZodType<NoteRecord>

/**
 * 执行租约记录：每张任务便签至多一条 active lease（key = noteId，随撤销即删，
 * 无状态机）。sessionId 为发起执行的会话标识；grantedAt 为授权时刻。
 */
export interface TaskLease {
  readonly noteId: NoteId
  readonly sessionId: string
  readonly grantedAt: number
}

/**
 * 租约记录 schema：存储边界校验。noteId 在介质上是普通字符串，接口层才品牌化为
 * NoteId（与 noteRecordSchema 的 id 同款收窄）；zod 形状校验仍覆盖全部字段。
 */
export const taskLeaseSchema = z.object({
  noteId: z.string(),
  sessionId: z.string(),
  grantedAt: z.number(),
}) as unknown as ZodType<TaskLease>

/**
 * notes 域：notes 与 leases 两张表，per-record 布局（每条记录一份文档，便于增删）。
 * 格式版本 1；介质版本不符会在 open 时拒绝。
 */
export const notesDomain = defineDomain({
  name: 'notes',
  version: 1,
  layout: 'per-record',
  tables: {
    notes: domainTable<NoteId, NoteRecord>(noteRecordSchema),
    leases: domainTable<NoteId, TaskLease>(taskLeaseSchema),
  },
})
