/**
 * @zzerx/dsh-plugin-memory/client —— client 入口（browser bundle）。
 *
 * 唯一 UI 面 = 侧栏「插件」→ 记忆详情页里的配置分区（plugins.bundle.config）：
 * 1. 先挂载 Typert 远程命名空间 memory（host MemoryService 直连，见 core/remote.ts）
 * 2. 再在插件详情页注册配置分区（视图见 views/settings-section/SettingsSection.tsx，样式见 styles/settings-section.ts）
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// 类型增广：把插件管理器声明的 plugins.bundle.config 带进本程序的 SlotMap。
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import { mountMemoryRemote, memoryOf } from './core/remote.ts'
import { SettingsSection } from './views/settings-section/SettingsSection.tsx'
import { installMemoryNavIcon } from './components/NavIcon.tsx'

export const name = '@zzerx/dsh-plugin-memory/client'
export const inject = ['slots', 'remote']

export function apply(ctx: Context): void {
  // 第一层：先挂载 memory 远程命名空间（self-mount，不走会话）。
  ctx.inject(['slots', 'remote'], async (ctx) => {
    await mountMemoryRemote(ctx)
    // 侧边栏图标：外壳没有图标入口，只能打补丁（见 components/NavIcon.tsx）。失败即降级。
    ctx.effect(() => installMemoryNavIcon())
    // 第二层：命名空间就绪后再读 remote.memory。
    ctx.inject(['remote.memory', 'remote', 'slots'], (ctx) => {
      const memory = memoryOf(ctx)
      // 插件详情页（侧栏「插件」→ 记忆）的配置分区：keyed 槽，key = bundle 包名。
      // 渲染在详情页描述之下、rows 之上；宿主自建 schema 页仍由 host 侧
      // settings.configure({ auto: false }) 关掉（见 src/settings.ts）。
      ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
        name: 'plugins.bundle.config',
        key: '@zzerx/dsh-plugin-memory',
        inject: () => ({ memory }),
      }, SettingsSection))
    })
  })
}
