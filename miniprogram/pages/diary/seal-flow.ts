/**
 * 封存仪式编排（M02/D6）[SPEC S-06 / §4.3-(3) / R-03 / R-07 / P-03 / A2-07 / A2-08]
 *
 * 状态机：idle → preparing（按钮 loading，等待当日同步队列清空）→ calling（diary-seal）→
 *   成功：stamped（轻震动+盖章 250ms，自此刻起 850ms 全屏交互锁）→ paused（停顿 300ms）→
 *         closing（合书 300ms）→ redirectHome（wx.redirectTo 回封面）→ done
 *   失败（2001/3001/2002/5001）：failed（解除 loading、Toast 云端 errMsg、停留主视图、不播动效）
 *
 * 前置拦截（全空置灰提示、risky 草稿阻断）由页面在调用 start 前完成（A2-06，见 view-model/draft）。
 * 防重入：running 锁防连点；终态（done/failed）后锁释放。
 */
import { CloudResponse, DiarySealResult } from '../../utils/cloud'

export const STAMP_MS = 250
export const PAUSE_MS = 300
export const CLOSE_MS = 300
/** 封存仪式交互锁总时长 = 250 + 300 + 300（P-03：自盖章起全屏锁定点击与滑动） */
export const SEAL_LOCK_MS = STAMP_MS + PAUSE_MS + CLOSE_MS

export type SealPhase =
  | 'idle'
  | 'preparing'
  | 'calling'
  | 'stamped'
  | 'paused'
  | 'closing'
  | 'done'
  | 'failed'

export interface SealFlowDeps {
  /** 等待当日 diary-save 串行队列与未同步草稿全部完成（R-07 防竞态） */
  waitForSyncQueue: () => Promise<void>
  callSeal: () => Promise<CloudResponse<DiarySealResult>>
  /** 轻震动（wx.vibrateShort） */
  vibrate: () => void
  onPhase: (phase: SealPhase) => void
  showToast: (msg: string) => void
  /** 合书动画结束后回封面（wx.redirectTo，§6.10 单栈路由） */
  redirectHome: () => void
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

export function createSealFlow(deps: SealFlowDeps) {
  let running = false
  let phase: SealPhase = 'idle'

  async function run(): Promise<void> {
    try {
      phase = 'preparing'
      deps.onPhase(phase)
      await deps.waitForSyncQueue()

      phase = 'calling'
      deps.onPhase(phase)
      const res = await deps.callSeal()

      if (res.errCode === 0) {
        // 成功序列（§4.3-(3)）：轻震动 → 盖章 250ms → 停顿 300ms → 合书 300ms → 回封面
        deps.vibrate()
        phase = 'stamped'
        deps.onPhase(phase)
        await delay(STAMP_MS)

        phase = 'paused'
        deps.onPhase(phase)
        await delay(PAUSE_MS)

        phase = 'closing'
        deps.onPhase(phase)
        await delay(CLOSE_MS)

        deps.redirectHome()
        phase = 'done'
        deps.onPhase(phase)
        return
      }

      // 失败：解除 loading、Toast 云端 errMsg、停留主视图供排查、不播放封存动效（A2-07）
      phase = 'failed'
      deps.onPhase(phase)
      deps.showToast(res.errMsg)
    } catch (e) {
      phase = 'failed'
      deps.onPhase(phase)
      deps.showToast('网络异常，请稍后重试')
    } finally {
      running = false
    }
  }

  return {
    getPhase(): SealPhase {
      return phase
    },
    isSealing(): boolean {
      return running
    },
    /** 点击"今日封存"入口：running 期间重复调用被忽略（loading 防连点，A2-07） */
    start(): void {
      if (running) return
      running = true
      void run()
    }
  }
}
