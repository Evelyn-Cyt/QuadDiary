/**
 * 草稿服务 utils/draft.ts 测试 [SPEC §6.8 / §5.3 / S-05 / A1-07 / A1-08]
 * 覆盖：1s 防抖、flush、synced/risky 状态机、updatedAt 快照安全清除、
 * 同日串行队列、App.onShow 单飞补传、合并视图与 risky 检测
 */
import * as draft from '../../miniprogram/utils/draft'
import {
  createWxStorageMock,
  flushMicrotasks,
  okDiarySaveResult,
  seedDraft
} from '../helpers/test-utils'

const D = '2026-12-25'
const K = (index: number, date = D) => `draft_default_${date}_${index}`

function store(): Map<string, any> {
  return (globalThis as any).wx.__store
}

describe('防抖暂存（P-05 / A1-07）', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    ;(globalThis as any).wx = {
      ...createWxStorageMock(),
      cloud: { callFunction: jest.fn(), init: jest.fn() }
    }
  })

  afterEach(() => {
    jest.useRealTimers()
    draft.setSyncStateListener(null)
  })

  test('停止输入 1 秒后写入 Storage 且 synced:false（A1-07）', () => {
    draft.stageDraft('default', D, 0, '今天散步了')
    expect(store().has(K(0))).toBe(false)
    jest.advanceTimersByTime(999)
    expect(store().has(K(0))).toBe(false)
    jest.advanceTimersByTime(1)
    expect(store().get(K(0))).toEqual({
      content: '今天散步了',
      updatedAt: expect.any(Number),
      synced: false,
      risky: false
    })
  })

  test('持续输入期间不落盘：防抖期内再次输入重新计时（A1-07）', () => {
    draft.stageDraft('default', D, 0, 'a')
    jest.advanceTimersByTime(600)
    draft.stageDraft('default', D, 0, 'ab')
    jest.advanceTimersByTime(600)
    expect(store().has(K(0))).toBe(false)
    jest.advanceTimersByTime(400)
    expect(store().get(K(0)).content).toBe('ab')
  })

  test('flush 立即落盘并取消防抖定时器', () => {
    draft.stageDraft('default', D, 0, 'hello')
    const entry = draft.flushDraft('default', D, 0)
    expect(entry?.content).toBe('hello')
    expect(entry?.synced).toBe(false)
    const updatedAt = store().get(K(0)).updatedAt
    jest.advanceTimersByTime(2000)
    expect(store().get(K(0)).updatedAt).toBe(updatedAt)
  })

  test('flush 无待写内容时不产生写入', () => {
    const entry = draft.flushDraft('default', D, 0)
    expect(entry).toBeNull()
    expect(store().size).toBe(0)
  })

  test('重新编辑重置 risky:false（§5.3：用户重新编辑该象限时重置）', () => {
    seedDraft(K(0), { content: 'bad', risky: true, updatedAt: 100 })
    draft.stageDraft('default', D, 0, 'fixed')
    jest.advanceTimersByTime(1000)
    const entry = store().get(K(0))
    expect(entry.content).toBe('fixed')
    expect(entry.risky).toBe(false)
    expect(entry.synced).toBe(false)
  })
})

describe('草稿回显与合并视图（§6.8 草稿回显与合并）', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    ;(globalThis as any).wx = {
      ...createWxStorageMock(),
      cloud: { callFunction: jest.fn(), init: jest.fn() }
    }
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  test('getDraft 提供单象限回显（本地草稿优先）', () => {
    seedDraft(K(2), { content: 'draft-2' })
    expect(draft.getDraft('default', D, 2)?.content).toBe('draft-2')
    expect(draft.getDraft('default', D, 3)).toBeNull()
  })

  test('getMergedQuadrants：云端与本地未同步草稿合并，本地优先（S-02）', () => {
    seedDraft(K(1), { content: 'draft-b' })
    seedDraft(K(2), { content: '', risky: true })
    const merged = draft.getMergedQuadrants('default', D, ['a', '', 'c', 'd'])
    expect(merged[0]).toEqual({ content: 'a', risky: false, hasDraft: false })
    expect(merged[1]).toEqual({ content: 'draft-b', risky: false, hasDraft: true })
    // 本地草稿即使为空（用户清空）也覆盖云端旧值，且 risky 标记透出（角标数据源）
    expect(merged[2]).toEqual({ content: '', risky: true, hasDraft: true })
    expect(merged[3]).toEqual({ content: 'd', risky: false, hasDraft: false })
  })

  test('getMergedQuadrants：云端缺省按全空处理', () => {
    seedDraft(K(0), { content: 'x' })
    const merged = draft.getMergedQuadrants('default', D)
    expect(merged[0]).toEqual({ content: 'x', risky: false, hasDraft: true })
    expect(merged[3]).toEqual({ content: '', risky: false, hasDraft: false })
  })

  test('hasRiskyDraft：当日存在 risky:true 草稿返回 true（封存前置拦截数据源）', () => {
    expect(draft.hasRiskyDraft('default', D)).toBe(false)
    seedDraft(K(2), { risky: true })
    expect(draft.hasRiskyDraft('default', D)).toBe(true)
  })
})

