import { describe, expect, it } from 'vitest'
import { boardWorkspaceOptions, filterNotesByWorkspace, partitionNotes } from '../packages/plugin-notes/src/client/core/board-filter.ts'
import { workspaceSelectOptions } from '../packages/plugin-notes/src/client/core/workspace-path.ts'
import { noteRecordSchema } from '../packages/plugin-notes/src/domain.ts'

const current = 'D:\\current\\project'
const former = 'D:\\former\\project'

function note(id: string, extra: Record<string, unknown> = {}) {
  return noteRecordSchema.parse({
    id, title: id, text: '', color: 'yellow', origin: 'user',
    pinned: false, archived: false, createdAt: 1, updatedAt: 1, ...extra,
  })
}

describe('便签工作区筛选', () => {
  const plain = note('plain', { workspace: former })
  const unlinked = note('unlinked')
  const archived = note('archived', { archived: true, workspace: former })
  const schedule = { enabled: true, mode: 'daily', time: '09:00', nextAt: 1_800_000_000_000 }
  const legacyTask = note('legacy-task', { workspace: former, lane: { status: 'todo', sessionId: 'old-session' }, schedule })
  const notes = [plain, unlinked, archived, legacyTask, note('other', { workspace: current })]

  it('按路径筛选普通和任务便签，并对活动区和归档区一致生效', () => {
    expect(partitionNotes(filterNotesByWorkspace(notes, former))).toEqual({
      active: [plain, legacyTask], archived: [archived],
    })
    expect(filterNotesByWorkspace(notes, '')).toEqual([unlinked])
    expect(filterNotesByWorkspace(notes, undefined)).toEqual(notes)
  })

  it('保留候选列表之外的旧工作区，不改动旧日程或会话绑定', () => {
    expect(workspaceSelectOptions([current], legacyTask.workspace ?? '')).toContainEqual({ path: former, label: 'former/project' })
    expect(boardWorkspaceOptions(notes, [current], undefined)).toEqual([
      { path: current, label: 'current/project' }, { path: former, label: 'former/project' },
    ])
    expect(legacyTask).toMatchObject({ workspace: former, lane: { sessionId: 'old-session' }, schedule })
  })

  it('筛选结果为空时仍能显示已选的工作区', () => {
    expect(filterNotesByWorkspace([unlinked], former)).toEqual([])
    expect(boardWorkspaceOptions([unlinked], [], former)).toEqual([{ path: former, label: 'project' }])
  })
})
