/**
 * 便签编辑器视图：只有编排与 JSX，状态与逻辑在 hooks/useNoteEditor.ts。
 * 父组件用 key 控制实例重建（每条便签一个），初值即草稿内容。
 */

import { EditorContent } from "@tiptap/react"
import { SCHEDULE_MODES } from "../../types.ts"
import type { ScheduleMode, TaskStatus } from "../../types.ts"
import {
  SCHEDULE_MAX_FAILURES,
  SCHEDULE_RUN_TIMEOUT_MS,
  fromLocalDateTimeInput,
  makeSchedule,
  previewNextAt,
  scheduleBlockTextFor,
  scheduleLabel,
  toLocalDateTimeInput,
} from "../../schedule.ts"
import { ConfirmDialog } from "./ConfirmDialog.tsx"
import { NOTE_COLOR_PALETTE } from "../core/note-colors.ts"
import { TASK_LANES, laneLabel } from "../core/task-lanes.ts"
import { fmtDateTime } from "../core/time-text.ts"
import { defaultEndAt, endAtFromDayInput, fmtMonthDay, toDateInputValue } from "../core/due-date.ts"
import { t } from "../core/theme-tokens.ts"
import { CODE_LANGUAGES, codeLanguageLabel } from "../core/code-languages.ts"
import { toggleNoteCodeBlock } from "../core/note-code-block.ts"
import {
  ArrowDownToLine,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUpToLine,
  Bold,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Folder,
  ChevronUp,
  Clock,
  Code,
  CodeXml,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  Link2,
  List,
  ListOrdered,
  ListTodo,
  Minus,
  PictureInPicture2,
  Quote,
  Redo2,
  Strikethrough,
  Table2,
  Trash2,
  Undo2,
  X,
} from "lucide-react"
import { useNoteEditor } from "../hooks/useNoteEditor.ts"
import type { NoteEditorProps } from "../hooks/useNoteEditor.ts"
import { LaneRunBlock } from "./NoteRunBlock.tsx"
import { NoteSelect } from "./NoteSelect.tsx"
import { ToolButton, ToolDivider } from "./NoteToolButton.tsx"
import styles from "../styles/notes-editor.module.css"

export type { NoteEditorProps, NoteSaveOptions, NoteTaskDraft } from "../hooks/useNoteEditor.ts"

const SCHEDULE_MODE_LABELS: Record<ScheduleMode, string> = {
  once: "一次性",
  interval: "间隔",
  daily: "每天",
  weekly: "每周",
  monthly: "每月",
};


/** 0 = 周日，与 Date#getDay 对齐。 */
const WEEKDAY_SHORT = ["日", "一", "二", "三", "四", "五", "六"] as const;

