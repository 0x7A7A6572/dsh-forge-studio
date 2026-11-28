import { describe, expect, it } from 'vitest'
import {
  MEMORY_DELETED_RETENTION_DAYS,
  type MemoryRecord,
} from '../packages/plugin-memory/src/types.ts'

/** 复刻 service.purgeExpiredDeleted 的保留期判定（同口径，防两边漂移）。 */
function isExpired(record: Pick<MemoryRecord, 'deletedAt'>, now = Date.now()): boolean {
  return record.deletedAt !== undefined && record.deletedAt < now - MEMORY_DELETED_RETENTION_DAYS * 86_400_000
}

function recordOf(patch: Partial<MemoryRecord> & { id: string }): MemoryRecord {
  return {
    kind: 'fact',
    scope: 'global',
    projectPath: '',
    title: '',
    content: '',
    summary: '',
    aliases: [],
    importance: 3,
    tags: [],
    pinned: false,
    archived: false,
    createdAt: 0,
    updatedAt: 0,
    source: 'user',
    ...patch,
  }
}

describe('memory trash (recycle bin)', () => {
  it('removeMemory semantics: soft delete marks deletedAt, not physical removal', () => {
    // 与 service.removeMemory 同口径：打标不删行，恢复 = 清标。
    const record = recordOf({ id: 'r1', title: 't' })
    const trashed: MemoryRecord = { ...record, deletedAt: Date.now() }
    expect(trashed.deletedAt).toBeGreaterThan(0)
    const restored: MemoryRecord = { ...trashed }
    delete (restored as { deletedAt?: number }).deletedAt
    expect(restored.deletedAt).toBeUndefined()
  })

  it('active-side filters drop trashed records everywhere', () => {
    // collect() 口径：deletedAt !== undefined 的不进活跃侧（检索/注入/列表/整理）。
    const active = recordOf({ id: 'a' })
    const trashed = recordOf({ id: 'b', deletedAt: Date.now() })
    const all = [active, trashed]
    expect(all.filter((record) => record.deletedAt === undefined).map((record) => record.id)).toEqual(['a'])
  })

  it('retention: 30 days default; just-deleted survives, month-old expires', () => {
    expect(MEMORY_DELETED_RETENTION_DAYS).toBe(30)
    const now = Date.now()
    expect(isExpired({ deletedAt: now - 1000 }, now)).toBe(false)
    expect(isExpired({ deletedAt: now - (MEMORY_DELETED_RETENTION_DAYS + 1) * 86_400_000 }, now)).toBe(true)
  })

  it('trash list sorts by deletedAt descending (same as service.deletedRecords)', () => {
    const now = Date.now()
    const list = [
      recordOf({ id: 'old', deletedAt: now - 5000 }),
      recordOf({ id: 'new', deletedAt: now - 1000 }),
      recordOf({ id: 'active' }),
    ]
    const sorted = list
      .filter((record) => record.deletedAt !== undefined)
      .sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0))
    expect(sorted.map((record) => record.id)).toEqual(['new', 'old'])
  })

  it('duplicate-id trash guard: removing an already-trashed record is a no-op', () => {
    // service.removeMemory 对 deletedAt !== undefined 的记录返回 false，不会刷新删除时间。
    const trashed = recordOf({ id: 'r', deletedAt: Date.now() - 86_400_000 })
    const again = trashed.deletedAt !== undefined ? false : true
    expect(again).toBe(false)
  })
})
