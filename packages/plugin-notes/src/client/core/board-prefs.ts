/**
 * 便签板 UI 偏好——需要**跨重启保留**的那几项（目前只有「纸卡墙隐藏任务便签」）。
 *
 * 与 board-store 的区别：board-store 是模块级内存态（跨挂载/跨开关保留，但刷新即回默认）；
 * 这里的开关要活得比进程久，落 localStorage，读写都做 try/catch（jsdom / 无 storage 环境静默降级）。
 *
 * 只做「原始值的存取 + 订阅」，语义判定（比如默认关闭）由调用方负责。
 */

const STORAGE_KEY = 'zzerx-notes.board-prefs';

/** 需要持久化的偏好字段；字段缺省即用各调用点的默认值。 */
export interface BoardPrefs {
  /** 纸卡墙是否隐藏「任务类型」便签（有 lane 的便签）。默认关闭（false = 显示任务）。 */
  readonly hideTaskNotes: boolean;
}

const DEFAULTS: BoardPrefs = {
  hideTaskNotes: false,
};

type Listener = () => void;
const listeners = new Set<Listener>();

/** 安全读 localStorage；任何异常 / 无 storage 都返回 undefined。 */
function safeRead(): Partial<BoardPrefs> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return {};
    return parsed as Partial<BoardPrefs>;
  } catch {
    return {};
  }
}

function safeWrite(prefs: BoardPrefs): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // 配额满 / 隐私模式：偏好丢一次不算错，内存态仍生效。
  }
}

/** 当前偏好（在缺省值上叠读取值）。 */
function current(): BoardPrefs {
  const stored = safeRead();
  return {
    hideTaskNotes:
      typeof stored.hideTaskNotes === 'boolean' ? stored.hideTaskNotes : DEFAULTS.hideTaskNotes,
  };
}

// 模块加载即读一次，作为内存快照；之后写路径同步更新。
let state: BoardPrefs = current();

function emit(): void {
  for (const listener of [...listeners]) listener();
}

export const boardPrefs = {
  get hideTaskNotes(): boolean {
    return state.hideTaskNotes;
  },
  setHideTaskNotes(next: boolean): void {
    if (state.hideTaskNotes === next) return;
    state = { ...state, hideTaskNotes: next };
    safeWrite(state);
    emit();
  },
  toggleHideTaskNotes(): void {
    boardPrefs.setHideTaskNotes(!state.hideTaskNotes);
  },
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

/** 仅供测试：重置内存态并清掉持久值。 */
export function __resetBoardPrefsForTest(): void {
  state = { ...DEFAULTS };
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}
