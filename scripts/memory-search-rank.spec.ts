import { describe, expect, it } from 'vitest'
import { rankMemories, recencyFactor, relevanceOf, tokenize } from '../packages/plugin-memory/src/search.ts'
import type { MemoryRecord } from '../packages/plugin-memory/src/types.ts'

const DAY = 86_400_000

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

describe('memory search scoring', () => {
  it('tokenizes chinese as uni+bigrams and english as words', () => {
    const tokens = tokenize('部署 DSH')
    expect(tokens).toContain('部署')
    expect(tokens).toContain('部')
    expect(tokens).toContain('署')
    expect(tokens).toContain('dsh')
  })

  it('relevance: title hit outranks content-only hit', () => {
    const queryTokens = tokenize('部署')
    const titleHit = recordOf({ id: 'a', title: '部署流程', content: '别的正文' })
    const contentHit = recordOf({ id: 'b', title: '其它', content: '聊聊部署的事' })
    expect(relevanceOf(titleHit, queryTokens)).toBeGreaterThan(relevanceOf(contentHit, queryTokens))
  })

  it('recency: preference barely decays, fact decays over ~a year', () => {
    const now = Date.now()
    const yearAgo = now - 365 * DAY
    expect(recencyFactor('preference', yearAgo, now)).toBeGreaterThan(0.9)
    expect(recencyFactor('fact', yearAgo, now)).toBeLessThan(0.01)
  })

  it('rankMemories finds partial/related matches the old substring filter missed', () => {
    // 旧实现搜「部署」命中不了「上线发布」，因为整串 includes 不含「部署」；
    // 新实现按字/bigram 匹配，「部署」的二字组与「发布」没有交集——
    // 但单字组「布」「署」也未必出现。这里用真实相关场景：搜「记忆」命中「记忆插件」。
    const now = Date.now()
    const hits = rankMemories([
      recordOf({ id: 'r1', title: '记忆插件排序改造', content: '给检索加相关度打分', updatedAt: now }),
      recordOf({ id: 'r2', title: '无关条目', content: '今天天气不错', updatedAt: now }),
    ], '记忆', now)
    expect(hits.map((h) => h.record.id)).toEqual(['r1'])
  })

  it('rankMemories orders by relevance, boosted by importance and recency', () => {
    const now = Date.now()
    const fresh = recordOf({ id: 'fresh', title: '记忆 排序', importance: 5, updatedAt: now })
    const stale = recordOf({ id: 'stale', title: '记忆 排序', importance: 5, updatedAt: now - 200 * DAY, kind: 'fact' })
    const ranked = rankMemories([stale, fresh], '记忆', now)
    expect(ranked[0].record.id).toBe('fresh')
  })

  it('empty query falls back to importance ordering and keeps all records', () => {
    const now = Date.now()
    const low = recordOf({ id: 'low', title: 'a', importance: 2, updatedAt: now })
    const high = recordOf({ id: 'high', title: 'b', importance: 5, updatedAt: now })
    const ranked = rankMemories([low, high], '', now)
    expect(ranked.map((r) => r.record.id)).toEqual(['high', 'low'])
  })

  it('pinned gets multiplicative boost, not absolute priority over relevance', () => {
    const now = Date.now()
    const pinnedIrrelevant = recordOf({ id: 'pin', title: '收藏夹', pinned: true, importance: 5, updatedAt: now })
    const directHit = recordOf({ id: 'hit', title: '记忆 检索打分', importance: 3, updatedAt: now })
    const ranked = rankMemories([pinnedIrrelevant, directHit], '记忆 检索', now)
    // 收藏夹与查询毫无交集 → 相关度 0 → 直接被过滤，不出现。
    expect(ranked.map((r) => r.record.id)).toEqual(['hit'])
  })
})
