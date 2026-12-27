/**
 * 草稿服务 M06 / utils/draft.ts [SPEC DL-02 / §5.3 / §6.8 / S-05 / R-06 / R-07]
 *
 * 职责契约（§6.8，语义不可变更）：
 * - 防抖暂存：1 秒防抖写入 Storage（synced: false），防抖期内再输入重新计时（P-05）
 * - 立即落盘 flush：退出编辑器 / 点击封存 / 切后台（onHide）时调用
 * - 同步触发：同 (bookId, date) FIFO 串行队列；发起时记录 updatedAt 快照置"保存中…"，
 *   成功后仅当 Storage 中草稿 updatedAt 仍等于快照才清除并置"已保存"（否则保留新草稿待下一轮）
 * - 未同步扫描：扫描本机全部 synced:false 且未被 2001 标记 risky 的草稿（跨日期、跨象限）
 * - 单飞补传：App.onShow 专用入口，单飞锁防重入，按同日串行补传，全程静默不阻塞 UI
 * - 草稿回显与合并：单象限回显 + 单日 4 象限合并视图 + hasRiskyDraft 检测
 *
 * 草稿状态机：输入中 →(1s 防抖到期) 已暂存本地(synced=false) →(触发同步) 保存中 →
 *   (成功) 已保存并清除草稿 / (失败) 保留 synced=false 等待补传 / (命中 2001) 标记 risky
 *   暂离补传，用户重新编辑后回到待同步
 */
import { callDiarySave } from './cloud'
import { QUADRANT_COUNT } from './constants'

export type SyncState = 'local' | 'saving' | 'saved'

export interface DraftEntry {
  content: string
  updatedAt: number
  synced: boolean
  risky: boolean
}

export interface DraftRef {
  bookId: string
  date: string
  index: number
}

export type SyncOutcome = 'saved' | 'kept' | 'risky' | 'skipped'

export interface MergedQuadrant {
  content: string
  risky: boolean
  hasDraft: boolean
}

const DEBOUNCE_MS = 1000
const DRAFT_KEY_RE = /^draft_(.+)_((?:\d{4})-(?:\d{2})-(?:\d{2}))_(\d)$/

type SyncListener = (ref: DraftRef & { state: SyncState }) => void
let syncListener: SyncListener | null = null

/** 注册同步状态监听（M03 编辑器三态上报用；传 null 注销） */
export function setSyncStateListener(listener: SyncListener | null): void {
  syncListener = listener
}

function emit(ref: DraftRef, state: SyncState): void {
  try {
    if (syncListener) syncListener({ ...ref, state })
  } catch (e) {
    // 监听器异常不影响草稿链路
  }
}

/** diary-save 成功结果负载（M02 主视图以响应 hasContent/sealed 刷新印章与按钮态，§4.3-(2)） */
export interface DiarySaveResultPayload {
  bookId: string
  date: string
  index: number
  /** 同步发起时的草稿内容：快照一致即云端现值；kept 时云端为旧值、渲染由本地新草稿覆盖 */
  content: string
  hasContent: boolean
  sealed: boolean
}

type SaveResultListener = (payload: DiarySaveResultPayload) => void
let saveResultListener: SaveResultListener | null = null

/** 注册 diary-save 成功结果监听（M02 用；传 null 注销） */
export function setSaveResultListener(listener: SaveResultListener | null): void {
  saveResultListener = listener
}

function emitSaveResult(
  ref: DraftRef,
  result: { hasContent: boolean; sealed: boolean },
  content: string
): void {
  try {
    if (saveResultListener) {
      saveResultListener({ bookId: ref.bookId, date: ref.date, index: ref.index, content, ...result })
    }
  } catch (e) {
    // 监听器异常不影响保存链路
  }
}

export function draftKey(bookId: string, date: string, index: number): string {
  return `draft_${bookId}_${date}_${index}`
}

function parseKey(key: string): DraftRef | null {
  const m = DRAFT_KEY_RE.exec(key)
  if (!m) return null
  return { bookId: m[1], date: m[2], index: Number(m[3]) }
}

function readEntry(key: string): DraftEntry | null {
  try {
    const v = wx.getStorageSync(key)
    if (!v || typeof v !== 'object') return null
    const entry = v as DraftEntry
    if (typeof entry.content !== 'string' || typeof entry.updatedAt !== 'number') return null
    return entry
  } catch (e) {
    return null
  }
}