export function NoteEditor(props: NoteEditorProps): JSX.Element {
  const {
    title,
    setTitle,
    color,
    setColor,
    colorMeta,
    taskOn,
    setTaskOn,
    taskStatus,
    setTaskStatus,
    workspace,
    setWorkspace,
    agentPreset,
    setAgentPreset,
    modelValue,
    setModelValue,
    modelOptionGroups,
    presetOptions,
    permissionPreset,
    setPermissionPreset,
    permissionOptions,
    taskDetailOpen,
    setTaskDetailOpen,
    taskWorkspaceMissing,
    schedule,
    setSchedule,
    scheduleConfirm,
    setScheduleConfirm,
    intervalUnit,
    setIntervalUnit,
    intervalAmount,
    scheduleNextText,
    scheduleSummaryTitle,
    workspaceOptions,
    workspacePlaceholder,
    workspaceSelectTitle,
    runningReadOnly,
    saving,
    runExpanded,
    setRunExpanded,
    scheduleDetailOpen,
    setScheduleDetailOpen,
    popup,
    linkDraft,
    setLinkDraft,
    gridSize,
    setGridSize,
    editor,
    fmt,
    lastSavedAt,
    save,
    autoSaveNow,
    autoSaver,
    markDirty,
    autoSaveHintText,
    imageError,
    closeConfirmOpen,
    requestClose,
    requestEscapeClose,
    saveAndClose,
    discardAndClose,
    keepEditing,
    run,
    closePopup,
    openLinkPopup,
    applyLink,
    unlinkAtSelection,
    linkFieldKeyDown,
    toggleTablePopup,
    insertTableGrid,
    tableOp,
    selectLang,
    unknownLang,
    setCodeLanguage,
  } = useNoteEditor(props)

  return (
    <div
      data-dsh-part="note-editor"
      data-sheet={taskOn && taskDetailOpen ? "open" : "closed"}
      data-sheet-mode={props.narrowSheet === true ? "overlay" : "behind"}
      className={styles.editor}
      style={{ display: "flex", flexDirection: "column", gap: 10 }}
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
          e.preventDefault();
          void save();
        } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
          e.preventDefault();
          openLinkPopup();
        } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
          // 编辑态保存不关闭；新建态等同「保存并关闭」。
          e.preventDefault();
          if (props.autoSave === true) {
            autoSaver.current?.cancel();
            void autoSaveNow(true);
          } else {
            void save();
          }
        } else if (e.key === "Escape") {
          // Esc：先收弹层，再按一次才请求关闭。
          e.preventDefault();
          e.stopPropagation();
          requestEscapeClose();
        }
      }}
    >
      
      <div style={headRowStyle}>
        <input
          className={styles.title}
          autoFocus={!props.initialBody.trim()}
          placeholder={props.initialTitle.trim() ? undefined : "标题（留空使用默认标题）"}
          value={title}
          disabled={saving}
          onChange={(e) => {
            setTitle(e.target.value);
            markDirty();
          }}
          aria-label="便签标题"
          style={headTitleStyle}
        />
        {props.onToggleFloat !== undefined && (
          <button
            type="button"
            title={props.floating ? "收回为中心弹窗" : "悬浮：变成可拖拽小窗（点外部不关）"}
            aria-label={props.floating ? "收回为中心弹窗" : "悬浮窗口"}
            aria-pressed={props.floating === true}
            onClick={props.onToggleFloat}
            style={props.floating ? { ...headCloseBtn, color: t.primaryFill } : headCloseBtn}
          >
            <PictureInPicture2 size={18} />
          </button>
        )}
        <button
          type="button"
          title="关闭编辑器"
          aria-label="关闭编辑器"
          onClick={requestClose}
          style={headCloseBtn}
        >
          <X size={20} />
        </button>
      </div>

      <div
        style={{
          display: "flex",
          gap: 4,
          alignItems: "center",
          flexWrap: "wrap",
        }}
      >
        <ToolButton
          title="加粗 (Ctrl+B)"
          active={fmt.bold}
          disabled={saving}
          onClick={() => run((e) => e.chain().focus().toggleBold().run())}
        >
          <Bold size={16} />
        </ToolButton>
        <ToolButton
          title="斜体 (Ctrl+I)"
          active={fmt.italic}
          disabled={saving}
          onClick={() => run((e) => e.chain().focus().toggleItalic().run())}
        >
          <Italic size={16} />
        </ToolButton>
        <ToolButton
          title="删除线"
          active={fmt.strike}
          disabled={saving}
          onClick={() => run((e) => e.chain().focus().toggleStrike().run())}
        >
          <Strikethrough size={16} />
        </ToolButton>
        <ToolDivider />
        <ToolButton
          title="标题 1"
          active={fmt.h1}
          disabled={saving}
          onClick={() =>
            run((e) => e.chain().focus().toggleHeading({ level: 1 }).run())
          }
        >
          <Heading1 size={16} />
        </ToolButton>
        <ToolButton
          title="标题 2"
          active={fmt.h2}
          disabled={saving}
          onClick={() =>
            run((e) => e.chain().focus().toggleHeading({ level: 2 }).run())
          }
        >
          <Heading2 size={16} />
        </ToolButton>
        <ToolButton
          title="标题 3"
          active={fmt.h3}
          disabled={saving}
          onClick={() =>
            run((e) => e.chain().focus().toggleHeading({ level: 3 }).run())
          }
        >
          <Heading3 size={16} />
        </ToolButton>
        <ToolDivider />
        <ToolButton
          title="无序列表"
          active={fmt.bullet}
          disabled={saving}
          onClick={() => run((e) => e.chain().focus().toggleBulletList().run())}
        >
          <List size={16} />
        </ToolButton>
        <ToolButton
          title="有序列表"
          active={fmt.ordered}
          disabled={saving}
          onClick={() =>
            run((e) => e.chain().focus().toggleOrderedList().run())
          }
        >
          <ListOrdered size={16} />
        </ToolButton>
        <ToolButton
          title="任务清单 (Ctrl+Shift+9)"
          active={fmt.taskList}
          disabled={saving}
          onClick={() => run((e) => e.chain().focus().toggleTaskList().run())}
        >
          <ListTodo size={16} />
        </ToolButton>
        <ToolButton
          title="引用"
          active={fmt.quote}
          disabled={saving}
          onClick={() => run((e) => e.chain().focus().toggleBlockquote().run())}
        >
          <Quote size={16} />
        </ToolButton>
        <ToolButton
          title="行内代码"
          active={fmt.code}
          disabled={saving}
          onClick={() => run((e) => e.chain().focus().toggleCode().run())}
        >
          <Code size={16} />
        </ToolButton>
        <ToolButton
          title="代码块"
          active={fmt.codeBlock}
          disabled={saving}
          onClick={() => run(toggleNoteCodeBlock)}
        >
          <CodeXml size={16} />
        </ToolButton>
        {fmt.codeBlock && (
          <NoteSelect
            maxWidth={150}
            style={{ height: 28 }}
            ariaLabel="代码语言"
            title="代码语言（语法高亮）"
            disabled={saving}
            value={selectLang}
            onChange={setCodeLanguage}
            options={[
              ...CODE_LANGUAGES.map((o) => ({ value: o.value, label: o.label })),
              ...(unknownLang !== null
                ? [{ value: unknownLang, label: `${codeLanguageLabel(unknownLang)}（未收录）` }]
                : []),
            ]}
          />
        )}
        <ToolDivider />
        <span style={popAnchor} data-fs-tool-pop>
          <ToolButton
            title="链接 (Ctrl+K)"
            active={fmt.linkActive}
            disabled={saving}
            onClick={openLinkPopup}
          >
            <Link2 size={16} />
          </ToolButton>
          {popup === "link" && (
            <div className={styles.pop} role="dialog" aria-label="插入链接">
              <p className={styles.popTitle}>链接（Ctrl+K）</p>
              <input
                className={styles.field}
                placeholder={
                  linkDraft.textLocked ? "将包裹选中文字" : "链接文字"
                }
                value={linkDraft.text}
                disabled={saving || linkDraft.textLocked}
                onChange={(e) =>
                  setLinkDraft((d) => ({ ...d, text: e.target.value }))
                }
                onKeyDown={linkFieldKeyDown}
              />
              <input
                className={styles.field}
                placeholder="https://…"
                value={linkDraft.url}
                disabled={saving}
                autoFocus
                onChange={(e) =>
                  setLinkDraft((d) => ({ ...d, url: e.target.value }))
                }
                onKeyDown={linkFieldKeyDown}
                onFocus={(e) => e.currentTarget.select()}
              />
              <div className={styles.popRow}>
                {fmt.linkActive && (
                  <button
                    type="button"
                    style={popGhost}
                    onClick={unlinkAtSelection}
                    title="移除链接，保留文字"
                  >
                    移除链接
                  </button>
                )}
                <span style={{ flex: 1 }} />
                <button type="button" style={popGhost} onClick={closePopup}>
                  取消
                </button>
                <button type="button" style={popPrimary} onClick={applyLink}>
                  确定
                </button>
              </div>
            </div>
          )}
        </span>
        <span style={popAnchor} data-fs-tool-pop>
          <ToolButton
            title="表格"
            active={fmt.inTable}
            disabled={saving}
            onClick={toggleTablePopup}
          >
            <Table2 size={16} />
          </ToolButton>
          {popup === "table" && (
            <div className={styles.pop} role="dialog" aria-label="表格">
              {fmt.inTable ? (
                <>
                  <p className={styles.popTitle}>表格操作</p>
                  <button
                    type="button"
                    className={styles.popItem}
                    onClick={() => tableOp("addRowBefore")}
                  >
                    <ArrowUpToLine size={14} />
                    在上方插入行
                  </button>
                  <button
                    type="button"
                    className={styles.popItem}
                    onClick={() => tableOp("addRowAfter")}
                  >
                    <ArrowDownToLine size={14} />
                    在下方插入行
                  </button>
                  <button
                    type="button"
                    className={styles.popItem}
                    onClick={() => tableOp("addColumnBefore")}
                  >
                    <ArrowLeftToLine size={14} />
                    在左侧插入列
                  </button>
                  <button
                    type="button"
                    className={styles.popItem}
                    onClick={() => tableOp("addColumnAfter")}
                  >
                    <ArrowRightToLine size={14} />
                    在右侧插入列
                  </button>
                  <button
                    type="button"
                    className={styles.popItem}
                    onClick={() => tableOp("deleteRow")}
                  >
                    <Trash2 size={14} />
                    删除当前行
                  </button>
                  <button
                    type="button"
                    className={styles.popItem}
                    onClick={() => tableOp("deleteColumn")}
                  >
                    <Trash2 size={14} />
                    删除当前列
                  </button>
                  <button
                    type="button"
                    className={styles.popItem}
                    onClick={() => tableOp("deleteTable")}
                  >
                    <Trash2 size={14} />
                    删除整个表格
                  </button>
                </>
              ) : (
                <>
                  <p className={styles.popTitle}>
                    插入表格：{gridSize.cols} 列 × {gridSize.rows} 行
                  </p>
                  <div
                    className={styles.popGrid}
                    onMouseLeave={() => setGridSize({ cols: 3, rows: 2 })}
                  >
                    {Array.from({ length: 6 }, (_, row) => (
                      <div className={styles.popGridRow} key={row}>
                        {Array.from({ length: 6 }, (_, col) => (
                          <button
                            key={col}
                            type="button"
                            className={`${styles.popGridCell}${
                              col < gridSize.cols && row < gridSize.rows
                                ? ` ${styles.on}`
                                : ""
                            }`}
                            onMouseEnter={() =>
                              setGridSize({ cols: col + 1, rows: row + 1 })
                            }
                            onClick={() => insertTableGrid(col + 1, row + 1)}
                            aria-label={`插入 ${col + 1} 列 × ${
                              row + 1
                            } 行表格`}
                          />
                        ))}
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </span>
        <ToolDivider />
        <ToolButton
          title="分隔线"
          disabled={saving}
          onClick={() =>
            run((e) => e.chain().focus().setHorizontalRule().run())
          }
        >
          <Minus size={16} />
        </ToolButton>
        <span style={{ flex: 1 }} />
        <ToolButton
          title="撤销 (Ctrl+Z)"
          disabled={saving || !fmt.canUndo}
          onClick={() => run((e) => e.chain().focus().undo().run())}
        >
          <Undo2 size={16} />
        </ToolButton>
        <ToolButton
          title="重做 (Ctrl+Y)"
          disabled={saving || !fmt.canRedo}
          onClick={() => run((e) => e.chain().focus().redo().run())}
        >
          <Redo2 size={16} />
        </ToolButton>
      </div>

      <div style={contentStyle}>
        <EditorContent editor={editor} />
      </div>

      <div style={taskHeadRow} role="group" aria-label="便签设置">
        <div style={taskAreaStyle}>
          <label className={styles.taskSwitch}>
            <input
              type="checkbox"
              role="switch"
              className={styles.taskSwitchInput}
              checked={taskOn}
              disabled={saving || runningReadOnly}
              onChange={(e) => {
                const next = e.target.checked;
                setTaskOn(next);
                if (next) setTaskDetailOpen(true);
                markDirty();
              }}
            />
            <span
              className={styles.taskSwitchTrack}
              style={taskOn ? { background: colorMeta.ring } : undefined}
              aria-hidden="true"
            />
            设为任务
          </label>
          {taskOn && (
            <button
              type="button"
              className={styles.taskFoldToggle}
              aria-expanded={taskDetailOpen}
              title={taskDetailOpen ? "收起任务设置" : "展开任务设置"}
              onClick={() => setTaskDetailOpen((v) => !v)}
            >
              {taskDetailOpen ? (
                <ChevronLeft size={13} aria-hidden="true" />
              ) : (
                <ChevronRight size={13} aria-hidden="true" />
              )}
              {taskDetailOpen ? "收起" : "设置"}
            </button>
          )}
        </div>
        <span style={{ ...formBox, flex: "0 1 auto", maxWidth: "100%", ...(taskWorkspaceMissing ? formBoxDanger : {}) }}>
          <span style={formLabelGroup}>
            <Folder size={13} style={formBoxIcon} aria-hidden="true" />
            <span style={formBoxLabel}>工作区：</span>
          </span>
          <NoteSelect
            variant="inline"
            value={workspace}
            disabled={saving}
            ariaLabel="关联工作区"
            title={workspaceSelectTitle}
            maxWidth={180}
            onChange={(next) => {
              setWorkspace(next);
              markDirty();
            }}
            options={[
              { value: "", label: workspacePlaceholder },
              ...workspaceOptions.map((option) => ({ value: option.path, label: option.label, title: option.path })),
            ]}
          />
        </span>
        {taskWorkspaceMissing && (
          <span style={taskFormHint}>
            {schedule?.enabled === true ? "保留自动执行需要关联工作区，或先关闭自动执行" : "执行任务前需关联工作区"}
          </span>
        )}
      </div>

      {taskOn && (
        <aside
          className={styles.taskSheet}
          aria-label="任务设置"
          aria-hidden={!taskDetailOpen}
          style={{ pointerEvents: taskDetailOpen ? "auto" : "none" }}
        >
          <div className={styles.taskSheetHead}>
            <span className={styles.taskSheetTitle}>任务设置</span>
            <button
              type="button"
              className={styles.taskFoldToggle}
              title="收起任务设置"
              onClick={() => setTaskDetailOpen(false)}
            >
              收起
              <ChevronRight size={13} aria-hidden="true" />
            </button>
          </div>
          <div className={styles.taskForm} role="group" aria-label="任务设置">
                <div style={formRow}>
                  <span style={formBox}>
                    <span style={formBoxLabel}>状态：</span>
                    {!runningReadOnly && (
                      <NoteSelect
                        variant="inline"
                        value={taskStatus}
                        disabled={saving}
                        ariaLabel="任务状态"
                        onChange={(next) => {
                          setTaskStatus(next as TaskStatus);
                          markDirty();
                        }}
                        options={TASK_LANES.map((lane) => ({ value: lane.status, label: lane.label }))}
                      />
                    )}
                    {runningReadOnly && props.initialLane !== undefined && (
                      <span style={laneStatusPill} title="当前状态（执行中不可改）">
                        {laneLabel(props.initialLane.status)}
                      </span>
                    )}
                  </span>
                </div>
                <div style={formRow}>
                  <span style={formBox}>
                    <span style={formBoxLabel}>模型：</span>
                    <NoteSelect
                      variant="inline"
                      value={modelValue}
                      disabled={saving}
                      ariaLabel="任务执行模型"
                      title="执行会话用哪个模型（宿主默认 = 不指定，跑宿主自己的选择）"
                      onChange={(next) => {
                        setModelValue(next);
                        markDirty();
                      }}
                      groups={[
                        { label: "", options: [{ value: "", label: "宿主默认" }] },
                        ...modelOptionGroups.map((group) => ({
                          label: group.label,
                          options: group.options.map((option) => ({ value: option.key, label: option.label })),
                        })),
                      ]}
                    />
                  </span>
                  <span style={formBox}>
                    <span style={formBoxLabel}>Agent 预设：</span>
                    <NoteSelect
                      variant="inline"
                      value={agentPreset}
                      disabled={saving}
                      ariaLabel="任务 Agent 预设"
                      title="执行会话按哪个 Agent 预设装配（宿主默认 = 不指定）"
                      onChange={(next) => {
                        setAgentPreset(next);
                        markDirty();
                      }}
                      options={[
                        { value: "", label: "宿主默认" },
                        ...presetOptions.map((entry) => ({ value: entry.id, label: entry.name })),
                      ]}
                    />
                  </span>
                </div>
                {/* 权限：执行会话初始化用的权限预设，避免自动执行被审批/权限拦住。 */}
                <div style={formRow}>
                  <span style={formBox}>
                    <span style={formBoxLabel}>权限：</span>
                    <NoteSelect
                      variant="inline"
                      value={permissionPreset}
                      disabled={saving}
                      ariaLabel="执行会话权限"
                      title="执行会话用哪个权限预设（宿主默认 = 不指定，跑宿主给新会话的默认权限）"
                      onChange={(next) => {
                        setPermissionPreset(next);
                        markDirty();
                      }}
                      options={[
                        { value: "", label: "宿主默认" },
                        ...permissionOptions.map((entry) => ({ value: entry.id, label: entry.name })),
                      ]}
                    />
                  </span>
                </div>
                {/* nextAt 由 host 保存时重算写回，这里只编辑与预览；便签正文即提示词。 */}
                <div style={scheduleRow} aria-label="定时执行">
                    <label className={styles.schedSwitch}>
                      <input
                        type="checkbox"
                        className={styles.schedSwitchInput}
                        checked={schedule?.enabled === true}
                        disabled={saving || (taskWorkspaceMissing && schedule?.enabled !== true)}
                        onChange={(e) => {
                          if (e.target.checked) {
                            // 开启 = 授权无人值守执行：先弹行内确认，不确认就不落地。
                            setScheduleConfirm(makeSchedule(schedule?.mode ?? "once", schedule));
                          } else {
                            setScheduleConfirm(undefined);
                            if (schedule !== undefined) setSchedule({ ...schedule, enabled: false });
                            markDirty();
                          }
                        }}
                      />
                      <span className={styles.schedSwitchTrack} aria-hidden="true" />
                      自动执行
                    </label>
                    {schedule !== undefined && (
                      <span style={scheduleDetailNote} title="执行会话收到的提示词 = 这张便签的正文">
                        便签正文即提示词
                      </span>
                    )}
                    {schedule !== undefined && (
                      <span style={scheduleMeta} title={scheduleSummaryTitle}>
                        <Clock size={11} aria-hidden="true" />
                        {scheduleNextText}
                      </span>
                    )}
                    {schedule !== undefined && schedule.enabled && scheduleBlockTextFor(taskStatus) !== undefined && (
                      <span
                        style={scheduleStatusChip}
                        title={(scheduleBlockTextFor(taskStatus) ?? "") + "——拖回「待办」即恢复"}
                      >
                        {laneLabel(taskStatus)} · 不执行
                      </span>
                    )}
                    {schedule !== undefined && (schedule.failureStreak ?? 0) > 0 && (
                      <span
                        style={scheduleWarn}
                        title={
                          "连续失败 " + (schedule.failureStreak ?? 0) + " 次" +
                          ((schedule.failureStreak ?? 0) >= SCHEDULE_MAX_FAILURES
                            ? "（已达上限，日程已停用）"
                            : `（满 ${SCHEDULE_MAX_FAILURES} 次自动停用）`)
                        }
                      >
                        连续失败 {schedule.failureStreak ?? 0} 次
                      </span>
                    )}
                    {schedule !== undefined && (
                      <button
                        type="button"
                        className={styles.runToggle}
                        onClick={() => setScheduleDetailOpen((v) => !v)}
                        aria-expanded={scheduleDetailOpen}
                        title={scheduleDetailOpen ? "收起详情" : "展开详情"}
                      >
                        {scheduleDetailOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                        详情
                      </button>
                    )}
                  </div>
                  {schedule !== undefined && (
                    <div style={scheduleRow}>
                      <span style={formBox}>
                        <span style={formBoxLabel}>重复：</span>
                        <NoteSelect
                          variant="inline"
                          value={schedule.mode}
                          disabled={saving}
                          ariaLabel="定时周期"
                          title="定时周期"
                          onChange={(next) => {
                            setSchedule(makeSchedule(next as ScheduleMode, schedule));
                            markDirty();
                          }}
                          options={SCHEDULE_MODES.map((mode) => ({ value: mode, label: SCHEDULE_MODE_LABELS[mode] }))}
                        />
                      </span>
                      {schedule.mode === "interval" && (
                        <span style={formBox}>
                          <span style={formBoxLabel}>每隔：</span>
                          <span style={formOperators}>
                          <input
                            type="number"
                            min={1}
                            max={intervalUnit === "hour" ? 168 : 1440}
                            value={intervalAmount}
                            disabled={saving}
                            aria-label="间隔时长"
                            title="间隔时长"
                            style={formBoxInput}
                            onChange={(e) => {
                              const raw = Number(e.target.value);
                              const amount = Number.isFinite(raw) ? Math.max(1, Math.round(raw)) : 1;
                              setSchedule({ ...schedule, everyMin: intervalUnit === "hour" ? amount * 60 : amount });
                              markDirty();
                            }}
                          />
                          <NoteSelect
                            variant="inline"
                            value={intervalUnit}
                            disabled={saving}
                            ariaLabel="间隔单位"
                            title="间隔单位"
                            options={[{ value: "min", label: "分钟" }, { value: "hour", label: "小时" }]}
                            onChange={(rawNext) => {
                              const next = rawNext === "hour" ? "hour" : "min";
                              const minutes = schedule.everyMin ?? 30;
                              setIntervalUnit(next);
                              setSchedule({
                                ...schedule,
                                everyMin: next === "hour" ? Math.max(1, Math.round(minutes / 60)) * 60 : minutes,
                              });
                              markDirty();
                            }}
                          />
                          </span>
                        </span>
                      )}
                      {schedule.mode === "once" && (
                        <span style={formBox}>
                          <span style={formBoxLabel}>时间：</span>
                          <input
                            type="datetime-local"
                            value={schedule.at !== undefined ? toLocalDateTimeInput(schedule.at) : ""}
                            disabled={saving}
                            aria-label="一次性触发时刻"
                            title="触发时刻"
                            style={formBoxInput}
                            onChange={(e) => {
                              const at = fromLocalDateTimeInput(e.target.value);
                              if (at !== undefined) setSchedule({ ...schedule, at });
                              markDirty();
                            }}
                          />
                        </span>
                      )}
                      {schedule.mode !== "once" && schedule.mode !== "interval" && (
                        <span style={formBox}>
                          <span style={formBoxLabel}>时间：</span>
                          <input
                            type="time"
                            value={schedule.time ?? "09:00"}
                            disabled={saving}
                            aria-label="触发时刻"
                            title="触发时刻"
                            style={formBoxInput}
                            onChange={(e) => {
                              if (e.target.value !== "") setSchedule({ ...schedule, time: e.target.value });
                              markDirty();
                            }}
                          />
                        </span>
                      )}
                      {/* 1-31；当月不足时落在当月最后一天。 */}
                      {schedule.mode === "monthly" && (
                        <span style={formBox}>
                          <span style={formBoxLabel}>每月：</span>
                          <span style={formOperators}>
                          <input
                            type="number"
                            min={1}
                            max={31}
                            value={schedule.monthDay ?? 1}
                            disabled={saving}
                            aria-label="每月第几日"
                            title="每月第几日"
                            style={formBoxInput}
                            onChange={(e) => {
                              const raw = Number(e.target.value);
                              if (Number.isFinite(raw)) {
                                setSchedule({ ...schedule, monthDay: Math.min(31, Math.max(1, Math.round(raw))) });
                              }
                              markDirty();
                            }}
                          />
                          <span style={formBoxLabel}>日</span>
                          </span>
                        </span>
                      )}
                      {schedule.mode === "weekly" && (
                        <span style={scheduleChips}>
                          {WEEKDAY_SHORT.map((label, day) => {
                            const active = (schedule.weekdays ?? []).includes(day);
                            return (
                              <button
                                key={day}
                                type="button"
                                disabled={saving}
                                aria-pressed={active}
                                aria-label={"周" + label}
                                title={"周" + label}
                                onClick={() => {
                                  const days = new Set(schedule.weekdays ?? []);
                                  if (active) days.delete(day);
                                  else days.add(day);
                                  if (days.size === 0) return;
                                  setSchedule({ ...schedule, weekdays: [...days].sort((a, b) => a - b) });
                                  markDirty();
                                }}
                                style={active ? { ...scheduleChip, ...scheduleChipActive } : scheduleChip}
                              >
                                {label}
                              </button>
                            );
                          })}
                        </span>
                      )}
                      <span style={formBox}>
                        <span style={formBoxLabel}>有效期：</span>
                        <span style={formOperators}>
                        <NoteSelect
                          variant="inline"
                          value={schedule.endAt !== undefined ? "until" : "forever"}
                          disabled={saving}
                          ariaLabel="有效期"
                          title="到期后日程自动停用"
                          options={[{ value: "forever", label: "长期有效" }, { value: "until", label: "到期停用" }]}
                          onChange={(next) => {
                            if (next === "until") {
                              if (schedule.endAt === undefined) {
                                setSchedule({ ...schedule, endAt: defaultEndAt(Date.now()) });
                              }
                            } else {
                              const { endAt: _endAt, ...rest } = schedule;
                              setSchedule(rest);
                            }
                            markDirty();
                          }}
                        />
                        {schedule.endAt !== undefined && (
                          <input
                            type="date"
                            value={toDateInputValue(schedule.endAt)}
                            disabled={saving}
                            aria-label="有效期至"
                            title="有效期至（当天仍会触发，之后自动停用）"
                            style={formBoxInput}
                            onChange={(e) => {
                              const endAt = endAtFromDayInput(e.target.value);
                              if (endAt !== undefined) setSchedule({ ...schedule, endAt });
                              markDirty();
                            }}
                          />
                        )}
                        </span>
                      </span>
                    </div>
                  )}
                  {schedule !== undefined && scheduleDetailOpen && (
                    <div style={scheduleDetail}>
                      <span style={scheduleDetailRow}>
                        上次：{schedule.lastResult ?? "还没跑过"}
                        {(schedule.runCount ?? 0) > 0 ? " · 共跑 " + schedule.runCount + " 次" : ""}
                        {schedule.endAt !== undefined ? " · 有效期至 " + fmtMonthDay(schedule.endAt) : ""}
                      </span>
                      {props.initialLane?.run !== undefined && (
                        <LaneRunBlock
                          run={props.initialLane.run}
                          expanded={runExpanded}
                          onToggle={() => setRunExpanded((v) => !v)}
                        />
                      )}
                      <span style={scheduleDetailNote}>
                        到点按工作区新建/复用同一个执行会话来跑，便签正文就是提示词；权限按上面的「权限」预设初始化。
                        卡片停在『待规划 / 已完成 / 已失败』时不会跑，拖回『待办』就恢复。
                      </span>
                    </div>
                  )}
            {schedule === undefined && props.initialLane !== undefined && (
              <>
                <span className={styles.taskFormLabel}>执行记录</span>
                <div className={styles.taskFormField}>
                  {props.initialLane.run !== undefined ? (
                    <LaneRunBlock
                      run={props.initialLane.run}
                      expanded={runExpanded}
                      onToggle={() => setRunExpanded((v) => !v)}
                    />
                  ) : (
                    <div style={laneRunMuted}>尚未执行</div>
                  )}
                </div>
              </>
            )}
          </div>
        </aside>
      )}

      <div
        style={{
          display: "flex",
          gap: 8,
          alignItems: "center",
          justifyContent: "flex-end",
        }}
      >
        {imageError !== undefined && (
          <span role="alert" style={imageErrorHint} title={imageError}>
            {imageError}
          </span>
        )}
        {props.autoSave === true && (
          <span
            role="status"
            style={autoSaveHint}
            title={
              lastSavedAt.current !== null
                ? `上次自动保存：${fmtDateTime(lastSavedAt.current)}（Ctrl+S 可立即保存）`
                : "编辑停顿约 1 秒自动保存；Ctrl+S 立即保存——两者都不关闭弹窗"
            }
          >
            {autoSaveHintText}
          </span>
        )}
        <span style={{ flex: 1 }} />
        <button
          type="button"
          className={styles.btn}
          style={btnGhost}
          disabled={saving}
          onClick={requestClose}
        >
          取消
        </button>
        <button
          type="button"
          className={`${styles.btn} ${styles.btnPrimary}`}
          style={{ ...btnPrimary, ...(saving || (taskWorkspaceMissing && schedule?.enabled === true) ? disabledBtn : {}) }}
          disabled={saving || (taskWorkspaceMissing && schedule?.enabled === true)}
          title="保存并关闭（Ctrl+Enter；只保存不关闭用 Ctrl+S）"
          onClick={() => void save()}
        >
          <Check size={14} />
          {saving ? "保存中…" : "保存"}
        </button>
      </div>

      <span role="group" aria-label="便签颜色" style={colorPicker}>
        {NOTE_COLOR_PALETTE.map((c) => (
          <button
            key={c.id}
            type="button"
            className={styles.swatch}
            title={`${c.label}色便签`}
            aria-label={`设为${c.label}色`}
            aria-pressed={color === c.id}
            disabled={saving}
            onClick={() => {
              setColor(c.id);
              props.onColorChange?.(c.id);
              markDirty();
            }}
            style={{
              width: 24,
              height: color === c.id ? 38 : 24,
              background: `linear-gradient(180deg, ${c.paper} 50%, transparent)`,
              opacity: saving ? 0.5 : 1,
              cursor: saving ? "default" : "pointer",
              borderRadius: 0,
            }}
          />
        ))}
      </span>

      {scheduleConfirm !== undefined && (
        <ConfirmDialog
          title="开启定时执行？"
          description="到点自动帮你跑一次，跟你手动点「执行」一样；便签板关着也照跑。"
          accent={colorMeta.ring}
          bullets={[
            `周期：${scheduleLabel(scheduleConfirm)}${
              (() => {
                const next = previewNextAt(scheduleConfirm);
                return next !== undefined ? `，下次 ${fmtDateTime(next)}` : "（保存后按当前时刻计算）";
              })()
            }`,
            `有效期：${
              scheduleConfirm.endAt !== undefined
                ? `至 ${fmtMonthDay(scheduleConfirm.endAt)}，到期自动停用`
                : "长期有效"
            }`,
            `工作区：${workspace.trim() !== "" ? workspace : "还没选（任务必须有工作区）"}`,
            `权限：${permissionPreset.trim() !== "" ? permissionPreset : "宿主默认"}`,
            "提示词 = 便签正文；卡片停在『待规划 / 已完成 / 已失败』时不会跑，拖回『待办』就恢复",
            `连续失败 ${SCHEDULE_MAX_FAILURES} 次自动停用；单次执行超过 ${
              SCHEDULE_RUN_TIMEOUT_MS / 60_000
            } 分钟未收尾按失败收尾`,
          ]}
          confirmLabel="开启定时"
          onConfirm={() => {
            setSchedule(scheduleConfirm);
            setScheduleConfirm(undefined);
            markDirty();
          }}
          onCancel={() => setScheduleConfirm(undefined)}
        />
      )}

      {closeConfirmOpen && (
        <ConfirmDialog
          title="便签有改动"
          description={
            props.autoSave === true
              ? "这次改动还没保存。保存后关闭，还是丢掉它？"
              : "这张便签还没创建。保存后关闭，还是丢掉刚写的内容？"
          }
          accent={colorMeta.ring}
          confirmLabel="保存并关闭"
          extraLabel="放弃改动"
          onExtra={discardAndClose}
          cancelLabel="继续编辑"
          onCancel={keepEditing}
          onConfirm={saveAndClose}
        />
      )}
    </div>
  );
}


const laneRunMuted: React.CSSProperties = {
  fontSize: 12.5,
  color: t.labelTertiary,
};

const headRowStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  minWidth: 0,
};
const headTitleStyle: React.CSSProperties = {
  flex: 1,
  minWidth: 0,
  boxSizing: "border-box",
  padding: "2px 4px",
  fontSize: 17,
  fontWeight: 600,
  lineHeight: 1.4,
  color: t.labelPrimary,
  background: "transparent",
  border: "none",
  outline: "none",
};
const headCloseBtn: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  flex: "none",
  width: 26,
  height: 26,
  padding: 0,
  border: "none",
  borderRadius: 6,
  background: "transparent",
  color: t.labelTertiary,
  cursor: "pointer",
};
const contentStyle: React.CSSProperties = {
  padding: "0 4px",
  color: t.labelPrimary,
  background: "transparent",
  maxHeight: "70vh",
  minHeight: "300px",
  overflowY: "auto",
};
const btnBase: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 5,
  height: 30,
  padding: "0 14px",
  border: "none",
  borderRadius: 10,
  fontSize: 13,
  cursor: "pointer",
  lineHeight: 1,
};
const btnGhost: React.CSSProperties = {
  ...btnBase,
  color: t.labelPrimary,
  background: "transparent",
};
const colorPicker: React.CSSProperties = {
  position: "absolute",
  right: 18,
  top: "calc(100% + var(--paper-pad, 14px) + 0px)",
  display: "flex",
  alignItems: "flex-start",
  gap: 3,
  zIndex: 2,
};
const btnPrimary: React.CSSProperties = {
  ...btnBase,
  color: t.onPrimary,
  background: t.primaryFill,
  fontWeight: 600,
};
const disabledBtn: React.CSSProperties = { opacity: 0.5, cursor: "default" };

const popAnchor: React.CSSProperties = {
  position: "relative",
  display: "inline-flex",
};
const popGhost: React.CSSProperties = {
  ...btnBase,
  height: 26,
  padding: "0 10px",
  fontSize: 12.5,
  color: t.labelPrimary,
  background: "transparent",
};
const popPrimary: React.CSSProperties = {
  ...btnBase,
  height: 26,
  padding: "0 10px",
  fontSize: 12.5,
  color: t.onPrimary,
  background: t.primaryFill,
  fontWeight: 600,
};


const taskAreaStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: 8,
  padding: "8px 10px",
  borderRadius: 10,
  background: t.hoverBg,
  width: "fit-content",
};
const taskHeadRow: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 12,
  flexWrap: "wrap",
};
const laneStatusPill: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  alignSelf: "flex-start",
  height: 22,
  padding: "0 8px",
  borderRadius: 11,
  fontSize: 12,
  fontWeight: 600,
  color: t.labelSecondary,
  background: t.hoverBg,
};
const taskControl: React.CSSProperties = {
  height: 28,
  padding: "0 8px",
  fontSize: 12.5,
  fontFamily: "inherit",
  color: t.labelPrimary,
  background: "var(--dsw-alias-bg-layer-2)",
  border: `0.5px solid ${t.borderL1}`,
  borderRadius: 8,
  outline: "none",
  minWidth: 0,
  boxSizing: "border-box",
};
const taskFormHint: React.CSSProperties = {
  fontSize: 11.5,
  lineHeight: 1.4,
  color: t.danger,
};
const autoSaveHint: React.CSSProperties = {
  fontSize: 11.5,
  color: t.labelTertiary,
};
const imageErrorHint: React.CSSProperties = {
  fontSize: 12,
  color: t.danger,
  maxWidth: 320,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};