describe('未同步扫描（§6.8 未同步扫描）', () => {
  beforeEach(() => {
    ;(globalThis as any).wx = {
      ...createWxStorageMock(),
      cloud: { callFunction: jest.fn(), init: jest.fn() }
    }
  })

  test('跨日期、跨象限扫描 synced:false 且未 risky 的草稿', () => {
    seedDraft(K(0, '2026-12-24'), { content: 'p0' })
    seedDraft(K(1), { content: 'p1', synced: true })
    seedDraft(K(2), { content: 'p2', risky: true })
    seedDraft(K(3, '2026-12-26'), { content: 'p3' })
    store().set('cache_theme_key', 'pink')
    const list = draft.scanUnsynced()
    expect(
      list
        .map(r => `${r.date}_${r.index}`)
        .sort()
    ).toEqual(['2026-12-24_0', '2026-12-26_3'])
    expect(list[0].entry.content).toBe('p0')
  })
})

describe('同步触发与快照安全清除（§6.8 同步触发 / A1-08）', () => {
  let callFn: jest.Mock
  const states: Array<{ index: number; state: string }> = []

  beforeEach(() => {
    jest.useFakeTimers()
    callFn = jest.fn()
    ;(globalThis as any).wx = {
      ...createWxStorageMock(),
      cloud: { callFunction: callFn, init: jest.fn() }
    }
    states.length = 0
    draft.setSyncStateListener(ref => states.push({ index: ref.index, state: ref.state as any }))
  })

  afterEach(() => {
    jest.useRealTimers()
    draft.setSyncStateListener(null)
  })

  test('同步成功且快照一致 → 清除草稿并置"已保存"（状态机 saving→saved）', async () => {
    seedDraft(K(0), { content: 'hello', updatedAt: 500 })
    callFn.mockResolvedValue(okDiarySaveResult(D, 0, true, false))
    await expect(draft.syncDraft('default', D, 0)).resolves.toBe('saved')
    expect(store().has(K(0))).toBe(false)
    expect(callFn).toHaveBeenCalledWith({
      name: 'diary-save',
      data: { bookId: 'default', date: D, quadrantIndex: 0, content: 'hello' }
    })
    expect(states).toEqual([
      { index: 0, state: 'saving' },
      { index: 0, state: 'saved' }
    ])
  })

  test('在途保存期间继续输入：返回后新草稿不被误删（updatedAt 快照保护）', async () => {
    seedDraft(K(0), { content: 'v1', updatedAt: 500 })
    let resolvePending!: (v: any) => void
    callFn.mockReturnValue(
      new Promise(resolve => {
        resolvePending = resolve
      })
    )
    const p = draft.syncDraft('default', D, 0)
    // 先冲刷微任务让串行队列任务实际启动（记录 updatedAt=500 快照并发出 saving）
    await flushMicrotasks(8)
    expect(states).toEqual([{ index: 0, state: 'saving' }])
    // 在途期间用户继续输入（stage + flush 立即落盘，updatedAt 前移）
    draft.stageDraft('default', D, 0, 'v2')
    draft.flushDraft('default', D, 0)
    const cur = store().get(K(0))
    expect(cur.updatedAt).toBeGreaterThan(500)
    resolvePending(okDiarySaveResult(D, 0, true, false))
    await expect(p).resolves.toBe('kept')
    expect(store().get(K(0)).content).toBe('v2')
    expect(store().get(K(0)).synced).toBe(false)
    // 状态序列：saving（发起同步）→ local（flush 落盘）→ local（快照不一致保留新草稿）
    expect(states).toEqual([
      { index: 0, state: 'saving' },
      { index: 0, state: 'local' },
      { index: 0, state: 'local' }
    ])
  })

  test('命中 2001：草稿标记 risky:true 保留内容，退出静默补传范围（A1-04 / L-01）', async () => {
    seedDraft(K(0), { content: 'bad' })
    callFn.mockResolvedValue({
      result: { errCode: 2001, errMsg: '内容包含敏感信息，请修改后保存', data: null }
    })
    await expect(draft.syncDraft('default', D, 0)).resolves.toBe('risky')
    const entry = store().get(K(0))
    expect(entry.content).toBe('bad')
    expect(entry.risky).toBe(true)
    expect(entry.synced).toBe(false)
    // 后续补传不再重发该草稿
    draft.onAppShowBackfill()
    await flushMicrotasks()
    expect(callFn).toHaveBeenCalledTimes(1)
  })

  test('2002 / 5001：草稿保留 synced:false 等待补传（§5.3）', async () => {
    seedDraft(K(0), { content: 'x' })
    callFn.mockResolvedValue({
      result: { errCode: 2002, errMsg: '网络异常，请稍后重试', data: null }
    })
    await expect(draft.syncDraft('default', D, 0)).resolves.toBe('kept')
    expect(store().get(K(0)).synced).toBe(false)

    seedDraft(K(1), { content: 'y' })
    callFn.mockResolvedValue({
      result: { errCode: 5001, errMsg: '保存失败，请稍后重试', data: null }
    })
    await expect(draft.syncDraft('default', D, 1)).resolves.toBe('kept')
    expect(store().get(K(1)).synced).toBe(false)
  })

  test('已同步（synced:true）与 risky 草稿跳过同步', async () => {
    seedDraft(K(0), { content: 'x', synced: true })
    seedDraft(K(1), { content: 'y', risky: true })
    await expect(draft.syncDraft('default', D, 0)).resolves.toBe('skipped')
    await expect(draft.syncDraft('default', D, 1)).resolves.toBe('skipped')
    expect(callFn).not.toHaveBeenCalled()
  })

  test('空内容草稿也参与同步（清空联动 R-02 的前置数据）', async () => {
    seedDraft(K(0), { content: '' })
    callFn.mockResolvedValue(okDiarySaveResult(D, 0, false, false))
    await expect(draft.syncDraft('default', D, 0)).resolves.toBe('saved')
    expect(callFn).toHaveBeenCalledWith({
      name: 'diary-save',
      data: { bookId: 'default', date: D, quadrantIndex: 0, content: '' }
    })
  })
})

