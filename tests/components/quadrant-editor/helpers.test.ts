/**
 * 象限编辑器纯逻辑测试 [SPEC S-04 / §6.8 / §6.9 / A2-04 / A2-05]
 */
import {
  SYNC_STATE_LABELS,
  canCollapseGesture,
  clampInput,
  deriveEditorSyncState,
  formatCount
} from '../../../miniprogram/components/quadrant-editor/helpers'
import { SyncState } from '../../../miniprogram/utils/draft'

describe('顶部拖拽区下扫收起判定（S-04 / A2-05：deltaY ≥ 60px 且 |deltaY| > |deltaX|）', () => {
  test('向下轻扫 80px、横向 10px → 收起', () => {
    expect(canCollapseGesture(10, 80)).toBe(true)
  })

  test('阈值边界：deltaY = 60 恰好触发（≥ 口径）', () => {
    expect(canCollapseGesture(0, 60)).toBe(true)
  })

  test('deltaY = 59 未达阈值 → 不收起', () => {
    expect(canCollapseGesture(0, 59)).toBe(false)
  })

  test('|deltaY| > |deltaX| 不成立（横向大于纵向）→ 不收起', () => {
    expect(canCollapseGesture(90, 80)).toBe(false)
    expect(canCollapseGesture(60, 60)).toBe(false)
  })

  test('向上滑动（deltaY 为负）→ 不收起', () => {
    expect(canCollapseGesture(0, -80)).toBe(false)
    expect(canCollapseGesture(10, -200)).toBe(false)
  })
})

describe('500 字上限与计数（S-04 / A2-04）', () => {
  test('计数格式 x/500', () => {
    expect(formatCount(0)).toBe('0/500')
    expect(formatCount(123)).toBe('123/500')
    expect(formatCount(500)).toBe('500/500')
  })

  test('clampInput：≤500 保留原样，超出截断至 500（防御性，textarea maxlength 为主）', () => {
    expect(clampInput('')).toBe('')
    expect(clampInput('a'.repeat(500))).toBe('a'.repeat(500))
    expect(clampInput('a'.repeat(501))).toBe('a'.repeat(500))
    expect(clampInput('a'.repeat(600)).length).toBe(500)
  })
})

describe('同步状态三态映射（A2-04 逐字：已暂存本地 / 保存中… / 已保存）', () => {
  test('SYNC_STATE_LABELS 逐字固定', () => {
    expect(SYNC_STATE_LABELS.local).toBe('已暂存本地')
    expect(SYNC_STATE_LABELS.saving).toBe('保存中…')
    expect(SYNC_STATE_LABELS.saved).toBe('已保存')
  })

  test('deriveEditorSyncState：打开编辑器时的初始三态（§6.8 草稿状态机）', () => {
    // 无草稿（内容来自云端权威态）→ 已保存
    expect(deriveEditorSyncState(null)).toBe('已保存')
    expect(deriveEditorSyncState({ content: 'x', updatedAt: 1, synced: true, risky: false })).toBe('已保存')
    // 未同步草稿（含 risky 回显）→ 已暂存本地
    expect(
      deriveEditorSyncState({ content: 'y', updatedAt: 2, synced: false, risky: false })
    ).toBe('已暂存本地')
    expect(
      deriveEditorSyncState({ content: 'z', updatedAt: 3, synced: false, risky: true })
    ).toBe('已暂存本地')
  })

  test('三态标签可由 SyncState 直接索引（draft.ts 状态机对接）', () => {
    const states: SyncState[] = ['local', 'saving', 'saved']
    expect(states.map(s => SYNC_STATE_LABELS[s])).toEqual(['已暂存本地', '保存中…', '已保存'])
  })
})
