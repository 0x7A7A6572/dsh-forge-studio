import { describe, expect, it } from 'vitest'
import {
  storageKey,
  validateMemberName,
  validateProfile,
  validateProfileFields,
  validateTeam,
  validateTeamFields,
} from '../packages/plugin-agent-studio/src/domain.ts'
import type { AgentProfile, TeamMemberRef, TeamProfile } from '../packages/plugin-agent-studio/src/types.ts'

function member(profileId: string): TeamMemberRef {
  return { profileId }
}

function team(members: TeamMemberRef[]): TeamProfile {
  return { id: 't1', name: 'Team', description: '', members, createdAt: 0, updatedAt: 0 }
}

/** 与客户端 emptyProfile() 同形：新建草稿的 id 是空串。 */
function draftProfile(id: string): AgentProfile {
  return {
    id,
    name: 'new-agent',
    displayName: '新 Agent',
    description: '',
    rolePrompt: '',
    model: null,
    context: 'fresh',
    maxDepth: 1,
    createdAt: 0,
    updatedAt: 0,
  }
}

describe('agent studio domain', () => {
  it('accepts lower-kebab names and rejects invalid ones', () => {
    expect(validateMemberName('reviewer')).toBeUndefined()
    expect(validateMemberName('reviewer-2')).toBeUndefined()
    expect(validateMemberName('Reviewer')).toBeDefined()
    expect(validateMemberName('lead')).toBeDefined()
    expect(validateMemberName('')).toBeDefined()
  })

  it('rejects duplicate profile references in a team', () => {
    expect(validateTeam(team([member('m1'), member('m1')]))).toContain('重复')
  })

  it('accepts a team with unique profile references', () => {
    expect(validateTeam(team([member('m1'), member('m2')]))).toBeUndefined()
  })

  it('produces path-safe storage keys', () => {
    expect(storageKey('session:1', 'team/2', 'member 3')).toMatch(/^[a-zA-Z0-9_-]+$/)
  })

  // 回归：新增智能体/团队时草稿 id 为空，id 由 name 推导（service.saveProfile/saveTeam），
  // 校验不能拿「落盘记录」的标准卡草稿，否则新建永远报 profile id / team id 不能为空。
  it('accepts a new profile draft whose id is still empty', () => {
    expect(validateProfileFields(draftProfile(''))).toBeUndefined()
    expect(validateProfile(draftProfile(''))).toBe('profile id 不能为空')
    expect(validateProfile(draftProfile('new-agent'))).toBeUndefined()
  })

  it('accepts a new team draft whose id is still empty', () => {
    expect(validateTeamFields({ ...team([member('m1')]), id: '' })).toBeUndefined()
    expect(validateTeam({ ...team([member('m1')]), id: '' })).toBe('team id 不能为空')
  })

  it('still rejects drafts missing the fields that have no fallback', () => {
    expect(validateProfileFields({ ...draftProfile(''), displayName: ' ' })).toBe('显示名不能为空')
    expect(validateProfileFields({ ...draftProfile(''), name: 'Not Kebab' })).toBeDefined()
    expect(validateTeamFields({ ...team([]), id: '' })).toBe('团队至少需要一个成员')
  })
})
