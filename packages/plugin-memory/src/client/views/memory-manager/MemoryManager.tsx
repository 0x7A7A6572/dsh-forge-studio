/**
 * 记忆管理面板 —— 会话顶栏「记忆」页签（slot: conversation.view）。
 *
 * 从插件详情页拆出来的管理面：记忆列表（全局 / 项目 / 实体）、增删改、
 * 沉淀与后台调用审计、回收站、图谱。**配置类开关不在这里**——那些在
 * 全局设置 → 记忆（views/settings-section/SettingsSection.tsx）。
 *
 * 读写全部走 Typert remote（ctx.remote.memory.*）；样式复用 settings-section.module.css
 * （data-dsh-memory-ui="" 同一作用域），容器用 panelRoot 撑满面板高度内部滚动。
 */
import { useCallback, useMemo, useRef, useState } from 'react'
import { errText, SCOPE_LABELS, SCOPE_OPTIONS, timeText, durationText, ORIGIN_LABELS, AUDIT_KIND_LABELS, sourceLabel, entityKindClass, linkedMemoryIds, NODE_KIND_OPTIONS, RELATION_OPTIONS, IMPORT_MODE_OPTIONS, BUNDLE_MODE_OPTIONS, importanceStep } from '../../core/memory-model.ts'
import type { MemoryKind, MemoryRecord, MemoryEdgeRelation, MemoryScope } from '../../../types.ts'
import { MEMORY_KINDS } from '../../../types.ts'
import { Button, IconBranchOutlineRegular, IconArchiveOutlineRegular, IconChecklistOutlineRegular, IconCopyOutlineRegular, IconDownloadOutlineRegular, IconEditOutlineRegular, IconEllipsisOutlineRegular, IconFolderOpenOutlineRegular, IconListPenOutlineRegular, IconPlusOutlineRegular, IconRefreshOutlineRegular, IconSearchOutlineRegular, IconShareOutlineRegular, IconTrashOutlineRegular, Input, MarkdownText, Menu, Modal, Pill } from '@deepseek-ai/dsh-client-ui-primitives'
import type { MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives'
import type { MemoryRemote } from '../../core/remote.ts'
import { IMPORT_PROMPT_TEXT, MEMORY_DELETED_RETENTION_DAYS, MEMORY_ENTITY_KIND_LABELS, MEMORY_KIND_LABELS, importanceLabel } from '../../../types.ts'
import { FeedbackToast } from '../../components/FeedbackToast.tsx'
import { Segmented } from '../../components/Segmented.tsx'
import { MemoryDraftForm } from '../settings-section/components/MemoryDraftForm.tsx'
import { EntityDraftForm } from '../settings-section/components/EntityDraftForm.tsx'
import { EdgeList } from '../settings-section/components/EdgeList.tsx'
import { MemoryGraph } from '../../components/MemoryGraph.tsx'
import { useSettingsSection } from '../../hooks/useSettingsSection.ts'
import styles from '../../styles/settings-section.module.css'

/** 检索台一条命中（host searchRanked 的返回切片）。 */
interface RankedHit {
  readonly record: MemoryRecord
  readonly relevance: number
  readonly rank: number
}

/** 检索输入防抖（毫秒）。 */
const SEARCH_DEBOUNCE_MS = 250

/**
 * MarkdownText 本地化文案（引用稳定常量）：正文是 markdown，列表与详情都按富文本渲染。
 * 常量置顶是硬要求 —— 每次渲染新建一个 labels 对象会让渲染缓存整段失效。
 */
const MD_LABELS = {
  code: { copyLabel: '复制', copiedLabel: '已复制' },
  footnotes: '脚注',
}

/** 记忆管理面板的注入面。 */
export interface MemoryManagerProps {
  readonly memory: MemoryRemote
}

/** 记忆管理面板。 */
export function MemoryManager(props: MemoryManagerProps): JSX.Element {
  const {
    stats,
    projects,
    records,
    tab,
    projectPath,
    setProjectPath,
    includeArchived,
    setIncludeArchived,
    draft,
    setDraft,
    importOpen,
    setImportOpen,
    importText,
    setImportText,
    importMode,
    setImportMode,
    resetOpen,
    setResetOpen,
    detail,
    setDetail,
    ledgerOpen,
    setLedgerOpen,
    graphOpen,
    graphScope,
    graphProjectPath,
    graphRecords,
    graphFocus,
    locateGraphNode,
    closeGraph,
    switchGraphScope,
    changeGraphProject,
    raws,
    audits,
    rawText,
    setRawText,
    conflicts,
    entities,
    edges,
    entityDraft,
    setEntityDraft,
    openEntityId,
    entityEdges,
    neighborhood,
    linkDraft,
    setLinkDraft,
    busy,
    moreOpen,
    setMoreOpen,
    feedback,
    dismissFeedback,
    run,
    refreshRecords,
    setNotice,
    startEdit,
    startCreate,
    switchTab,
    saveDraft,
    toggleFlag,
    removeRecord,
    startCreateEntity,
    startEditEntity,
    saveEntityDraft,
    removeEntity,
    toggleEntityMemories,
    openDetail,
    closeDetail,
    jumpToMemory,
    removeEdge,
    submitLink,
    runImport,
    loadLedger,
    openLedger,
    showRawText,
    reingestRaw,
    removeRaw,
    copyRecord,
    runReset,
    copyImportPrompt,
    activeProjectLabel,
    linkCounts,
    mentionCounts,
    onMoreSelect,
    counts,
    bundleImportOpen, setBundleImportOpen,
    bundleName, bundleText, bundlePeek, bundleMode, setBundleMode, bundleInputRef,
    pickBundleFile, runBundleImport,
    trashOpen, setTrashOpen, trashRecords, openTrash, restoreFromTrash, purgeFromTrash,
  } = useSettingsSection(props.memory)

  const locked = conflicts.length > 0

  // ── 检索台（Memprobe 式）：输入即搜，命中带相关度可视化 ──────────
  const [searchInput, setSearchInput] = useState('')
  const [ranked, setRanked] = useState<readonly RankedHit[] | null>(null)
  const [searching, setSearching] = useState(false)
  /** kind 过滤 chips：空集合 = 不过滤（全部）。 */
  const [kindFilter, setKindFilter] = useState<ReadonlySet<MemoryKind>>(new Set())
  /** 批量选中的记忆 id。 */
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const searchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const searchSeq = useRef(0)

  /** 检索模式：搜索框非空即进入（列表切到带相关度分的命中）。 */
  const searchMode = ranked !== null

  /** 检索范围跟当前页签：全局页签搜全局，项目页签搜当前项目。 */
  const searchScope: MemoryScope | undefined = tab === 'project' ? 'project' : undefined
  const searchProjectPath = tab === 'project' ? projectPath : undefined

  const runSearch = useCallback((query: string, scope: MemoryScope | undefined, projectPath: string | undefined, seq: number): void => {
    setSearching(true)
    void props.memory.searchRanked({
      query,
      ...(scope !== undefined ? { scope } : {}),
      ...(projectPath !== undefined && projectPath !== '' ? { projectPath } : {}),
      limit: 60,
    }).then((result) => {
      if (searchSeq.current !== seq) return
      setRanked(result.ok ? result.value : [])
    }).catch(() => {
      if (searchSeq.current === seq) setRanked([])
    }).finally(() => {
      if (searchSeq.current === seq) setSearching(false)
    })
  }, [props.memory])

  const onSearchInput = useCallback((value: string): void => {
    setSearchInput(value)
    if (searchTimer.current !== undefined) clearTimeout(searchTimer.current)
    if (value.trim() === '') {
      searchSeq.current += 1
      setRanked(null)
      setSearching(false)
      return
    }
    const seq = ++searchSeq.current
    searchTimer.current = setTimeout(() => { runSearch(value, searchScope, searchProjectPath, seq) }, SEARCH_DEBOUNCE_MS)
  }, [runSearch, searchScope, searchProjectPath])

  const exitSearch = useCallback((): void => {
    if (searchTimer.current !== undefined) clearTimeout(searchTimer.current)
    searchSeq.current += 1
    setSearchInput('')
    setRanked(null)
    setSearching(false)
  }, [])

  /** kind chips：点已选中的 = 取消（回到全部）。 */
  const toggleKind = useCallback((kind: MemoryKind): void => {
    setKindFilter((prev) => {
      const next = new Set(prev)
      if (next.has(kind)) next.delete(kind)
      else next.add(kind)
      return next
    })
  }, [])

  /** 过滤后的展示列表（检索命中或普通列表，再过 kind chips）。 */
  const visibleRecords = useMemo<readonly MemoryRecord[]>(() => {
    const base = searchMode ? ranked?.map((hit) => hit.record) ?? [] : records
    if (kindFilter.size === 0) return base
    return base.filter((record) => kindFilter.has(record.kind))
  }, [searchMode, ranked, records, kindFilter])

  /** 相关度条的最大值（检索模式按最高分归一化）。 */
  const maxRelevance = useMemo(() => {
    if (!searchMode) return 0
    let max = 0
    for (const hit of ranked ?? []) max = Math.max(max, hit.relevance)
    return max
  }, [searchMode, ranked])

  /** 按 id 找检索命中（相关度条数据源）。 */
  const relevanceById = useMemo(() => {
    if (!searchMode) return undefined
    return new Map((ranked ?? []).map((hit) => [hit.record.id as string, hit.relevance]))
  }, [searchMode, ranked])

  const toggleSelected = useCallback((id: string): void => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const clearSelected = useCallback((): void => { setSelected(new Set()) }, [])

  /** 批量归档 / 删除（删除进回收站，可恢复）。 */
  const bulkArchive = useCallback((): void => {
    const ids = [...selected]
    if (ids.length === 0) return
    void run(async () => {
      for (const id of ids) {
        const result = await props.memory.setArchived(id as never, true)
        if (!result.ok) throw new Error(errText(result.error))
      }
      clearSelected()
      await refreshRecords()
      setNotice(`已归档 ${ids.length} 条（可随时恢复）。`)
    })
  }, [selected, props.memory, run, clearSelected, refreshRecords])

  const bulkDelete = useCallback((): void => {
    const ids = [...selected]
    if (ids.length === 0) return
    void run(async () => {
      for (const id of ids) {
        const result = await props.memory.removeMemory(id as never)
        if (!result.ok) throw new Error(errText(result.error))
      }
      clearSelected()
      await refreshRecords()
      setNotice(`已删除 ${ids.length} 条（进回收站，30 天内可恢复）。`)
    })
  }, [selected, props.memory, run, clearSelected, refreshRecords])

  /** 重要性色块：圆角正方形、不写字，颜色就是档位（列表底部与详情共用）。 */
  function renderImportanceDot(importance: number): JSX.Element {
    const text = '重要性：' + importanceLabel(importance) + '（' + importance + '/5）'
    return (
      <span
        className={`${styles.importanceDot} ${styles['importanceLv' + importanceStep(importance)]}`}
        role="img"
        aria-label={text}
        title={text}
      />
    )
  }

  /** 单条记忆（正常态）。relevance 有值 = 检索模式：卡片顶部显示相关度条。 */
  function renderRecord(record: MemoryRecord, relevance?: number): JSX.Element {
    const pct = relevance !== undefined && maxRelevance > 0
      ? Math.max(6, Math.round((relevance / maxRelevance) * 100))
      : undefined
    return (
      <div className={styles.item} key={record.id}>
        {pct !== undefined && (
          <div
            className={styles.relevanceWrap}
            role="meter"
            aria-valuenow={Math.round(relevance ?? 0)}
            aria-label="相关度"
            title={'相关度 ' + (relevance ?? 0).toFixed(2)}
          >
            <div className={styles.relevanceBar} style={{ width: pct + '%' }} />
          </div>
        )}
        <div className={styles.itemHead}>
          <input
            type="checkbox"
            className={styles.itemCheck}
            checked={selected.has(record.id as string)}
            onChange={() => { toggleSelected(record.id as string) }}
            aria-label="选中这条记忆"
          />
          <span className={`${styles.kindBadge} ${kindClassOf(record.kind)}`}>
            {MEMORY_KIND_LABELS[record.kind]}
          </span>
          <span className={styles.itemTitle} title={record.title}>{record.title}</span>
          <div className={styles.itemActions}>
            <Button
              variant="ghost" size="sm" title="查看元数据、关联与全文"
              onClick={() => { void openDetail(record) }}
            >
              详情
            </Button>
            <Button
              variant="ghost" size="sm" title={record.pinned ? '取消置顶' : '置顶'}
              onClick={() => { void toggleFlag(record, { pinned: !record.pinned }) }}
            >
              {record.pinned ? '已置顶' : '置顶'}
            </Button>
            <Button
              variant="ghost" size="sm" icon={<IconArchiveOutlineRegular size={14} />}
              title={record.archived ? '恢复' : '归档'}
              onClick={() => { void toggleFlag(record, { archived: !record.archived }) }}
            />
            <Button
              variant="ghost" size="sm" icon={<IconEditOutlineRegular size={14} />} title="编辑"
              onClick={() => { startEdit(record) }}
            />
            <Button
              variant="ghost" size="sm" icon={<IconTrashOutlineRegular size={14} />} title="删除（进回收站，30 天内可恢复）"
              onClick={() => { void removeRecord(record) }}
            />
          </div>
        </div>
        {record.summary !== '' && <p className={styles.itemSummary}>{record.summary}</p>}
        {record.aliases.length > 0 && (
          <div className={styles.itemAliasRow}>
            <span className={styles.itemAliasKey} />
            <span className={styles.itemAlias}>{record.aliases.join(' / ')}</span>
          </div>
        )}
        <div className={styles.itemBody}>
          <MarkdownText text={record.content} labels={MD_LABELS} variant="compact" />
        </div>
        {record.archived && <span className={styles.notice}>已归档（不参与注入，可随时恢复）</span>}
        <div className={styles.itemFooter}>
          {renderImportanceDot(record.importance)}
          <span>{'关联 ' + (linkCounts.get(record.id) ?? 0)}</span>
        </div>
      </div>
    )
  }

  /** 实体页签：目录 + 每个实体关联的记忆（点开才取那一次的边）。 */
  function renderEntities(): JSX.Element {
    const linkedIds = openEntityId === null ? [] : linkedMemoryIds(entityEdges, openEntityId)
    const linkedRecords = linkedIds
      .map((id) => records.find((record) => record.id === id))
      .filter((record): record is MemoryRecord => record !== undefined)
    return (
      <>
        <div className={styles.head}>
          <span className={styles.headTitle}>实体目录</span>
          <div className={styles.toolbar}>
            <Button
              variant="ghost" size="sm" icon={<IconPlusOutlineRegular size={14} />}
              disabled={locked} onClick={startCreateEntity}
            >
              新建实体
            </Button>
          </div>
        </div>
        <p className={styles.rowDesc}>
          实体是 wiki 图层里的「名词」（项目 / 工具 / 人…）：记忆通过「关于 / 提及」挂到它上面，
          共享同一个实体的记忆会自动连成「相关」。写记忆时声明实体，或在这里手工维护。
        </p>
        <div className={styles.list}>
          {entities.map((entity) => (
            <div className={styles.item} key={entity.id}>
              <div className={styles.itemHead}>
                <span className={`${styles.entityBadge} ${styles[entityKindClass(entity.kind)]}`}>
                  {MEMORY_ENTITY_KIND_LABELS[entity.kind]}
                </span>
                <button
                  type="button"
                  className={`${styles.itemTitle} ${styles.entityName}`}
                  title="查看关联的记忆"
                  onClick={() => { void toggleEntityMemories(entity.id) }}
                >
                  {entity.name}
                </button>
                <span className={styles.rawMeta}>{'被提及 ' + (mentionCounts.get(entity.id) ?? 0) + ' 条'}</span>
                <div className={styles.itemActions}>
                  <Button
                    variant="ghost" size="sm" icon={<IconEditOutlineRegular size={14} />} title="编辑"
                    onClick={() => { startEditEntity(entity) }}
                  />
                  <Button
                    variant="ghost" size="sm" icon={<IconTrashOutlineRegular size={14} />} title="删除"
                    onClick={() => { void removeEntity(entity) }}
                  />
                </div>
              </div>
              {entity.aliases.length > 0 && (
                <span className={styles.itemAlias}>{'Alias' + entity.aliases.join(' / ')}</span>
              )}
              {entity.summary !== '' && <p className={styles.itemSummary}>{entity.summary}</p>}
              {openEntityId === entity.id && (
                <div className={styles.entityLinks}>
                  {linkedRecords.length === 0 ? (
                    <span className={styles.rowDesc}>还没有记忆关联到这个实体。</span>
                  ) : linkedRecords.map((record) => (
                    <button
                      key={record.id}
                      type="button"
                      className={styles.entityLink}
                      title="查看这条记忆"
                      onClick={() => { void openDetail(record) }}
                    >
                      {record.title}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
          {entities.length === 0 && (
            <div className={styles.empty}>
              还没有实体。写记忆时声明「这条讲的是谁」，或点上面的「新建实体」手工加一个。
            </div>
          )}
        </div>
      </>
    )
  }

  const moreEntries: MenuEntry[] = [
    {
      id: 'export-file',
      label: '导出为文件（全库备份）',
      icon: <IconDownloadOutlineRegular size={14} />,
      disabled: locked,
    },
    {
      id: 'import-file',
      label: '从文件导入…',
      icon: <IconFolderOpenOutlineRegular size={14} />,
      disabled: locked,
    },
    {
      id: 'tidy',
      label: '整理（合并重复）',
      icon: <IconChecklistOutlineRegular size={14} />,
      disabled: busy || locked || tab === 'entity',
    },
    {
      id: 'rebuild',
      label: '重建关联',
      icon: <IconRefreshOutlineRegular size={14} />,
      disabled: busy || locked,
    },
    {
      id: 'copy',
      label: '复制导出',
      icon: <IconCopyOutlineRegular size={14} />,
      disabled: busy || locked || tab === 'entity',
    },
    {
      id: 'import',
      label: '导入（粘贴文本）',
      icon: <IconListPenOutlineRegular size={14} />,
      disabled: locked || tab === 'entity',
    },
    { type: 'separator', id: 'mem-more-separator' },
    {
      id: 'reset',
      label: '重置当前页签',
      icon: <IconTrashOutlineRegular size={14} />,
      danger: true,
      disabled: locked || tab === 'entity',
    },
  ]

  /** 记忆类别徽章的配色类（六类六色，与实体徽章同思路）。 */
  function kindClassOf(kind: MemoryRecord['kind']): string {
    return styles['kind' + kind.charAt(0).toUpperCase() + kind.slice(1)]
  }

  return (
    <div className={styles.panelRoot} data-dsh-memory-ui="">
      <FeedbackToast feedback={feedback} onDone={dismissFeedback} />

      {/* ── 英雄区：标题 + 统计卡 ─────────────────────────────── */}
      <header className={styles.hero}>
        <div className={styles.heroText}>
          <h1 className={styles.heroTitle}>记忆</h1>
          <p className={styles.heroSub}>
            记住你的偏好和习惯，对话越多，它就越懂你。内容本地保存，仅你本人可见。
            配置在「设置 → 记忆」。
          </p>
        </div>
        {/* {stats !== null && (
          <div className={styles.heroStats}>
            <div className={styles.statCard} title={`${stats.global} 全局 · ${stats.project} 项目`}>
              <span className={styles.statValue}>{stats.total}</span>
              <span className={styles.statLabel}>记忆</span>
            </div>
            <div className={styles.statCard}>
              <span className={styles.statValue}>{stats.entities}</span>
              <span className={styles.statLabel}>实体</span>
            </div>
            <div className={styles.statCard}>
              <span className={styles.statValue}>{stats.edges}</span>
              <span className={styles.statLabel}>关联</span>
            </div>
          </div>
        )} */}
      </header>

      {locked && (
        <div className={styles.warn} role="alert">
          <strong>检测到另一个记忆插件 —— 本插件已锁定，无法开启</strong>
          <p>
            已有插件占用了 {conflicts.map((conflict) => conflict.name).join('、')}。
            本插件已整体让位：不注册任何 memory 工具、不注入记忆、不自动生成对话记忆。
          </p>
          <p>
            请在「设置 → 插件」里停用另一个记忆插件，然后重启 dsh，本插件会自动解锁。
          </p>
          <p className={styles.warnSrc}>对方工具描述：{conflicts[0].description}</p>
        </div>
      )}

      {/* ── 左树右表 ────────────────────────────────────────────
          左：导航树（全局 / 项目记忆按工作区分组 / 实体 / 回收站）
          右：当前节点的检索台 + 过滤 chips + 批量条 + 列表 */}
      <div className={styles.body}>
        <nav className={styles.tree} aria-label="记忆导航">
          <button
            type="button"
            className={tab === 'global' ? `${styles.treeItem} ${styles.treeItemActive}` : styles.treeItem}
            onClick={() => { switchTab('global'); exitSearch() }}
          >
            <span className={styles.treeLabel}>全局记忆</span>
            <span className={styles.treeCount}>{counts.global}</span>
          </button>

          <button
            type="button"
            className={tab === 'project' && projectPath === '' ? `${styles.treeItem} ${styles.treeItemActive}` : styles.treeItem}
            onClick={() => { switchTab('project'); setProjectPath(''); setDraft(null); exitSearch() }}
          >
            <span className={styles.treeLabel}>项目记忆</span>
            <span className={styles.treeCount}>{counts.project}</span>
          </button>
          {projects.map((item) => (
            <button
              key={item.path}
              type="button"
              title={item.path}
              className={
                tab === 'project' && projectPath === item.path
                  ? `${styles.treeItem} ${styles.treeItemIndent} ${styles.treeItemActive}`
                  : `${styles.treeItem} ${styles.treeItemIndent}`
              }
              onClick={() => { switchTab('project'); setProjectPath(item.path); setDraft(null); exitSearch() }}
            >
              <span className={styles.treeLabel}>{item.label}</span>
              <span className={styles.treeCount}>{item.count}</span>
            </button>
          ))}

          <button
            type="button"
            className={tab === 'entity' ? `${styles.treeItem} ${styles.treeItemActive}` : styles.treeItem}
            onClick={() => { switchTab('entity'); exitSearch() }}
          >
            <span className={styles.treeLabel}>实体</span>
            <span className={styles.treeCount}>{counts.entity}</span>
          </button>

          <button
            type="button"
            className={styles.treeItem}
            onClick={() => { void openTrash() }}
          >
            <span className={styles.treeLabel}>回收站</span>
            {trashRecords.length > 0 && (
              <span className={styles.iconBtnBadge} style={{ position: 'static' }}>
                {trashRecords.length > 9 ? '9+' : trashRecords.length}
              </span>
            )}
          </button>
        </nav>

        <div className={styles.content}>
          {/* 工具条：图标按钮组，右对齐 */}
          <div className={styles.toolbar}>
            <Button
              variant="ghost" size="sm" icon={<IconPlusOutlineRegular size={15} />}
              disabled={locked || tab === 'entity'} onClick={startCreate}
              title="新增记忆" aria-label="新增记忆"
            />
            <Button
              variant="ghost" size="sm" icon={<IconListPenOutlineRegular size={15} />}
              disabled={locked} onClick={openLedger}
              title="沉淀与后台调用" aria-label="沉淀与后台调用"
            />
            <Button
              variant="ghost" size="sm" icon={<IconShareOutlineRegular size={15} />}
              disabled={locked} onClick={() => { onMoreSelect('graph') }}
              title="记忆图谱" aria-label="记忆图谱"
            />
            <span className={styles.iconBtnWrap}>
              <Button
                variant="ghost" size="sm" icon={<IconArchiveOutlineRegular size={15} />}
                disabled={locked} onClick={() => { void openTrash() }}
                title="回收站（30 天内可恢复）" aria-label="回收站"
              />
              {trashRecords.length > 0 && (
                <span className={styles.iconBtnBadge}>{trashRecords.length > 9 ? '9+' : trashRecords.length}</span>
              )}
            </span>
            <Menu
              anchor={(
                <Button
                  variant="ghost"
                  size="sm"
                  icon={<IconEllipsisOutlineRegular size={15} />}
                  disabled={locked}
                  aria-haspopup="menu"
                  aria-expanded={moreOpen}
                  title="更多操作"
                  onClick={() => { setMoreOpen((open) => !open) }}
                />
              )}
              open={moreOpen}
              items={moreEntries}
              onSelect={onMoreSelect}
              onClose={() => { setMoreOpen(false) }}
              align="end"
              dense
            />
          </div>

          <datalist id="mem-project-options">
            {projects.map((item) => <option key={item.path} value={item.path} />)}
          </datalist>

      {tab === 'entity' ? renderEntities() : (
        <>
          {/* ── 检索台：输入即搜，命中带相关度（Memprobe 式） ── */}
          <div className={styles.searchDock}>
            <span className={styles.searchIcon} aria-hidden="true">
              <IconSearchOutlineRegular size={16} />
            </span>
            <input
              className={styles.searchInput}
              value={searchInput}
              placeholder="搜一搜你的记忆…试试「部署」「测试时机」「PowerShell」"
              onChange={(event) => { onSearchInput(event.currentTarget.value) }}
            />
            {tab === 'project' && (
              <select
                className={styles.select}
                value={projectPath}
                title="切换项目工作区"
                onChange={(event) => { setProjectPath(event.currentTarget.value); setDraft(null); exitSearch() }}
              >
                <option value="">全部项目</option>
                {projects.map((item) => (
                  <option key={item.path} value={item.path}>{item.label + '（' + item.count + ' 条）'}</option>
                ))}
              </select>
            )}
            <div className={styles.searchMeta}>
              {searchInput.trim() !== '' && (
                <span className={styles.searchCount}>
                  {searching ? '检索中…' : `命中 ${ranked?.length ?? 0} 条`}
                </span>
              )}
              {searchInput.trim() !== '' && (
                <Button variant="ghost" size="sm" onClick={exitSearch}>退出检索</Button>
              )}
              <label className={styles.fieldRow}>
                <input
                  type="checkbox"
                  checked={includeArchived}
                  onChange={(event) => { setIncludeArchived(event.currentTarget.checked) }}
                />
                <span>含已归档</span>
              </label>
            </div>
          </div>

          {/* ── 类别过滤 chips ── */}
          <div className={styles.chipRow} role="group" aria-label="按类别过滤">
            <button
              type="button"
              className={kindFilter.size === 0 ? `${styles.chip} ${styles.chipActive}` : styles.chip}
              onClick={() => { setKindFilter(new Set()) }}
            >
              全部
            </button>
            {MEMORY_KINDS.map((kind) => (
              <button
                key={kind}
                type="button"
                className={kindFilter.has(kind) ? `${styles.chip} ${styles.chipActive}` : styles.chip}
                onClick={() => { toggleKind(kind) }}
              >
                {MEMORY_KIND_LABELS[kind]}
              </button>
            ))}
            {stats !== null && (
              <span className={styles.chipMeta}>原文 {stats.raw} · 调用 {stats.audits}</span>
            )}
          </div>

          {/* ── 批量操作条 ── */}
          {selected.size > 0 && (
            <div className={styles.bulkBar}>
              <span className={styles.bulkCount}>已选 {selected.size} 条</span>
              <Button variant="outline" size="sm" disabled={busy} onClick={bulkArchive}>归档</Button>
              <Button variant="outline" size="sm" disabled={busy} onClick={bulkDelete}>删除（进回收站）</Button>
              <Button variant="ghost" size="sm" onClick={clearSelected}>取消选择</Button>
            </div>
          )}

          <div className={styles.list}>
            {visibleRecords.map((record) => renderRecord(record, relevanceById?.get(record.id as string)))}
            {visibleRecords.length === 0 && (
              <div className={styles.empty}>
                {searchMode
                  ? '没有命中。换个更短的关键词试试——检索按字/词匹配，不必整句。'
                  : tab === 'global'
                    ? '还没有全局记忆。和 AI 多聊几句，它会自动记住你的偏好；也可以点「新增」或「导入」手工添加。'
                    : '还没有这个项目的记忆。在对应工作区里对话后，与项目相关的习惯会自动记到这里。'}
              </div>
            )}
          </div>
        </>
      )}
      </div>
      </div>

      <Modal
        className={styles.modalWide}
        contentClassName={styles.modalScroll}
        open={importOpen}
        onClose={() => { setImportOpen(false) }}
        title="导入其他记忆"
        closeLabel="关闭"
        description={tab === 'project' ? '将导入到「项目记忆 · ' + (activeProjectLabel === '' ? '未选择项目' : activeProjectLabel) + '」' : '将导入到「全局记忆」'}
        footer={(
          <>
            <Button variant="ghost" onClick={() => { setImportOpen(false) }}>取消</Button>
            <Button variant="primary" disabled={busy} onClick={() => { void runImport() }}>添加到记忆</Button>
          </>
        )}
      >
        <div className={styles.modalBody} data-dsh-memory-ui="">
          <span className={styles.rowTitle}>1. 复制以下提示词到其他 AI 对话中</span>
          <div className={styles.prompt}>{IMPORT_PROMPT_TEXT}</div>
          <div className={styles.itemActions}>
            <Button
              variant="outline" size="sm" icon={<IconCopyOutlineRegular size={14} />}
              onClick={() => { void copyImportPrompt() }}
            >
              复制提示词
            </Button>
          </div>
          <span className={styles.rowTitle}>2. 将结果粘贴到下方，添加到记忆</span>
          <textarea
            className={styles.importArea}
            value={importText}
            placeholder="粘贴整理好的画像（分类标题 + [日期] - 内容 的格式会被自动识别）"
            onChange={(event) => { setImportText(event.currentTarget.value) }}
          />
          <Segmented
            label="导入方式"
            value={importMode}
            options={IMPORT_MODE_OPTIONS}
            disabled={busy}
            onChange={setImportMode}
          />
        </div>
      </Modal>

      <Modal
        open={bundleImportOpen}
        onClose={() => { setBundleImportOpen(false) }}
        title="从文件导入"
        closeLabel="关闭"
        description="读一份之前导出的备份文件，把记忆、实体和关联边一次性写回来。"
        footer={(
          <>
            <Button variant="ghost" onClick={() => { setBundleImportOpen(false) }}>取消</Button>
            <Button variant="primary" disabled={busy || bundleText === ''} onClick={() => { void runBundleImport() }}>导入</Button>
          </>
        )}
      >
        <div className={styles.modalBody} data-dsh-memory-ui="">
          <input
            ref={bundleInputRef}
            type="file"
            accept=".json,application/json"
            style={{ display: 'none' }}
            onChange={(event) => {
              const input = event.currentTarget
              const file = input.files?.[0]
              // 选完清空：不清的话再选同一个文件不会触发 change。
              input.value = ''
              void pickBundleFile(file)
            }}
          />
          <div className={styles.fieldRow}>
            <Button variant="outline" size="sm" icon={<IconDownloadOutlineRegular size={14} />} onClick={() => { bundleInputRef.current?.click() }}>
              选择备份文件
            </Button>
            <span className={styles.rowDesc}>{bundleName === '' ? '尚未选择文件' : bundleName}</span>
          </div>
          {bundlePeek !== null && (
            <div className={styles.rawMeta}>
              {'里面有：记忆 ' + bundlePeek.records + ' 条 · 实体 ' + bundlePeek.entities + ' 个 · 关联边 ' + bundlePeek.edges + ' 条'}
            </div>
          )}
          <Segmented
            label="写入方式"
            value={bundleMode}
            options={BUNDLE_MODE_OPTIONS}
            disabled={busy}
            onChange={setBundleMode}
          />
          {bundleMode === 'replace' && (
            <p className={styles.warn}>
              覆盖会先清空现有的记忆、实体和关联边。原文留档不在备份里，所以不动它 ——
              代价是可能留下指向已删条目的孤儿原文，那比丢数据轻。
            </p>
          )}
        </div>
      </Modal>

      <Modal
        open={resetOpen}
        onClose={() => { setResetOpen(false) }}
        title="重置记忆"
        closeLabel="关闭"
        description={'将清空「' + (tab === 'project' ? SCOPE_LABELS.project : SCOPE_LABELS.global) + (tab === 'project' && activeProjectLabel !== '' ? ' · ' + activeProjectLabel : '') + '」的全部记忆'}
        footer={(
          <>
            <Button variant="ghost" onClick={() => { setResetOpen(false) }}>取消</Button>
            <Button variant="primary" disabled={busy} onClick={() => { void runReset() }}>确认重置</Button>
          </>
        )}
      >
        <div className={styles.modalBody} data-dsh-memory-ui="">
          <p className={styles.rowDesc}>
            这一步不可撤销。如果只是想暂时不让它参与注入，建议改用「归档」——
            归档的记忆仍保留在库里，随时可以恢复。
          </p>
          <span className={styles.notice}>当前作用域共 {records.length} 条（含筛选条件）。</span>
        </div>
      </Modal>

      <Modal
        className={styles.modalWide}
        contentClassName={styles.modalScroll}
        open={trashOpen}
        onClose={() => { setTrashOpen(false) }}
        title="回收站"
        closeLabel="关闭"
        description={'已删除的记忆会保留 ' + MEMORY_DELETED_RETENTION_DAYS + ' 天，之后自动清空；恢复后回到原来的作用域。'}
      >
        <div className={styles.modalBody} data-dsh-memory-ui="">
          {trashRecords.length === 0 && <p className={styles.rowDesc}>回收站是空的。</p>}
          <div className={styles.rawList}>
            {trashRecords.map((record) => {
              const deletedAt = record.deletedAt ?? 0
              const remainDays = Math.max(
                0,
                Math.ceil((deletedAt + MEMORY_DELETED_RETENTION_DAYS * 86_400_000 - Date.now()) / 86_400_000),
              )
              return (
                <div className={styles.rawItem} key={record.id}>
                  <Pill>{MEMORY_KIND_LABELS[record.kind]}</Pill>
                  <span className={styles.itemTitle} title={record.title}>{record.title}</span>
                  <span className={styles.rawMeta}>{'剩 ' + remainDays + ' 天'}</span>
                  <Button
                    variant="ghost" size="sm"
                    disabled={busy}
                    onClick={() => { void restoreFromTrash(record.id) }}
                  >
                    恢复
                  </Button>
                  <Button
                    variant="ghost" size="sm" icon={<IconTrashOutlineRegular size={14} />}
                    title="彻底删除（不可恢复）"
                    disabled={busy}
                    onClick={() => { void purgeFromTrash(record.id) }}
                  />
                </div>
              )
            })}
          </div>
        </div>
      </Modal>

      {/* 详情：外框交给宿主 Modal（居中 / 限宽 / 限高 / 滚动都由宿主管），
          内部只做双栏布局。之前用 headless 自定义外框，丢了宿主的居中与尺寸约束，
          结果卡片歪、内容溢出——不要再走 headless。 */}
      <Modal
        className={styles.modalDetail}
        contentClassName={styles.modalScroll}
        open={detail !== null}
        onClose={closeDetail}
        title={detail?.title ?? '记忆详情'}
        closeLabel="关闭"
        description={detail === null || detail.scope === 'global'
          ? '全局记忆'
          : '项目记忆 · ' + detail.projectPath}
        footer={(
          <>
            <Button
              variant="ghost" disabled={busy || locked}
              onClick={() => { if (detail !== null) void copyRecord(detail) }}
            >
              复制全文
            </Button>
            <Button
              variant="ghost" disabled={busy || locked}
              onClick={() => {
                if (detail === null) return
                void toggleFlag(detail, { archived: !detail.archived })
              }}
            >
              {detail?.archived === true ? '恢复' : '归档'}
            </Button>
            <Button
              variant="primary" disabled={locked}
              onClick={() => { if (detail === null) return; const t = detail; setDetail(null); startEdit(t) }}
            >
              编辑
            </Button>
            <Button
              variant="ghost" disabled={busy || locked}
              onClick={() => { if (detail === null) return; const t = detail; setDetail(null); void removeRecord(t) }}
            >
              删除
            </Button>
            <Button variant="ghost" onClick={closeDetail}>关闭</Button>
          </>
        )}
      >
        <div className={styles.modalBody} data-dsh-memory-ui="">
          {detail !== null && (
            <>
              <div className={styles.detailGrid}>
              {/* 左栏：摘要 + 正文 + 关联（主体内容） */}
              <div className={styles.detailMain}>
                {detail.summary !== '' && (
                  <p className={styles.detailAbout}>{detail.summary}</p>
                )}
                <div className={styles.detailBody}>
                  <MarkdownText text={detail.content} labels={MD_LABELS} />
                </div>

                <div className={styles.edgeBlock}>
                  <div className={styles.edgeBlockHead}>
                    <span className={styles.rowTitle}>{'关联（' + (neighborhood?.edges.length ?? 0) + '）'}</span>
                    <Button
                      variant="ghost" size="sm"
                      icon={<IconBranchOutlineRegular size={14} />}
                      title="在图谱里定位本条记忆"
                      onClick={() => {
                        locateGraphNode({
                          kind: 'memory',
                          id: detail.id,
                          scope: detail.scope,
                          projectPath: detail.projectPath,
                        })
                      }}
                    />
                  </div>
                  {neighborhood === null && <p className={styles.rowDesc}>正在读取关联…</p>}
                  {neighborhood !== null && neighborhood.edges.length === 0 && (
                    <p className={styles.rowDesc}>
                      还没有关联。写记忆时声明实体就会自动连上；也可以手动连一条边。
                    </p>
                  )}
                  {neighborhood !== null && neighborhood.edges.length > 0 && (
                    <EdgeList
                      edges={neighborhood.edges}
                      related={neighborhood.related}
                      disabled={busy || locked}
                      onJump={(id) => { void jumpToMemory(id) }}
                      onLocate={locateGraphNode}
                      onUnlink={(edge) => { void removeEdge(edge) }}
                    />
                  )}

                  {linkDraft === null ? (
                    <div className={styles.itemActions}>
                      <Button
                        variant="outline" size="sm" icon={<IconPlusOutlineRegular size={14} />}
                        disabled={busy || locked}
                        onClick={() => { setLinkDraft({ toKind: 'memory', toId: '', relation: 'related', note: '' }) }}
                      >
                        连一条边
                      </Button>
                    </div>
                  ) : (
                    <div className={styles.linkForm}>
                      <Segmented
                        label="目标类型"
                        value={linkDraft.toKind}
                        options={NODE_KIND_OPTIONS}
                        disabled={busy || locked}
                        onChange={(toKind) => { setLinkDraft({ ...linkDraft, toKind, toId: '' }) }}
                      />
                      <div className={styles.fieldRow}>
                        <Input
                          list="mem-link-target-options"
                          value={linkDraft.toId}
                          placeholder={linkDraft.toKind === 'memory' ? '目标记忆 id（可从下拉里挑）' : '目标实体 id（可从下拉里挑）'}
                          onChange={(event) => { setLinkDraft({ ...linkDraft, toId: event.currentTarget.value }) }}
                        />
                      </div>
                      <datalist id="mem-link-target-options">
                        {(linkDraft.toKind === 'memory'
                          ? records.map((record) => ({ id: record.id as string, label: record.title }))
                          : entities.map((entity) => ({ id: entity.id as string, label: entity.name }))
                        ).map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
                      </datalist>
                      <div className={styles.fieldRow}>
                        <span>关系</span>
                        <select
                          className={styles.select}
                          value={linkDraft.relation}
                          disabled={busy || locked}
                          onChange={(event) => {
                            setLinkDraft({ ...linkDraft, relation: event.currentTarget.value as MemoryEdgeRelation })
                          }}
                        >
                          {RELATION_OPTIONS.map((option) => (
                            <option key={option.value} value={option.value}>{option.label}</option>
                          ))}
                        </select>
                      </div>
                      <Input
                        value={linkDraft.note}
                        placeholder="备注（可选，写清为什么连这条边）"
                        onChange={(event) => { setLinkDraft({ ...linkDraft, note: event.currentTarget.value }) }}
                      />
                      <div className={styles.itemActions}>
                        <Button variant="primary" size="sm" disabled={busy || locked} onClick={() => { void submitLink() }}>连接</Button>
                        <Button variant="ghost" size="sm" onClick={() => { setLinkDraft(null) }}>取消</Button>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* 右栏：元数据（Obsidian 插件详情页式）——重要性条 / 状态 / 标签 chips / Details 键值表 */}
              <aside className={styles.detailAside}>
                <div className={styles.asideSection}>
                  <div className={styles.meterRow}>
                    <span className={styles.meterLabel}>重要性</span>
                    <span className={styles.segBar} role="meter" aria-valuenow={detail.importance} aria-label="重要性">
                      {[1, 2, 3, 4, 5].map((step) => (
                        <span
                          key={step}
                          className={step <= detail.importance ? `${styles.segBlock} ${styles.segBlockOn}` : styles.segBlock}
                        />
                      ))}
                    </span>
                    <span className={styles.meterValue}>{importanceLabel(detail.importance)}</span>
                  </div>
                  <div className={styles.meterRow}>
                    <span className={styles.meterLabel}>状态</span>
                    <span className={styles.segBar}>
                      {[1, 2, 3, 4].map((step) => (
                        <span
                          key={step}
                          className={
                            detail.archived
                              ? step === 1 ? `${styles.segBlock} ${styles.segBlockWarn}` : styles.segBlock
                              : `${styles.segBlock} ${styles.segBlockOn}`
                          }
                        />
                      ))}
                    </span>
                    <span className={styles.meterValue}>{detail.archived ? '已归档' : detail.pinned ? '置顶' : '正常'}</span>
                  </div>
                </div>

                <div className={styles.asideSection}>
                  <span className={styles.asideTitle}>标签</span>
                  <div className={styles.asideChips}>
                    <span className={`${styles.chip} ${styles.chipActive}`}>{MEMORY_KIND_LABELS[detail.kind]}</span>
                    {detail.tags.map((tag) => <span key={tag} className={styles.chip}>{'#' + tag}</span>)}
                    {detail.aliases.map((alias) => <span key={alias} className={styles.chip} title="别名">{alias}</span>)}
                    {detail.tags.length === 0 && detail.aliases.length === 0 && (
                      <span className={styles.rowDesc}>无标签与别名。</span>
                    )}
                  </div>
                </div>

                <div className={styles.asideSection}>
                  <span className={styles.asideTitle}>详情</span>
                  <dl className={styles.detailsTable}>
                    <dt>分类</dt><dd>{MEMORY_KIND_LABELS[detail.kind]}</dd>
                    <dt>来源</dt><dd>{sourceLabel(detail.source)}</dd>
                    <dt>创建</dt><dd>{timeText(detail.createdAt)}</dd>
                    <dt>更新</dt><dd>{timeText(detail.updatedAt)}</dd>
                    <dt>置顶</dt><dd>{detail.pinned ? '是' : '否'}</dd>
                    <dt>归档</dt><dd>{detail.archived ? '是（不参与注入）' : '否'}</dd>
                    {detail.sessionId !== undefined && detail.sessionId !== '' && (
                      <><dt>会话</dt><dd className={styles.detailSession}>{detail.sessionId}</dd></>
                    )}
                  </dl>
                </div>
              </aside>
              </div>
              </>
          )}
        </div>
      </Modal>

      <Modal
        className={styles.modalWide}
        contentClassName={styles.modalScroll}
        open={ledgerOpen}
        onClose={() => { setLedgerOpen(false) }}
        title="沉淀与后台调用"
        closeLabel="关闭"
        description="原文留档是抽取的第一段：模型抽不出、调用失败，原文都还在，可以随时重抽。"
        footer={(
          <>
            <Button variant="ghost" onClick={() => { setLedgerOpen(false) }}>关闭</Button>
            <Button variant="ghost" disabled={busy} onClick={() => { void run(loadLedger) }}>刷新</Button>
          </>
        )}
      >
        <div className={styles.modalBody} data-dsh-memory-ui="">
          <span className={styles.rowTitle}>原文留档（{raws.length}）</span>
          {raws.length === 0 && (
            <p className={styles.rowDesc}>还没有留档。导入一份画像、或在工作区里对话一轮，这里就会出现原文。</p>
          )}
          <div className={styles.rawList}>
            {raws.map((raw) => (
              <div className={styles.rawItem} key={raw.id}>
                <div className={styles.itemHead}>
                  <Pill>{ORIGIN_LABELS[raw.origin] ?? raw.origin}</Pill>
                  <span className={styles.itemTitle} title={raw.title}>{raw.title}</span>
                  <span className={styles.rawMeta}>
                    {timeText(raw.createdAt) + ' · ' + raw.textLength + ' 字 · 抽出 ' + raw.recordIds.length + ' 条'}
                  </span>
                  <div className={styles.itemActions}>
                    <Button
                      variant="ghost" size="sm" disabled={busy}
                      onClick={() => {
                        if (rawText[raw.id] !== undefined) {
                          setRawText((current) => {
                            const next = { ...current }
                            delete next[raw.id]
                            return next
                          })
                          return
                        }
                        void showRawText(raw.id)
                      }}
                    >
                      {rawText[raw.id] === undefined ? '看原文' : '收起'}
                    </Button>
                    <Button
                      variant="ghost" size="sm" disabled={busy || locked}
                      title="用当前解析器对这份原文重跑抽取"
                      onClick={() => { void reingestRaw(raw.id) }}
                    >
                      重抽
                    </Button>
                    <Button
                      variant="ghost" size="sm" icon={<IconTrashOutlineRegular size={14} />}
                      disabled={busy || locked} title="删除留档（不动已抽出的条目）"
                      onClick={() => { void removeRaw(raw.id, raw.title) }}
                    />
                  </div>
                </div>
                {rawText[raw.id] !== undefined && <pre className={styles.rawText}>{rawText[raw.id]}</pre>}
              </div>
            ))}
          </div>

          <span className={styles.rowTitle}>后台模型调用（{audits.length}）</span>
          {audits.length === 0 && <p className={styles.rowDesc}>还没有后台调用记录。</p>}
          <div className={styles.auditList}>
            {audits.map((entry) => (
              <div className={styles.auditItem} key={entry.id}>
                <span className={entry.ok ? styles.auditOk : styles.auditBad}>{entry.ok ? '成功' : '失败'}</span>
                <span className={styles.rawMeta}>{AUDIT_KIND_LABELS[entry.kind] ?? entry.kind}</span>
                <span className={styles.rawMeta}>{timeText(entry.at)}</span>
                <span className={styles.auditModel}>{entry.provider + ' / ' + entry.model}</span>
                <span className={styles.rawMeta}>
                  {durationText(entry.durationMs) + ' · 入 ' + entry.inputChars + ' 字 / 出 ' + entry.outputChars
                    + ' 字 · ' + entry.recordIds.length + ' 条'}
                </span>
                {entry.tokensIn !== undefined && (
                  <span className={styles.rawMeta}>{'token ' + entry.tokensIn + ' → ' + (entry.tokensOut ?? '?')}</span>
                )}
                {entry.error !== undefined && <span className={styles.auditError}>{entry.error}</span>}
              </div>
            ))}
          </div>
        </div>
      </Modal>

      <Modal
        className={styles.modalWide}
        contentClassName={styles.modalScroll}
        open={draft !== null}
        onClose={() => { setDraft(null) }}
        title={draft?.id === null ? '新增记忆' : '编辑记忆'}
        closeLabel="关闭"
        description="用你原本的表述写清「什么时候该这么做」，以后新会话就照这个来。"
        footer={(
          <>
            <Button variant="ghost" onClick={() => { setDraft(null) }}>取消</Button>
            <Button variant="primary" disabled={busy || locked} onClick={() => { void saveDraft() }}>保存</Button>
          </>
        )}
      >
        {draft !== null && (
          <MemoryDraftForm draft={draft} disabled={locked} onChange={(next) => { setDraft(next) }} />
        )}
      </Modal>

      <Modal
        className={styles.modalWide}
        contentClassName={styles.modalScroll}
        open={entityDraft !== null}
        onClose={() => { setEntityDraft(null) }}
        title={entityDraft?.id === null ? '新建实体' : '编辑实体'}
        closeLabel="关闭"
        description="实体是 wiki 图层里的名词：名称或别名命中已有实体会自动并入，不会长出重复条目。"
        footer={(
          <>
            <Button variant="ghost" onClick={() => { setEntityDraft(null) }}>取消</Button>
            <Button variant="primary" disabled={busy || locked} onClick={() => { void saveEntityDraft() }}>保存</Button>
          </>
        )}
      >
        {entityDraft !== null && (
          <EntityDraftForm draft={entityDraft} disabled={locked} onChange={(next) => { setEntityDraft(next) }} />
        )}
      </Modal>

      <Modal
        className={styles.modalGraph}
        contentClassName={styles.modalScroll}
        open={graphOpen}
        onClose={() => { if (detail === null) closeGraph() }}
        title="记忆图谱"
        closeLabel="关闭"
        description="拖动缩放；点记忆节点开详情。"
      >
        <div className={styles.modalBody} data-dsh-memory-ui="">
          <div className={styles.fieldRow}>
            <Segmented
              label="范围"
              value={graphScope}
              options={SCOPE_OPTIONS}
              onChange={switchGraphScope}
            />
            {graphScope === 'project' && (
              <>
                <span>项目</span>
                <select
                  className={styles.select}
                  value={graphProjectPath}
                  onChange={(event) => { changeGraphProject(event.currentTarget.value) }}
                >
                  <option value="">全部项目</option>
                  {projects.map((item) => (
                    <option key={item.path} value={item.path}>{item.label + '（' + item.count + ' 条）'}</option>
                  ))}
                </select>
              </>
            )}
          </div>
          <MemoryGraph
            key={graphScope + '|' + graphProjectPath}
            records={graphRecords}
            entities={entities}
            edges={edges}
            focus={graphFocus}
            onOpenMemory={(record) => { void openDetail(record) }}
          />
        </div>
      </Modal>
    </div>
  )
}