/** 写入草稿：synced:false；重新编辑（新输入）重置 risky:false（§5.3） */
function writeEntry(ref: DraftRef, content: string): DraftEntry {
  const entry: DraftEntry = {
    content,
    updatedAt: Date.now(),
    synced: false,
    risky: false
  }
  try {
    wx.setStorageSync(draftKey(ref.bookId, ref.date, ref.index), entry)
  } catch (e) {
    // 存储失败极罕见；状态仍由内存 pending 维持，退出时会再次尝试 flush
  }
  emit(ref, 'local')
  return entry
}

interface PendingInput {
  content: string
  timer: ReturnType<typeof setTimeout>
}

const pendingInputs = new Map<string, PendingInput>()

/** 防抖暂存：启动/重置 1 秒防抖，到期写入 Storage（synced:false）（P-05） */
export function stageDraft(bookId: string, date: string, index: number, content: string): void {
  const key = draftKey(bookId, date, index)
  const prev = pendingInputs.get(key)
  if (prev) clearTimeout(prev.timer)
  const timer = setTimeout(() => {
    pendingInputs.delete(key)
    writeEntry({ bookId, date, index }, content)
  }, DEBOUNCE_MS)
  pendingInputs.set(key, { content, timer })
}

/** 立即落盘（flush）：跳过防抖立即写入 Storage；无待写内容时不产生写入 */
export function flushDraft(bookId: string, date: string, index: number): DraftEntry | null {
  const key = draftKey(bookId, date, index)
  const pending = pendingInputs.get(key)
  if (!pending) return readEntry(key)
  clearTimeout(pending.timer)
  pendingInputs.delete(key)
  return writeEntry({ bookId, date, index }, pending.content)
}

/** 单象限草稿回显（供 M03 编辑器：本地草稿优先于云端内容展示） */
export function getDraft(bookId: string, date: string, index: number): DraftEntry | null {
  return readEntry(draftKey(bookId, date, index))
}

/** 当日 risky 草稿检测（供 M02 封存前置拦截；M2 接线） */
export function hasRiskyDraft(bookId: string, date: string): boolean {
  for (let i = 0; i < QUADRANT_COUNT; i++) {
    const entry = getDraft(bookId, date, i)
    if (entry && entry.risky === true) return true
  }
  return false
}

/**
 * 单日 4 象限合并视图（供 M02 主视图渲染，M2 接线）：
 * 本地未同步草稿优先于云端内容（保证弱网不丢字）；risky 标记透出供敏感角标
 */
export function getMergedQuadrants(bookId: string, date: string, cloudContents?: string[]): MergedQuadrant[] {
  const result: MergedQuadrant[] = []
  for (let i = 0; i < QUADRANT_COUNT; i++) {
    const cloudContent =
      Array.isArray(cloudContents) && typeof cloudContents[i] === 'string' ? cloudContents[i] : ''
    const draft = getDraft(bookId, date, i)
    if (draft) {
      result.push({ content: draft.content, risky: draft.risky === true, hasDraft: true })
    } else {
      result.push({ content: cloudContent, risky: false, hasDraft: false })
    }
  }
  return result
}

/** 未同步扫描：全部 synced:false 且未标记 risky 的草稿（跨日期、跨象限） */
export function scanUnsynced(): Array<DraftRef & { entry: DraftEntry }> {
  let keys: string[] = []
  try {
    const info = wx.getStorageInfoSync()
    keys = ((info && info.keys) || []) as string[]
  } catch (e) {
    keys = []
  }
  const out: Array<DraftRef & { entry: DraftEntry }> = []
  for (const key of keys) {
    if (!key.startsWith('draft_')) continue
    const ref = parseKey(key)
    if (!ref) continue
    const entry = readEntry(key)
    if (entry && entry.synced === false && entry.risky !== true) {
      out.push({ bookId: ref.bookId, date: ref.date, index: ref.index, entry })
    }
  }
  return out
}

// ---- 同 (bookId, date) FIFO 串行队列（R-07） ----

const dayQueues = new Map<string, Promise<void>>()

function enqueueTask<T>(dayKey: string, task: () => Promise<T>): Promise<T> {
  const tail = dayQueues.get(dayKey) ?? Promise.resolve()
  const run = tail.then(task, task)
  dayQueues.set(
    dayKey,
    run.then(
      () => undefined,
      () => undefined
    )
  )
  return run
}

/**
 * 同步单个象限草稿（进入同日串行队列）：
 * - skipped：无草稿 / 已同步 / risky（2001 后跳过静默补传）
 * - saved：成功且 updatedAt 快照一致 → 清除草稿
 * - kept：在途期间有新输入（快照不一致）或 2002/5001 失败 → 保留待下一轮
 * - risky：命中 2001 → 标记 risky:true，内容保留，退出补传范围
 */
