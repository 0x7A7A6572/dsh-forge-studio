/**
 * 记忆配置分区 —— 全局设置里的一级「记忆」分区（slot: settings.section）。
 *
 * 只放**配置类**内容：生成对话记忆 / 开场自动注入 / 注入条数与门槛 /
 * 高级（后台模型 + 自动提炼参数）。
 * 管理类界面（记忆列表、实体、沉淀、回收站、图谱）在中间列主面板
 * （views/memory-manager/MemoryManager.tsx，侧栏「记忆」图标切换）。
 *
 * 读写走 Typert remote（ctx.remote.memory.*）；开关写的是设置命名空间的用户层，
 * 改完即时生效。
 */
import { IMPORTANCE_STEPS, CAPTURE_EVERY_STEPS, CAPTURE_TURNS_STEPS, CAPTURE_CHARS_STEPS, importanceLevelAt, modelKey, parseModelKey, modelSelectGroups } from '../../core/memory-model.ts'
import { Input } from '@deepseek-ai/dsh-client-ui-primitives'
import { SwitchRow } from '../../components/SwitchRow.tsx'
import { ChevronDown } from 'lucide-react'
import type { SettingsSectionProps } from '../../core/memory-section-types.ts'
import { MEMORY_CONFIG_BASE } from '../../../types.ts'
import { ScaleSlider } from '../../components/ScaleSlider.tsx'
import { FeedbackToast } from '../../components/FeedbackToast.tsx'
import { useSettingsSection } from '../../hooks/useSettingsSection.ts'
import styles from '../../styles/settings-section.module.css'

