/**
 * 记忆检索打分（纯本地，零依赖）。
 *
 * 目标：解决「明明记了却搜不出来 / 搜出来排序不对」。
 * 旧实现是子串 includes + 按重要性排序，与查询无关；这里改为：
 *  1. 中文友好分词（中文 1-2 字滑窗 + 英文/数字按词），查询与字段都切；
 *  2. 相关度打分：字段加权（标题/别名/标签 > 摘要 > 正文）× 覆盖率高 + 命中频次；
 *  3. 综合排序：相关度 × 重要性 × 时间衰减 × 置顶加成；
 *  4. 时间衰减按 kind 区分：偏好/身份几乎不衰减（长期结论），项目/事实/决策/历史正常衰减。
 *
 * 只对「有命中」的条目打分（相关度 > 0）；查询为空时退回纯重要度排序（列表语义）。
 */
import type { MemoryKind, MemoryRecord } from './types.ts'

/** 一天毫秒数。 */
const DAY_MS = 86_400_000

/** 中文 1-2 字滑窗切词 + 英文/数字按词切；返回去重的小写 token 集合。 */
export function tokenize(text: string): string[] {
  const lower = text.toLowerCase()
  const tokens = new Set<string>()
  // 英文 / 数字 / 下划线按词切。
  for (const word of lower.match(/[a-z0-9_]+/gu) ?? []) {
    if (word.length >= 2) tokens.add(word)
    else tokens.add(word)
  }
  // 中文（及含中文的连续块）做 1 字与 2 字滑窗，兼顾召回与精度。
  const cjkRuns = lower.match(/[\u4e00-\u9fff]+/gu) ?? []
  for (const run of cjkRuns) {
    for (let i = 0; i < run.length; i += 1) {
      tokens.add(run[i]) // 单字
      if (i + 1 < run.length) tokens.add(run[i] + run[i + 1]) // 二字
    }
  }
  return [...tokens].filter((token) => token.length > 0)
}

/** 字段加权权重（越结构化、越"这条讲什么"的字段权重越高）。 */
const FIELD_WEIGHT = {
  title: 3,
  aliases: 3,
  tags: 2,
  summary: 1.5,
  content: 1,
} as const

/** 相关度打分：query token 在各字段里的命中加权求和，再按覆盖率归一。 */
export function relevanceOf(record: MemoryRecord, queryTokens: readonly string[]): number {
  if (queryTokens.length === 0) return 0
  const fields: Array<[string, number]> = [
    [record.title.toLowerCase(), FIELD_WEIGHT.title],
    [record.aliases.join(' ').toLowerCase(), FIELD_WEIGHT.aliases],
    [record.tags.join(' ').toLowerCase(), FIELD_WEIGHT.tags],
    [record.summary.toLowerCase(), FIELD_WEIGHT.summary],
    [record.content.toLowerCase(), FIELD_WEIGHT.content],
  ]
  let matched = 0
  let score = 0
  for (const token of queryTokens) {
    let tokenHit = false
    for (const [hay, weight] of fields) {
      const count = hay.split(token).length - 1
      if (count > 0) {
        // 命中次数取对数，避免长文本靠重复堆分。
        score += weight * (1 + Math.log2(count))
        tokenHit = true
      }
    }
    if (tokenHit) matched += 1
  }
  // 覆盖率：命中的 query token 占比，避免长 query 里只中一个词就冲到前面。
  const coverage = matched / queryTokens.length
  return score * coverage
}

/**
 * 时间衰减因子（0-1）。
 * 偏好 / 身份是长期结论，几乎不衰减（半衰期取极长）；其余按正常半衰期衰减。
 * @param kind - 记忆类别。
 * @param updatedAt - 最后更新时间（毫秒）。
 * @param now - 当前时间（毫秒）。
 */
export function recencyFactor(kind: MemoryKind, updatedAt: number, now: number): number {
  const ageDays = Math.max(0, (now - updatedAt) / DAY_MS)
  // 半衰期（天）：偏好/身份≈3650（10 年，基本不衰减）；其余 45 天。
  const halfLifeDays = kind === 'preference' || kind === 'user' ? 3650 : 45
  return 0.5 ** (ageDays / halfLifeDays)
}

/** 重要性权重（importance 1-5 → 0.6-1.4 的乘数，避免重要性碾压相关度）。 */
function importanceWeight(importance: number): number {
  const clamped = Math.min(5, Math.max(1, importance))
  return 0.6 + (clamped - 1) * 0.2
}

export interface RankedRecord {
  readonly record: MemoryRecord
  /** 综合分（仅用于排序，跨记录可比较）。 */
  readonly rank: number
  /** 纯相关度（用于展示 / 门槛判断）。 */
  readonly relevance: number
}

/**
 * 对一批记忆按查询排序。查询非空时只保留相关度 > 0 的条目；
 * 查询为空时退回纯重要度 + 时间排序（列表语义，保留全部）。
 */
export function rankMemories(records: readonly MemoryRecord[], query: string, now = Date.now()): RankedRecord[] {
  const trimmed = query.trim()
  if (trimmed === '') {
    return records
      .map((record) => ({ record, relevance: 0, rank: 0 }))
      .sort((a, b) => compareByImportance(a.record, b.record))
  }
  const queryTokens = tokenize(trimmed)
  const ranked: RankedRecord[] = []
  for (const record of records) {
    const relevance = relevanceOf(record, queryTokens)
    if (relevance <= 0) continue
    const recency = recencyFactor(record.kind, record.updatedAt, now)
    const base = relevance * importanceWeight(record.importance) * recency
    // 置顶给一个乘法加成（不是绝对置顶，避免压过明显更相关的条目）。
    const rank = record.pinned ? base * 1.5 : base
    ranked.push({ record, relevance, rank })
  }
  ranked.sort((a, b) => b.rank - a.rank)
  return ranked
}

/** 纯重要度排序（列表 / 无查询时用，与旧 compareMemories 语义一致）。 */
function compareByImportance(a: MemoryRecord, b: MemoryRecord): number {
  if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
  if (a.importance !== b.importance) return b.importance - a.importance
  return b.updatedAt - a.updatedAt
}