describe('同日串行队列（R-07 / A1-05）', () => {
  let callFn: jest.Mock

  beforeEach(() => {
    jest.useFakeTimers()
    callFn = jest.fn()
    ;(globalThis as any).wx = {
      ...createWxStorageMock(),
      cloud: { callFunction: callFn, init: jest.fn() }
    }
  })

  afterEach(() => {
    jest.useRealTimers()
    draft.setSyncStateListener(null)
  })

  test('同一 (bookId, date) 的保存请求按 FIFO 串行执行', async () => {
    seedDraft(K(0), { content: 'q0' })
    seedDraft(K(1), { content: 'q1' })
    let resolveFirst!: (v: any) => void
    callFn.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveFirst = resolve
        })
    )
    callFn.mockImplementationOnce(() => Promise.resolve(okDiarySaveResult(D, 1, true, false)))

    const p0 = draft.syncDraft('default', D, 0)
    const p1 = draft.syncDraft('default', D, 1)
    await flushMicrotasks(6)
    // 第一条在途时第二条尚未发出
    expect(callFn).toHaveBeenCalledTimes(1)
    expect(callFn.mock.calls[0][0].data.quadrantIndex).toBe(0)
    resolveFirst(okDiarySaveResult(D, 0, true, false))
    await Promise.all([p0, p1])
    expect(callFn).toHaveBeenCalledTimes(2)
    expect(callFn.mock.calls[1][0].data.quadrantIndex).toBe(1)
  })

  test('不同日期之间不互相阻塞', async () => {
    seedDraft(K(0, '2026-12-24'), { content: 'a' })
    seedDraft(K(0, D), { content: 'b' })
    callFn.mockResolvedValue(okDiarySaveResult(D, 0, true, false))
    await Promise.all([
      draft.syncDraft('default', '2026-12-24', 0),
      draft.syncDraft('default', D, 0)
    ])
    expect(callFn).toHaveBeenCalledTimes(2)
  })

  test('前序请求失败不阻塞后续请求', async () => {
    seedDraft(K(0), { content: 'a' })
    seedDraft(K(1), { content: 'b' })
    callFn.mockImplementationOnce(() =>
      Promise.resolve({ result: { errCode: 2002, errMsg: '网络异常，请稍后重试', data: null } })
    )
    callFn.mockImplementationOnce(() => Promise.resolve(okDiarySaveResult(D, 1, true, false)))
    await expect(draft.syncDraft('default', D, 0)).resolves.toBe('kept')
    await expect(draft.syncDraft('default', D, 1)).resolves.toBe('saved')
    expect(callFn).toHaveBeenCalledTimes(2)
  })
})

