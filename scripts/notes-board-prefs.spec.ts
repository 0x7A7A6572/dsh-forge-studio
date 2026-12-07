/**
 * 第二批 UI 优化里可纯测的部分：
 *  - filterTaskNotes：「隐藏任务便签」筛选（纸卡墙）。
 *  - board-prefs：持久化偏好的默认值与读写（jsdom 下走 localStorage）。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { filterTaskNotes } from '../packages/plugin-notes/src/client/core/board-filter.ts'
import {
  boardPrefs,
  __resetBoardPrefsForTest,
} from '../packages/plugin-notes/src/client/core/board-prefs.ts'
import type { NoteRecord } from '../packages/plugin-notes/src/types.ts'

function note(extra: Partial<NoteRecord>): NoteRecord {
  return {
    id: (extra.id ?? 'n') as NoteRecord['id'],
    title: '',
    text: '',
    pinned: false,
    archived: false,
    color: 'yellow',
    origin: 'user',
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  }
}

describe('filterTaskNotes', () => {
  const plain = note({ id: 'p1' })
  const task = note({ id: 't1', lane: { status: 'todo' } })

  it('hide=false 原样返回（不过滤）', () => {
    expect(filterTaskNotes([plain, task], false)).toEqual([plain, task])
  })

  it('hide=true 剔除带 lane 的任务便签，只留普通便签', () => {
    expect(filterTaskNotes([plain, task], true)).toEqual([plain])
  })

  it('保持传入顺序', () => {
    const a = note({ id: 'a' })
    const b = note({ id: 'b' })
    expect(filterTaskNotes([a, b], false).map((n) => n.id)).toEqual(['a', 'b'])
  })
})

describe('board-prefs · hideTaskNotes', () => {
  afterEach(() => __resetBoardPrefsForTest())

  it('默认关闭（false）', () => {
    __resetBoardPrefsForTest()
    expect(boardPrefs.hideTaskNotes).toBe(false)
  })

  it('切换后内存态即时生效并可订阅到', () => {
    __resetBoardPrefsForTest()
    let hits = 0
    const off = boardPrefs.subscribe(() => { hits += 1 })
    boardPrefs.setHideTaskNotes(true)
    expect(boardPrefs.hideTaskNotes).toBe(true)
    expect(hits).toBe(1)
    boardPrefs.setHideTaskNotes(true) // 重复设同一值不触发
    expect(hits).toBe(1)
    off()
  })

  it('写入 localStorage（可跨会话持久）', () => {
    // 本仓库 vitest 跑在 node 环境（无 localStorage）；装一个最小假实现验证读写路径。
    const store = new Map<string, string>()
    const fakeStorage = {
      getItem: (k: string): string | null => store.get(k) ?? null,
      setItem: (k: string, v: string): void => { store.set(k, v) },
      removeItem: (k: string): void => { store.delete(k) },
    }
    ;(globalThis as { localStorage?: unknown }).localStorage = fakeStorage
    try {
      __resetBoardPrefsForTest()
      boardPrefs.setHideTaskNotes(true)
      const raw = store.get('zzerx-notes.board-prefs')
      expect(raw).toBeDefined()
      expect(JSON.parse(raw as string).hideTaskNotes).toBe(true)
    } finally {
      delete (globalThis as { localStorage?: unknown }).localStorage
    }
  })
})
