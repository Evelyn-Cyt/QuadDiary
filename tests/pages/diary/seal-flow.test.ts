/**
 * 封存仪式编排测试 [SPEC S-06 / §4.3-(3) / R-03 / R-07 / P-03 / A2-06~A2-09]
 * 时序契约：preparing（等待队列清空）→ calling（diary-seal）→ 成功：轻震动 → 盖章 250ms →
 * 停顿 300ms → 合书 300ms → redirectTo 回封面；自盖章起 850ms 全屏交互锁；
 * 2001/其他失败：解除 loading、Toast、停留主视图、不播放动效
 */
import {
  CLOSE_MS,
  PAUSE_MS,
  SEAL_LOCK_MS,
  STAMP_MS,
  createSealFlow,
  SealPhase
} from '../../../miniprogram/pages/diary/seal-flow'
import { CloudResponse, DiarySealResult } from '../../../miniprogram/utils/cloud'
import { flushMicrotasks } from '../../helpers/test-utils'

const DATE = '2026-12-25'

function okSeal(): CloudResponse<DiarySealResult> {
  return { errCode: 0, errMsg: 'ok', data: { date: DATE, sealed: true } }
}

describe('P-03 动效时长常量契约', () => {
  test('盖章 250ms / 停顿 300ms / 合书 300ms / 交互锁 850ms', () => {
    expect(STAMP_MS).toBe(250)
    expect(PAUSE_MS).toBe(300)
    expect(CLOSE_MS).toBe(300)
    expect(SEAL_LOCK_MS).toBe(850)
  })
})