describe('封存前置同步 flushAndSyncDay（R-03/R-07：封存前等待队列清空）', () => {
  let callFn: jest.Mock

  beforeEach(() => {
    jest.useFakeTimers()
    callFn = jest.fn()
    ;(globalThis as any).wx = {
      ...createWxStorageMock(),
      cloud: { callFunction: callFn, init: jest.fn() }
    }
  })

  afterEach(() => {
    jest.useRealTimers()
    draft.setSyncStateListener(null)
    draft.setSaveResultListener(null)
  })

  test('当日无草稿时不发起任何请求', async () => {
    await draft.flushAndSyncDay('default', D)
    expect(callFn).not.toHaveBeenCalled()
  })

  test('flush 在途防抖 + 同步全部未同步草稿，完成后当日草稿全部清除', async () => {
    draft.stageDraft('default', D, 0, 'pending-0')
    draft.stageDraft('default', D, 1, 'pending-1')
    seedDraft(K(2), { content: 'stored-2' })
    seedDraft(K(3), { content: 'stored-3' })
    callFn.mockResolvedValue(okDiarySaveResult(D, 0, true, false))
    await draft.flushAndSyncDay('default', D)
    expect(callFn).toHaveBeenCalledTimes(4)
    expect(
      [0, 1, 2, 3].map(i => callFn.mock.calls[i][0].data.quadrantIndex).sort()
    ).toEqual([0, 1, 2, 3])
    expect(store().has(K(0))).toBe(false)
    expect(store().has(K(1))).toBe(false)
    expect(store().has(K(2))).toBe(false)
    expect(store().has(K(3))).toBe(false)
  })

  test('risky 草稿跳过同步（封存前置拦截由页面负责，此处不重发违规草稿）', async () => {
    seedDraft(K(0), { content: 'bad', risky: true })
    seedDraft(K(1), { content: 'ok' })
    callFn.mockResolvedValue(okDiarySaveResult(D, 1, true, false))
    await draft.flushAndSyncDay('default', D)
    expect(callFn).toHaveBeenCalledTimes(1)
    expect(callFn.mock.calls[0][0].data.quadrantIndex).toBe(1)
    expect(store().get(K(0)).risky).toBe(true)
  })

  test('首轮在途期间新输入导致快照不一致（kept）：自动第二轮重试直至清除', async () => {
    seedDraft(K(0), { content: 'v1', updatedAt: 500 })
    let resolvePending!: (v: any) => void
    callFn
      .mockImplementationOnce(
        () =>
          new Promise(resolve => {
            resolvePending = resolve
          })
      )
      .mockResolvedValue(okDiarySaveResult(D, 0, true, false))
    const p = draft.flushAndSyncDay('default', D)
    await flushMicrotasks(8)
    // 在途期间继续输入（快照保护触发 kept）
    draft.stageDraft('default', D, 0, 'v2')
    draft.flushDraft('default', D, 0)
    resolvePending(okDiarySaveResult(D, 0, true, false))
    await flushMicrotasks(8)
    expect(callFn).toHaveBeenCalledTimes(2)
    await p
    expect(store().has(K(0))).toBe(false)
  })

  test('持续失败（2002）时最多重试 3 轮后退出，草稿保留不死循环', async () => {
    seedDraft(K(0), { content: 'x' })
    callFn.mockResolvedValue({
      result: { errCode: 2002, errMsg: '网络异常，请稍后重试', data: null }
    })
    await draft.flushAndSyncDay('default', D)
    expect(callFn).toHaveBeenCalledTimes(3)
    expect(store().get(K(0)).synced).toBe(false)
  })
})