/** 记忆配置分区。 */
export function SettingsSection(props: SettingsSectionProps): JSX.Element {
  const {
    config,
    conflicts,
    busy,
    feedback,
    dismissFeedback,
    modelGroups,
    patchConfig,
  } = useSettingsSection(props.memory)

  // 冲突 = 硬锁：本插件整体让位，界面把所有操作入口关掉，只留红色警告。
  const locked = conflicts.length > 0

  // 「生成对话记忆」关闭时宿主侧的自动提炼直接早退（src/agent/capture.ts），
  // 高级 · 自动提炼 里的参数一律不生效 —— 界面同步置灰，免得调了没反应。
  const captureOff = !locked && config !== null && !(config.autoCapture ?? false)

  // 后台模型（提炼 + 写入判定共用）：当前值 → 下拉 value；候选来自 dsh 的模型目录。
  // 判定不受「生成对话记忆」开关影响，所以这一行不跟着 captureOff 走。
  const currentModel = config !== null && config.llmProvider !== '' && config.llmModel !== ''
    ? { provider: config.llmProvider, model: config.llmModel }
    : undefined
  const modelValue = modelKey(currentModel)
  const modelOptions = modelSelectGroups(modelGroups, currentModel)

  return (
    <div data-dsh-memory-ui="">
      <FeedbackToast feedback={feedback} onDone={dismissFeedback} />
      <p className={styles.intro}>
        记住你的偏好和习惯，对话越多，它就越懂你。记忆内容本地保存，仅你本人可见。
      </p>

      {locked && (
        <div className={styles.warn} role="alert">
          <strong>检测到另一个记忆插件 —— 本插件已锁定，无法开启</strong>
          <p>
            已有插件占用了 {conflicts.map((conflict) => conflict.name).join('、')}。
            本插件已整体让位：不注册任何 memory 工具、不注入记忆、不自动生成对话记忆，
            下面所有开关也都不可操作。
          </p>
          <p>
            请在「设置 → 插件」里停用另一个记忆插件，然后重启 dsh，本插件会自动解锁。
          </p>
          <p className={styles.warnSrc}>对方工具描述：{conflicts[0].description}</p>
        </div>
      )}

      <div className={styles.card}>
        <SwitchRow
          title="生成对话记忆"
          desc="允许从对话中提取并记住相关上下文，以便在未来对话中提供更连贯、个性化的回应。"
          checked={locked ? false : (config?.autoCapture ?? false)}
          disabled={busy || config === null || locked}
          onChange={(next) => { patchConfig({ autoCapture: next })}}
        />
        <SwitchRow
          title="开场自动注入"
          desc="新会话开局把「全局 + 当前工作区」的高重要性记忆注入上下文，不必等你再提醒。"
          checked={locked ? false : (config?.autoInject ?? false)}
          disabled={busy || config === null || locked}
          onChange={(next) => { patchConfig({ autoInject: next })}}
        />
        <div className={styles.fieldRow}>
          <span>单次注入条数</span>
          <Input
            type="number" min={1} max={20}
            disabled={locked}
            value={String(config?.maxInjected ?? 6)}
            onChange={(event) => {
              const value = Number(event.currentTarget.value)
              if (!Number.isFinite(value)) return
              patchConfig({ maxInjected: Math.min(20, Math.max(1, Math.round(value))) })
            }}
          />
          <span>（达到门槛或被置顶的记忆才会注入）</span>
        </div>
        <div className={styles.segRow}>
          <span className={styles.segLabel}>注入门槛</span>
          <ScaleSlider
            label="注入门槛"
            value={config?.importanceThreshold ?? MEMORY_CONFIG_BASE.importanceThreshold}
            steps={IMPORTANCE_STEPS}
            disabled={busy || config === null || locked}
            describe={(value) => {
              const level = importanceLevelAt(value)
              return <><b>{level.label}</b>{' · '}{level.desc}</>
            }}
            valueText={(value) => {
              const level = importanceLevelAt(value)
              return level.label + '（' + value + '/5）'
            }}
            onChange={(importanceThreshold) => {
              patchConfig({ importanceThreshold })
            }}
          />
        </div>
        <details className={styles.advanced}>
          <summary>
            <span>高级 · 后台模型与自动提炼</span>
            <ChevronDown className={styles.advancedChevron} size={14} aria-hidden="true" />
          </summary>
          <div className={styles.advancedBody}>
            {/* 后台模型：对话提炼与写入判定共用；留空 = 跟随会话默认，行为与从前一致。
                这一行不随 captureOff 置灰 —— 判定是写入时的默认行为，与提炼开关无关。 */}
            <div className={styles.segRow}>
              <span className={styles.segLabel}>后台模型</span>
              <select
                value={modelValue}
                disabled={busy || config === null || locked}
                aria-label="后台模型"
                title="提炼与写入判定用哪个模型（跟随会话默认 = 不指定，跑当前会话 / 宿主自己的选择）"
                onChange={(event) => {
                  const next = parseModelKey(event.currentTarget.value)
                  patchConfig(next === undefined
                    ? { llmProvider: '', llmModel: '' }
                    : { llmProvider: next.provider, llmModel: next.model })
                }}
              >
                <option value="">跟随会话默认</option>
                {modelOptions.map((group) => (
                  <optgroup key={group.id} label={group.label}>
                    {group.options.map((option) => (
                      <option key={option.key} value={option.key}>{option.label}</option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
            {modelGroups.length === 0 && (
              <p className={styles.advancedHint}>读不到 dsh 的模型目录（或没有可路由的模型），只能跟随会话默认。</p>
            )}
            {captureOff && (
              <p className={styles.advancedHint}>「生成对话记忆」已关闭，以下参数暂不生效。</p>
            )}
            <div className={captureOff ? `${styles.advancedBody} ${styles.advancedOff}` : styles.advancedBody}>
              <ScaleSlider
                label="提炼间隔"
                value={config?.captureEveryTurns ?? MEMORY_CONFIG_BASE.captureEveryTurns}
                steps={CAPTURE_EVERY_STEPS}
                disabled={busy || config === null || locked || captureOff}
                describe={(value) => (value === 1 ? '每个回合都提炼一次' : '每 ' + value + ' 个回合提炼一次')}
                valueText={(value) => value + ' 个回合一次'}
                onChange={(captureEveryTurns) => { patchConfig({ captureEveryTurns }) }}
              />
              <ScaleSlider
                label="转录轮数"
                value={config?.captureMaxTurns ?? MEMORY_CONFIG_BASE.captureMaxTurns}
                steps={CAPTURE_TURNS_STEPS}
                disabled={busy || config === null || locked || captureOff}
                describe={(value) => '只把最近 ' + value + ' 轮对话送去提炼'}
                valueText={(value) => value + ' 轮'}
                onChange={(captureMaxTurns) => { patchConfig({ captureMaxTurns }) }}
              />
              <ScaleSlider
                label="转录字符上限"
                value={config?.captureMaxChars ?? MEMORY_CONFIG_BASE.captureMaxChars}
                steps={CAPTURE_CHARS_STEPS}
                disabled={busy || config === null || locked || captureOff}
                describe={(value) => value + ' 字，超出保留尾部'}
                valueText={(value) => value + ' 字'}
                onChange={(captureMaxChars) => { patchConfig({ captureMaxChars }) }}
              />
              <SwitchRow
                title="助手回复也作为提炼素材"
                desc="默认关闭：结论类记忆由 agent 主动写入，避免每轮顺手把排查过程也记下来。"
                checked={config?.captureIncludeAssistant ?? false}
                disabled={busy || config === null || locked || captureOff}
                onChange={(next) => { patchConfig({ captureIncludeAssistant: next }) }}
              />
            </div>
          </div>
        </details>
      </div>

      <p className={styles.rowDesc}>
        记忆的管理界面（查看 / 编辑 / 实体 / 沉淀 / 图谱 / 回收站）在侧栏的「记忆」面板里。
      </p>
    </div>
  )
}
