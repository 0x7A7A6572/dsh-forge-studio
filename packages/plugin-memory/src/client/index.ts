/**
 * @zzerx/dsh-plugin-memory/client —— client 入口（browser bundle）。
 *
 * 两个 UI 面：
 * 1. **配置**：全局设置里的一级「记忆」分区（settings.section，见
 *    views/settings-section/SettingsSection.tsx）—— 开关、注入参数、后台模型。
 * 2. **管理**：会话顶栏视图页签（conversation.view，id = MEMORY_VIEW_ID，
 *    见 views/memory-manager/MemoryManager.tsx）—— 列表、实体、沉淀、回收站、图谱。
 *
 * 启动顺序：先挂载 Typert 远程命名空间 memory（host MemoryService 直连，见 core/remote.ts），
 * 再注册两个槽位。宿主自建 schema 设置页仍由 host 侧 settings.configure({ auto: false })
 * 关掉（见 src/settings.ts）。
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// 类型增广：settings.section 由设置外壳声明（配置分区）。
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
// 类型增广：conversation.view 由会话壳声明（顶栏视图页签）。
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { mountMemoryRemote, memoryOf } from './core/remote.ts'
import { SettingsSection } from './views/settings-section/SettingsSection.tsx'
import { MemoryManager } from './views/memory-manager/MemoryManager.tsx'
import { installMemoryNavIcon } from './components/NavIcon.tsx'

export const name = '@zzerx/dsh-plugin-memory/client'
export const inject = ['slots', 'remote']

/** 顶栏视图页签 id（conversation.view 条目 id）。 */
export const MEMORY_VIEW_ID = 'memory-manager'
/** 页签排序：排在宿主「对话 / 统计」之后。 */
export const MEMORY_VIEW_ORDER = 40
export const MEMORY_VIEW_LABEL = '记忆'

export function apply(ctx: Context): void {
  // 第一层：先挂载 memory 远程命名空间（self-mount，不走会话）。
  ctx.inject(['slots', 'remote'], async (ctx) => {
    await mountMemoryRemote(ctx)
    // 设置侧栏图标：外壳没有图标入口，只能打补丁（见 components/NavIcon.tsx）。失败即降级。
    ctx.effect(() => installMemoryNavIcon())
    // 第二层：命名空间就绪后再读 remote.memory。
    ctx.inject(['remote.memory', 'remote', 'slots'], (ctx) => {
      const memory = memoryOf(ctx)

      // 配置分区：全局设置 → 记忆（开关 / 注入参数 / 后台模型）。
      ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: 'memory',
        order: 20,
        label: MEMORY_VIEW_LABEL,
        inject: () => ({ memory }),
      }, SettingsSection))

      // 管理页签：会话顶栏「对话 / 统计 / 记忆」的第三个 tab。
      ctx.slots.inject('conversation.view', () => ctx.slots.register({
        name: 'conversation.view',
        id: MEMORY_VIEW_ID,
        order: MEMORY_VIEW_ORDER,
        label: MEMORY_VIEW_LABEL,
        inject: () => ({ memory }),
      }, MemoryManager))
    })
  })
}