describe('diary-save 成功结果监听（M02 以响应 hasContent/sealed 刷新印章与按钮态）', () => {
  let callFn: jest.Mock
  const results: Array<{ index: number; content: string; hasContent: boolean; sealed: boolean }> = []

  beforeEach(() => {
    jest.useFakeTimers()
    callFn = jest.fn()
    ;(globalThis as any).wx = {
      ...createWxStorageMock(),
      cloud: { callFunction: callFn, init: jest.fn() }
    }
    results.length = 0
    draft.setSaveResultListener(p =>
      results.push({ index: p.index, content: p.content, hasContent: p.hasContent, sealed: p.sealed })
    )
  })

  afterEach(() => {
    jest.useRealTimers()
    draft.setSyncStateListener(null)
    draft.setSaveResultListener(null)
  })

  test('成功清除草稿时回调响应中的 hasContent 与 sealed 及发起时内容', async () => {
    seedDraft(K(0), { content: 'hello' })
    callFn.mockResolvedValue(okDiarySaveResult(D, 0, true, false))
    await draft.syncDraft('default', D, 0)
    expect(results).toEqual([{ index: 0, content: 'hello', hasContent: true, sealed: false }])
  })

  test('快照不一致（kept，云端已成功保存）时同样回调', async () => {
    seedDraft(K(0), { content: 'v1', updatedAt: 500 })
    let resolvePending!: (v: any) => void
    callFn.mockReturnValue(
      new Promise(resolve => {
        resolvePending = resolve
      })
    )
    const p = draft.syncDraft('default', D, 0)
    await flushMicrotasks(8)
    draft.stageDraft('default', D, 0, 'v2')
    draft.flushDraft('default', D, 0)
    resolvePending(okDiarySaveResult(D, 0, true, false))
    await expect(p).resolves.toBe('kept')
    expect(results).toEqual([{ index: 0, content: 'v1', hasContent: true, sealed: false }])
    expect(store().get(K(0)).content).toBe('v2')
  })

  test('2001 / 2002 失败时不回调', async () => {
    seedDraft(K(0), { content: 'bad' })
    callFn.mockResolvedValue({
      result: { errCode: 2001, errMsg: '内容包含敏感信息，请修改后保存', data: null }
    })
    await draft.syncDraft('default', D, 0)

    seedDraft(K(1), { content: 'x' })
    callFn.mockResolvedValue({
      result: { errCode: 2002, errMsg: '网络异常，请稍后重试', data: null }
    })
    await draft.syncDraft('default', D, 1)

    expect(results).toEqual([])
  })

  test('skipped（无草稿/已同步/risky）不回调', async () => {
    seedDraft(K(0), { content: 'x', synced: true })
    await draft.syncDraft('default', D, 0)
    expect(results).toEqual([])
  })

  test('监听器抛异常不影响同步链路', async () => {
    draft.setSaveResultListener(() => {
      throw new Error('listener error')
    })
    seedDraft(K(0), { content: 'hello' })
    callFn.mockResolvedValue(okDiarySaveResult(D, 0, true, false))
    await expect(draft.syncDraft('default', D, 0)).resolves.toBe('saved')
    expect(store().has(K(0))).toBe(false)
  })
})