export function syncDraft(bookId: string, date: string, index: number): Promise<SyncOutcome> {
  return enqueueTask(`${bookId}_${date}`, async () => {
    const key = draftKey(bookId, date, index)
    const entry = readEntry(key)
    if (!entry || entry.synced === true || entry.risky === true) return 'skipped'
    const snapshot = entry.updatedAt
    emit({ bookId, date, index }, 'saving')
    const res = await callDiarySave({ bookId, date, quadrantIndex: index, content: entry.content })
    if (res.errCode === 0) {
      if (res.data) {
        emitSaveResult(
          { bookId, date, index },
          { hasContent: res.data.hasContent, sealed: res.data.sealed },
          entry.content
        )
      }
      const cur = readEntry(key)
      if (cur && cur.updatedAt === snapshot) {
        try {
          wx.removeStorageSync(key)
        } catch (e) {
          // 清除失败无碍：下次同步 skipped 前快照不变即可
        }
        emit({ bookId, date, index }, 'saved')
        return 'saved'
      }
      // 快照不一致：在途期间有新输入，保留新草稿待下一轮同步
      emit({ bookId, date, index }, 'local')
      return 'kept'
    }
    if (res.errCode === 2001) {
      const cur = readEntry(key)
      if (cur) {
        try {
          wx.setStorageSync(key, { ...cur, risky: true })
        } catch (e) {
          // 标记失败时草稿仍保留，仅可能重复一次检测，不影响数据正确性
        }
      }
      emit({ bookId, date, index }, 'local')
      return 'risky'
    }
    // 2002 / 5001 / 其他：保留 synced:false 等待补传
    emit({ bookId, date, index }, 'local')
    return 'kept'
  })
}

/** flush 后立即进入同日串行队列同步（退出编辑器 / 封存前使用） */
export function flushAndSyncDraft(bookId: string, date: string, index: number): Promise<SyncOutcome> {
  flushDraft(bookId, date, index)
  return syncDraft(bookId, date, index)
}

/** 封存前置同步的 kept 重试上限（防极端竞态死循环；R-07 封存前须等待队列清空） */
const SEAL_SYNC_MAX_ROUNDS = 3

/**
 * 封存前置同步（S-06 防竞态 / R-07）：flush 当日全部象限防抖 → 未 synced 且非 risky 的
 * 当日草稿经同日串行队列同步并等待完成；快照不一致（kept）自动重试，最多 3 轮。
 * risky 草稿跳过（封存前置拦截由页面负责）；同步失败草稿保留后正常返回（不阻塞调用方）。
 */
export async function flushAndSyncDay(bookId: string, date: string): Promise<void> {
  for (let round = 0; round < SEAL_SYNC_MAX_ROUNDS; round++) {
    let unsyncedRemain = false
    for (let i = 0; i < QUADRANT_COUNT; i++) {
      flushDraft(bookId, date, i)
      const entry = getDraft(bookId, date, i)
      if (entry && entry.synced === false && entry.risky !== true) {
        await syncDraft(bookId, date, i)
        const after = getDraft(bookId, date, i)
        if (after && after.synced === false && after.risky !== true) {
          unsyncedRemain = true
        }
      }
    }
    if (!unsyncedRemain) return
  }
}

// ---- App.onShow 单飞补传（R-06 / A1-08） ----

let backfillRunning = false

/**
 * App.onShow 专用入口：单飞锁防重入；扫描 synced:false 且未 risky 的草稿，
 * 按同日串行补传；成功清除、失败保留；命中 2001 标记 risky 退出补传范围；
 * 全程静默、不阻塞 UI、不抛异常。
 */
export function onAppShowBackfill(): void {
  if (backfillRunning) return
  const tasks = scanUnsynced()
  if (tasks.length === 0) return
  const groups = new Map<string, DraftRef[]>()
  for (const t of tasks) {
    const dayKey = `${t.bookId}_${t.date}`
    const arr = groups.get(dayKey)
    const ref: DraftRef = { bookId: t.bookId, date: t.date, index: t.index }
    if (arr) arr.push(ref)
    else groups.set(dayKey, [ref])
  }
  backfillRunning = true
  void (async () => {
    try {
      for (const refs of groups.values()) {
        for (const ref of refs) {
          try {
            await syncDraft(ref.bookId, ref.date, ref.index)
          } catch (e) {
            // 单个草稿补传异常静默吞掉，保留草稿待下一轮
          }
        }
      }
    } finally {
      backfillRunning = false
    }
  })()
}