const scheduleRow: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: 6,
};
const scheduleStatusChip: React.CSSProperties = {
  padding: "1px 6px",
  fontSize: 11,
  lineHeight: 1.6,
  color: t.labelSecondary,
  background: t.hoverBg,
  borderRadius: 6,
  whiteSpace: "nowrap",
};
const scheduleDetail: React.CSSProperties = {
  flex: "1 1 100%",
  display: "flex",
  flexDirection: "column",
  gap: 5,
  padding: "6px 8px",
  background: t.hoverBg,
  borderRadius: 8,
};
const scheduleDetailRow: React.CSSProperties = {
  fontSize: 11.5,
  lineHeight: 1.5,
  color: t.labelTertiary,
};
const scheduleDetailNote: React.CSSProperties = {
  fontSize: 11.5,
  lineHeight: 1.5,
  color: t.labelTertiary,
};
const scheduleWarn: React.CSSProperties = {
  fontSize: 11.5,
  color: t.danger,
};
const formRow: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: 6,
};
const formBox: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
  height: 34,
  padding: "0 2px 0 11px",
  background: "var(--dsw-alias-bg-layer-3, var(--dsw-alias-bg-layer-2))",
  border: `0.5px solid ${t.borderL1}`,
  borderRadius: 10,
  flex: "1 1 130px",
  minWidth: 0,
  boxSizing: "border-box",
};
const formBoxDanger: React.CSSProperties = {
  boxShadow: `inset 0 0 0 1px ${t.danger}`,
};
const formBoxIcon: React.CSSProperties = {
  flex: "none",
  color: t.labelTertiary,
};
const formBoxLabel: React.CSSProperties = {
  fontSize: 12.5,
  color: t.labelTertiary,
  flex: "none",
  whiteSpace: "nowrap",
};
const formBoxInput: React.CSSProperties = {
  ...taskControl,
  height: 32,
  background: "transparent",
  border: "none",
  borderRadius: 0,
  padding: 0,
  flex: "0 1 auto",
  minWidth: 32,
  color: t.labelPrimary,
};
const formLabelGroup: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 5,
  flex: "0 0 auto",
  minWidth: 0,
};
const formOperators: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  flex: "0 1 auto",
  minWidth: 0,
};
const scheduleChips: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
  flexWrap: "wrap",
};
const scheduleChip: React.CSSProperties = {
  minWidth: 26,
  height: 24,
  padding: "0 7px",
  fontSize: 11.5,
  lineHeight: 1,
  boxSizing: "border-box",
  color: t.labelSecondary,
  background: "var(--dsw-alias-bg-layer-3, var(--dsw-alias-bg-layer-2))",
  border: `0.5px solid ${t.borderL1}`,
  borderRadius: 7,
  cursor: "pointer",
};
const scheduleChipActive: React.CSSProperties = {
  background: t.primaryFill,
  color: t.onPrimary,
  borderColor: "transparent",
  fontWeight: 600,
};
const scheduleMeta: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
  fontSize: 11.5,
  color: t.labelTertiary,
  flex: "1 1 160px",
  minWidth: 0,
};
