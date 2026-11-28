import { describe, expect, it } from 'vitest'
import {
  MEMORY_UPGRADE_ARCHIVE_CONTENT,
  MEMORY_UPGRADE_ARCHIVE_TITLE,
  shouldArchiveUpgradedCopy,
} from '../packages/plugin-memory/src/service.ts'
import { renderMemoryRecords } from '../packages/plugin-memory/src/agent/tools.ts'
import type { MemoryToolRecord } from '../packages/plugin-memory/src/agent/tools.ts'

const RULE_TEXT = '不在主分支上直接开发提交推送。开发流程：开工先建分支，完成推送分支，走 PR 合并回主分支。推送前说明分支名，没确认分支策略不擅自 push。'

function toolRecord(patch: Partial<MemoryToolRecord> & { id: string }): MemoryToolRecord {
  return {
    kind: 'preference',
    scope: 'global',
    projectPath: '',
    title: '不直接推 main',
    content: '内容',
    summary: '',
    aliases: [],
    importance: 4,
    tags: [],
    pinned: false,
    archived: false,
    updatedAt: new Date(0).toISOString(),
    ...patch,
  }
}

describe('检测到工具渲染丢 id（已修复）', () => {
  it('memory_search / memory_list 的文本行必须带完整 id', () => {
    const id = '0ecb5ef5-0f65-49a2-b681-ab332ffcd55e'
    const text = renderMemoryRecords([
      toolRecord({ id, title: '测试时机', content: '不要每完成一个小节点就触发测试' }),
    ], '')
    expect(text).toContain('（id: ' + id + '）')
  })

  it('空结果返回提示而不是空串', () => {
    expect(renderMemoryRecords([], '（暂无记忆）')).toBe('（暂无记忆）')
  })
})

describe('跨作用域去重：升级为全局时归档项目级旧副本', () => {
  const base = { title: 'dsh-forge-studio 分支规矩：不直接推 main', content: RULE_TEXT }

  it('global 新条目 vs 高度重合的 project 旧条目 → 归档', () => {
    expect(shouldArchiveUpgradedCopy(
      { scope: 'global', title: '不直接推 main：走 feat/fix 分支 + PR', content: RULE_TEXT },
      { scope: 'project', archived: false, ...base },
    )).toBe(true)
  })

  it('单向：project 新条目不会归档 global 条目（两级可合法共存）', () => {
    expect(shouldArchiveUpgradedCopy(
      { scope: 'project', title: '项目特化版', content: RULE_TEXT },
      { scope: 'global', archived: false, title: '全局版', content: RULE_TEXT },
    )).toBe(false)
  })

  it('同作用域 / 已归档 / 已被删除的旧条目都不再归档', () => {
    const globalOther = { scope: 'global', archived: false, title: base.title, content: RULE_TEXT }
    const archivedOther = { scope: 'project', archived: true, title: base.title, content: RULE_TEXT }
    expect(shouldArchiveUpgradedCopy({ scope: 'global', title: base.title, content: RULE_TEXT }, globalOther)).toBe(false)
    expect(shouldArchiveUpgradedCopy({ scope: 'global', title: base.title, content: RULE_TEXT }, archivedOther)).toBe(false)
  })

  it('内容重合度不足 → 不归档（避免误伤不同事实）', () => {
    expect(shouldArchiveUpgradedCopy(
      { scope: 'global', title: '记忆插件检索升级', content: '中文分词与字段加权，命中相关度可视化。' },
      { scope: 'project', archived: false, title: 'npm 发布流程', content: '先跑构建再 publish，token 走临时 npmrc。' },
    )).toBe(false)
  })

  it('阈值口径：标题 0.8 / 正文 0.85，正文高度重合即可单条件命中', () => {
    expect(MEMORY_UPGRADE_ARCHIVE_TITLE).toBe(0.8)
    expect(MEMORY_UPGRADE_ARCHIVE_CONTENT).toBe(0.85)
    // 标题完全不同、正文一致：仍应归档（就是本次 bug 的实际形态）。
    expect(shouldArchiveUpgradedCopy(
      { scope: 'global', title: '完全不同的标题', content: RULE_TEXT },
      { scope: 'project', archived: false, title: '另一个不相关标题', content: RULE_TEXT },
    )).toBe(true)
  })
})