describe('封存成功序列（A2-07/A2-08）', () => {
  let phases: SealPhase[]
  let deps: {
    waitForSyncQueue: jest.Mock
    callSeal: jest.Mock
    vibrate: jest.Mock
    onPhase: jest.Mock
    showToast: jest.Mock
    redirectHome: jest.Mock
  }

  beforeEach(() => {
    jest.useFakeTimers()
    phases = []
    deps = {
      waitForSyncQueue: jest.fn().mockResolvedValue(undefined),
      callSeal: jest.fn().mockResolvedValue(okSeal()),
      vibrate: jest.fn(),
      onPhase: jest.fn((p: SealPhase) => phases.push(p)),
      showToast: jest.fn(),
      redirectHome: jest.fn()
    }
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  function create() {
    return createSealFlow(deps)
  }

  test('成功序列：preparing → calling → 震动+盖章 → +250ms 停顿 → +300ms 合书 → +300ms redirect → done', async () => {
    const flow = create()
    flow.start()
    await flushMicrotasks(8)
    expect(phases).toEqual(['preparing', 'calling', 'stamped'])
    expect(deps.vibrate).toHaveBeenCalledTimes(1)
    expect(deps.redirectHome).not.toHaveBeenCalled()

    jest.advanceTimersByTime(STAMP_MS)
    await flushMicrotasks(4)
    expect(phases).toEqual(['preparing', 'calling', 'stamped', 'paused'])

    jest.advanceTimersByTime(PAUSE_MS)
    await flushMicrotasks(4)
    expect(phases).toEqual(['preparing', 'calling', 'stamped', 'paused', 'closing'])
    expect(deps.redirectHome).not.toHaveBeenCalled()

    jest.advanceTimersByTime(CLOSE_MS)
    await flushMicrotasks(4)
    expect(phases).toEqual(['preparing', 'calling', 'stamped', 'paused', 'closing', 'done'])
    expect(deps.redirectHome).toHaveBeenCalledTimes(1)
    expect(deps.showToast).not.toHaveBeenCalled()
    expect(flow.getPhase()).toBe('done')
  })

  test('盖章起 850ms 内 redirect 不触发（A2-08 全屏交互锁时间窗）', async () => {
    const flow = create()
    flow.start()
    await flushMicrotasks(8)
    // 分段推进（250 盖章 + 300 停顿 + 300 合书），避免一步跨越多个定时器到期点
    jest.advanceTimersByTime(STAMP_MS)
    await flushMicrotasks(4)
    jest.advanceTimersByTime(PAUSE_MS)
    await flushMicrotasks(4)
    jest.advanceTimersByTime(CLOSE_MS - 1)
    await flushMicrotasks(4)
    expect(deps.redirectHome).not.toHaveBeenCalled()
    jest.advanceTimersByTime(1)
    await flushMicrotasks(4)
    expect(deps.redirectHome).toHaveBeenCalledTimes(1)
  })

  test('防竞态：waitForSyncQueue 完成前不调用 diary-seal（R-07 封存前等待队列清空）', async () => {
    let resolveQueue!: () => void
    deps.waitForSyncQueue.mockReturnValue(
      new Promise<void>(resolve => {
        resolveQueue = resolve
      })
    )
    const flow = create()
    flow.start()
    await flushMicrotasks(8)
    expect(phases).toEqual(['preparing'])
    expect(deps.callSeal).not.toHaveBeenCalled()
    resolveQueue()
    await flushMicrotasks(8)
    expect(deps.callSeal).toHaveBeenCalledTimes(1)
  })
})

describe('封存失败处置（A2-06/A2-07：2001 解除 loading 不播动效；防重入）', () => {
  function makeDeps(overrides: Partial<Record<string, any>> = {}) {
    return {
      waitForSyncQueue: jest.fn().mockResolvedValue(undefined),
      callSeal: jest.fn(),
      vibrate: jest.fn(),
      onPhase: jest.fn(),
      showToast: jest.fn(),
      redirectHome: jest.fn(),
      ...overrides
    }
  }

  beforeEach(() => {
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  test('2001：Toast 云端 errMsg、不震动不播动效不跳转、停留主视图（failed）', async () => {
    const deps = makeDeps({
      callSeal: jest.fn().mockResolvedValue({
        errCode: 2001,
        errMsg: '当日内容包含敏感信息，请检查修改后再封存',
        data: null
      })
    })
    const flow = createSealFlow(deps as any)
    flow.start()
    await flushMicrotasks(8)
    expect(deps.onPhase).toHaveBeenLastCalledWith('failed')
    expect(deps.showToast).toHaveBeenCalledWith('当日内容包含敏感信息，请检查修改后再封存')
    expect(deps.vibrate).not.toHaveBeenCalled()
    expect(deps.redirectHome).not.toHaveBeenCalled()
    expect(flow.getPhase()).toBe('failed')
    jest.advanceTimersByTime(2000)
    expect(deps.redirectHome).not.toHaveBeenCalled()
  })

  test('3001/2002/5001：同样 failed 处置并 Toast errMsg', async () => {
    for (const [errCode, errMsg] of [
      [3001, '先随便写一点再封存吧～'],
      [2002, '网络异常，请稍后重试'],
      [5001, '保存失败，请稍后重试']
    ] as const) {
      const deps = makeDeps({
        callSeal: jest.fn().mockResolvedValue({ errCode, errMsg, data: null })
      })
      const flow = createSealFlow(deps as any)
      flow.start()
      await flushMicrotasks(8)
      expect(deps.onPhase).toHaveBeenLastCalledWith('failed')
      expect(deps.showToast).toHaveBeenCalledWith(errMsg)
      expect(deps.redirectHome).not.toHaveBeenCalled()
      expect(flow.getPhase()).toBe('failed')
    }
  })

  test('running 期间重复 start 被忽略（A2-07 loading 防连点）', async () => {
    let resolveSeal!: (v: CloudResponse<DiarySealResult>) => void
    const deps = makeDeps({
      callSeal: jest.fn(
        () =>
          new Promise<CloudResponse<DiarySealResult>>(resolve => {
            resolveSeal = resolve
          })
      )
    })
    const flow = createSealFlow(deps as any)
    flow.start()
    await flushMicrotasks(8)
    expect(flow.isSealing()).toBe(true)
    flow.start()
    flow.start()
    resolveSeal(okSeal())
    await flushMicrotasks(8)
    expect(deps.callSeal).toHaveBeenCalledTimes(1)
    jest.advanceTimersByTime(STAMP_MS)
    await flushMicrotasks(4)
    jest.advanceTimersByTime(PAUSE_MS)
    await flushMicrotasks(4)
    jest.advanceTimersByTime(CLOSE_MS)
    await flushMicrotasks(4)
    expect(deps.redirectHome).toHaveBeenCalledTimes(1)
    expect(flow.isSealing()).toBe(false)
  })

  test('done/failed 终态后可再次发起（防重入锁已释放）', async () => {
    const deps = makeDeps({
      callSeal: jest
        .fn()
        .mockResolvedValueOnce(okSeal())
        .mockResolvedValueOnce({ errCode: 0, errMsg: 'ok', data: { date: DATE, sealed: true } })
    })
    const flow = createSealFlow(deps as any)
    flow.start()
    await flushMicrotasks(8)
    jest.advanceTimersByTime(STAMP_MS)
    await flushMicrotasks(4)
    jest.advanceTimersByTime(PAUSE_MS)
    await flushMicrotasks(4)
    jest.advanceTimersByTime(CLOSE_MS)
    await flushMicrotasks(4)
    expect(flow.getPhase()).toBe('done')
    expect(flow.isSealing()).toBe(false)
    // 再次发起（例如 redirect 后页面重建的场景由新 flow 承载；此处验证锁释放语义）
    flow.start()
    await flushMicrotasks(8)
    expect(deps.callSeal).toHaveBeenCalledTimes(2)
  })

  test('waitForSyncQueue 抛异常 → failed，不调 diary-seal（防御）', async () => {
    const deps = makeDeps({
      waitForSyncQueue: jest.fn().mockRejectedValue(new Error('queue error'))
    })
    const flow = createSealFlow(deps as any)
    flow.start()
    await flushMicrotasks(8)
    expect(deps.callSeal).not.toHaveBeenCalled()
    expect(deps.onPhase).toHaveBeenLastCalledWith('failed')
    expect(flow.isSealing()).toBe(false)
  })
})
