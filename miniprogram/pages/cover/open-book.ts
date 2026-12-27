/**
 * 开书动效编排（M01/D4）[SPEC S-01 / §2.1.2 / §6.10 / A2-01]
 * 状态机：idle →(点击) animating（CSS 3D rotateY 300ms，期间屏蔽重复点击）→
 *         navigating（动效完成后 wx.redirectTo 携"今日"语义进入 diary 页，页面栈深恒为 1）
 * 动画时长常量与 WXSS transition 保持一致（300ms，C-03/P-02）
 */
export const OPEN_BOOK_MS = 300

export type OpenBookPhase = 'idle' | 'animating' | 'navigating'

export interface OpenBookDeps {
  onPhaseChange: (phase: OpenBookPhase) => void
  redirect: () => void
}

export function createOpenBook(deps: OpenBookDeps) {
  let phase: OpenBookPhase = 'idle'
  return {
    getPhase(): OpenBookPhase {
      return phase
    },
    /** 点击封面入口：仅 idle 态响应，动画期间/导航中屏蔽重复点击（§2.1.2 防冲突设计） */
    request(): void {
      if (phase !== 'idle') return
      phase = 'animating'
      deps.onPhaseChange(phase)
      setTimeout(() => {
        phase = 'navigating'
        deps.onPhaseChange(phase)
        deps.redirect()
      }, OPEN_BOOK_MS)
    }
  }
}
