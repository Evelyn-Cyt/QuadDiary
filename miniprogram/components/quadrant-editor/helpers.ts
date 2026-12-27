/**
 * 象限编辑器纯逻辑（M03 内聚）[SPEC S-04 / §6.8 / A2-04 / A2-05]
 * 职责：顶部拖拽区下扫收起判定、500 字上限与计数、同步状态三态文案（逐字固定）。
 * 组件 WXML/事件胶水不在此文件。
 */
import { DraftEntry, SyncState } from '../../utils/draft'

/** 下扫收起阈值（S-04/N2 修订：deltaY ≥ 60px） */
export const SWIPE_THRESHOLD_PX = 60

/** 同步状态三态文案（A2-04 逐字固定，不得改写） */
export const SYNC_STATE_LABELS: Record<SyncState, string> = {
  local: '已暂存本地',
  saving: '保存中…',
  saved: '已保存'
}

/**
 * 顶部拖拽区下扫收起判定（A2-05）：deltaY ≥ 60px 且 |deltaY| > |deltaX|。
 * 起点位于顶部拖拽区由 WXML 事件绑定保证（正文区仅响应原生滚动，不触发收起）。
 */
export function canCollapseGesture(deltaX: number, deltaY: number): boolean {
  return deltaY >= SWIPE_THRESHOLD_PX && Math.abs(deltaY) > Math.abs(deltaX)
}

/** 实时计数文案 x/500（S-04） */
export function formatCount(len: number): string {
  return `${len}/500`
}

/** 输入防御性截断至 500 字（D-03；textarea maxlength 为主，此为兜底） */
export function clampInput(content: string, max = 500): string {
  return content.length > max ? content.slice(0, max) : content
}

/**
 * 打开编辑器时的初始三态（§6.8 草稿状态机）：
 * 本地存在未同步草稿（synced:false，含 risky 回显）→ 已暂存本地；
 * 无草稿（内容为云端权威态）→ 已保存。
 */
export function deriveEditorSyncState(entry: DraftEntry | null): string {
  return entry && entry.synced === false ? SYNC_STATE_LABELS.local : SYNC_STATE_LABELS.saved
}
