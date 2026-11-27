/** Agent Studio 的持久化 domain 声明与纯领域校验。 */

import { z } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type {
  AgentContextMode, AgentProfile, LaunchAssignment, ModelChoice, SessionBinding, TeamMode, TeamProfile,
} from './types.ts'

const modelChoiceSchema = z.object({
  provider: z.string(),
  model: z.string(),
  reasoningEffort: z.string().optional(),
  maxTokens: z.number().int().positive().optional(),
}) as unknown as z.ZodType<ModelChoice>

const agentProfileSchema = z.object({
  id: z.string(),
  name: z.string(),
  displayName: z.string(),
  description: z.string(),
  rolePrompt: z.string(),
  presetId: z.string().optional(),
  model: modelChoiceSchema.nullable(),
  context: z.enum(['fresh', 'fork']),
  maxDepth: z.number().int().min(0).max(8).default(1),
  avatarColor: z.number().int().min(0).max(4).optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
}) as unknown as z.ZodType<AgentProfile>

/** 旧版团队成员是完整 profile 快照；读入时收敛成 profileId 引用。 */
const legacyTeamMemberSchema = agentProfileSchema
const teamMemberRefSchema = z.object({ profileId: z.string() })
const teamMembersSchema = z
  .array(z.union([teamMemberRefSchema, legacyTeamMemberSchema]))
  .transform((members) => members.map((member) =>
    'profileId' in member ? member : { profileId: member.id },
  ))

const teamProfileSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  members: teamMembersSchema,
  createdAt: z.number(),
  updatedAt: z.number(),
}) as unknown as z.ZodType<TeamProfile>

const sessionBindingSchema = z.object({
  sessionId: z.string(),
  mode: z.enum(['none', 'solo', 'team']),
  profileId: z.string().optional(),
  teamId: z.string().optional(),
  updatedAt: z.number(),
}) as unknown as z.ZodType<SessionBinding>

const launchAssignmentSchema = z.object({
  id: z.string(),
  leadSessionId: z.string(),
  teamId: z.string(),
  memberName: z.string(),
  profileId: z.string(),
  createdAt: z.number(),
}) as unknown as z.ZodType<LaunchAssignment>

export const agentStudioDomain = defineDomain({
  // 域名带 monorepo 前缀命名空间（UNIT_NAME_RE 只允许 [a-z0-9_]，用下划线分层）。
  name: 'dsh_forge_studio_agent_studio',
  version: 1,
  layout: 'per-record',
  tables: {
    profiles: domainTable<string, AgentProfile>(agentProfileSchema),
    teams: domainTable<string, TeamProfile>(teamProfileSchema),
    bindings: domainTable<string, SessionBinding>(sessionBindingSchema),
    assignments: domainTable<string, LaunchAssignment>(launchAssignmentSchema),
  },
})

export const MEMBER_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u
export const MAX_MEMBER_NAME = 64

export function normalizeName(value: string): string {
  return value.trim().toLowerCase()
}

export function validateMemberName(name: string): string | undefined {
  if (name === 'lead') return '名字不能是 "lead"'
  if (name.length === 0) return '名字不能为空'
  if (name.length > MAX_MEMBER_NAME) return `名字不能超过 ${MAX_MEMBER_NAME} 个字符`
  if (!MEMBER_NAME.test(name)) return '名字只能是小写字母、数字和连字符（lower-kebab-case）'
  return undefined
}

/**
 * 除 id 之外的字段校验。**新建时 id 由 name 推导**（见 service.saveProfile），
 * 所以草稿的 id 允许为空 —— 只有落盘后的记录才要求 id 非空。
 */
export function validateProfileFields(profile: AgentProfile): string | undefined {
  if (profile.displayName.trim() === '') return '显示名不能为空'
  if (profile.model !== null && (profile.model.provider.trim() === '' || profile.model.model.trim() === '')) {
    return 'model 需要同时填写 provider 与 model'
  }
  return validateMemberName(profile.name)
}

export function validateProfile(profile: AgentProfile): string | undefined {
  if (profile.id.trim() === '') return 'profile id 不能为空'
  return validateProfileFields(profile)
}

/** 除 id 之外的团队校验；理由同 `validateProfileFields`。 */
export function validateTeamFields(team: TeamProfile): string | undefined {
  if (team.name.trim() === '') return '团队名不能为空'
  if (team.members.length === 0) return '团队至少需要一个成员'
  const ids = new Set<string>()
  for (const member of team.members) {
    if (member.profileId.trim() === '') return '成员引用的 profileId 不能为空'
    if (ids.has(member.profileId)) return `成员引用重复：${member.profileId}`
    ids.add(member.profileId)
  }
  return undefined
}

export function validateTeam(team: TeamProfile): string | undefined {
  if (team.id.trim() === '') return 'team id 不能为空'
  return validateTeamFields(team)
}

export function contextOf(value: string | undefined, fallback: AgentContextMode = 'fresh'): AgentContextMode {
  return value === 'fork' ? 'fork' : fallback
}

export function modeOf(value: string | undefined): TeamMode {
  return value === 'solo' || value === 'team' ? value : 'none'
}

/** 存储键必须匹配 per-record 后端的 SAFE_KEY_RE。 */
export function storageKey(...parts: string[]): string {
  return parts.join('__').replace(/[^a-zA-Z0-9_-]/g, '_')
}