describe('App.onShow 单飞补传（§6.8 单飞补传 / A1-08）', () => {
  let callFn: jest.Mock

  beforeEach(() => {
    jest.useFakeTimers()
    callFn = jest.fn()
    ;(globalThis as any).wx = {
      ...createWxStorageMock(),
      cloud: { callFunction: callFn, init: jest.fn() }
    }
  })

  afterEach(() => {
    jest.useRealTimers()
    draft.setSyncStateListener(null)
  })

  test('连续触发 onShow 仅出现一次补传请求（单飞锁）', async () => {
    seedDraft(K(0), { content: 'x' })
    let resolvePending!: (v: any) => void
    callFn.mockReturnValue(
      new Promise(resolve => {
        resolvePending = resolve
      })
    )
    draft.onAppShowBackfill()
    await flushMicrotasks(6)
    draft.onAppShowBackfill()
    draft.onAppShowBackfill()
    expect(callFn).toHaveBeenCalledTimes(1)
    resolvePending(okDiarySaveResult(D, 0, true, false))
    await flushMicrotasks()
    expect(store().has(K(0))).toBe(false)
    // 完成后无新增草稿 → 不再发起请求
    draft.onAppShowBackfill()
    await flushMicrotasks()
    expect(callFn).toHaveBeenCalledTimes(1)
  })

  test('补传完成后单飞锁释放，可处理新草稿', async () => {
    seedDraft(K(0), { content: 'x' })
    callFn.mockResolvedValue(okDiarySaveResult(D, 0, true, false))
    draft.onAppShowBackfill()
    await flushMicrotasks()
    expect(store().has(K(0))).toBe(false)
    seedDraft(K(1), { content: 'y' })
    draft.onAppShowBackfill()
    await flushMicrotasks()
    expect(callFn).toHaveBeenCalledTimes(2)
    expect(store().has(K(1))).toBe(false)
  })

  test('补传按同日串行执行多个象限草稿', async () => {
    seedDraft(K(0), { content: 'a' })
    seedDraft(K(1), { content: 'b' })
    const resolvers: Array<(v: any) => void> = []
    callFn.mockImplementation(
      () =>
        new Promise(resolve => {
          resolvers.push(resolve)
        })
    )
    draft.onAppShowBackfill()
    await flushMicrotasks(6)
    expect(callFn).toHaveBeenCalledTimes(1)
    resolvers[0](okDiarySaveResult(D, 0, true, false))
    await flushMicrotasks(6)
    expect(callFn).toHaveBeenCalledTimes(2)
    expect(callFn.mock.calls[1][0].data.quadrantIndex).toBe(1)
    resolvers[1](okDiarySaveResult(D, 1, true, false))
    await flushMicrotasks()
    expect(store().has(K(0))).toBe(false)
    expect(store().has(K(1))).toBe(false)
  })

  test('在途补传返回前继续输入：新草稿保留待下一轮（快照保护在补传链路生效）', async () => {
    seedDraft(K(0), { content: 'v1', updatedAt: 500 })
    let resolvePending!: (v: any) => void
    callFn.mockReturnValue(
      new Promise(resolve => {
        resolvePending = resolve
      })
    )
    draft.onAppShowBackfill()
    await flushMicrotasks(6)
    draft.stageDraft('default', D, 0, 'v2')
    draft.flushDraft('default', D, 0)
    resolvePending(okDiarySaveResult(D, 0, true, false))
    await flushMicrotasks()
    expect(store().get(K(0)).content).toBe('v2')
    expect(store().get(K(0)).synced).toBe(false)
  })

  test('补传仅处理未违规草稿（risky 草稿跳过）', async () => {
    seedDraft(K(0), { content: 'ok-draft' })
    seedDraft(K(1), { content: 'risky-draft', risky: true })
    callFn.mockResolvedValue(okDiarySaveResult(D, 0, true, false))
    draft.onAppShowBackfill()
    await flushMicrotasks()
    expect(callFn).toHaveBeenCalledTimes(1)
    expect(callFn.mock.calls[0][0].data.quadrantIndex).toBe(0)
    expect(store().get(K(1)).risky).toBe(true)
  })

  test('无未同步草稿时不发起任何请求', async () => {
    seedDraft(K(0), { content: 'x', synced: true })
    draft.onAppShowBackfill()
    await flushMicrotasks()
    expect(callFn).not.toHaveBeenCalled()
  })
})
