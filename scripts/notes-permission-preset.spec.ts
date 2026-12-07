/**
 * 任务便签「执行会话权限预设」的存储与归一语义。
 *
 * 背景：任务执行默认每次新开会话，新会话按宿主默认权限跑，容易被审批/权限拦住。
 * M? 给任务 lane 加了可选 permissionPreset，执行时据此初始化新会话的权限。
 * 这里钉住两件事：存储 schema 能接受该可选字段（旧记录仍可解析），以及空串归一为 undefined。
 */
import { describe, expect, it } from 'vitest'
import { noteRecordSchema } from '../packages/plugin-notes/src/domain.ts'
import { normalizePermissionPreset } from '../packages/plugin-notes/src/schedule.ts'

function baseRecord(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'note-1',
    title: '任务',
    text: '正文',
    pinned: false,
    archived: false,
    color: 'yellow',
    origin: 'user',
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  }
}

describe('noteRecordSchema · lane.permissionPreset', () => {
  it('无该字段的旧任务记录仍可解析（缺省即宿主默认）', () => {
    const parsed = noteRecordSchema.parse(baseRecord({ lane: { status: 'todo' } }))
    expect(parsed.lane?.permissionPreset).toBeUndefined()
  })

  it('带 permissionPreset 的任务记录能通过且原样保留', () => {
    const parsed = noteRecordSchema.parse(baseRecord({
      lane: { status: 'todo', permissionPreset: 'danger-full-access' },
    }))
    expect(parsed.lane?.permissionPreset).toBe('danger-full-access')
  })

  it('带 sessionId 绑定的任务记录能通过且原样保留（旧记录缺省即可解析）', () => {
    const parsed = noteRecordSchema.parse(baseRecord({
      lane: { status: 'todo', sessionId: 'session-abc' },
    }))
    expect(parsed.lane?.sessionId).toBe('session-abc')
    expect(noteRecordSchema.parse(baseRecord({ lane: { status: 'todo' } })).lane?.sessionId).toBeUndefined()
  })

  it('permissionPreset 类型非法（数字）时拒绝', () => {
    expect(() => noteRecordSchema.parse(baseRecord({
      lane: { status: 'todo', permissionPreset: 123 },
    }))).toThrow()
  })
})

describe('normalizePermissionPreset', () => {
  it('空串 / 空白 / undefined → undefined（不指定，沿用宿主默认）', () => {
    expect(normalizePermissionPreset('')).toBeUndefined()
    expect(normalizePermissionPreset('   ')).toBeUndefined()
    expect(normalizePermissionPreset(undefined)).toBeUndefined()
  })

  it('有值 → trim 后保留', () => {
    expect(normalizePermissionPreset('  read-only ')).toBe('read-only')
  })
})
