/**
 * L3 数据访问层测试 [SPEC §6.1 / §6.7 / C-09 / C-10 / O-02]
 * 云函数调用封装（超时 10s → 2002 语义）+ 3 类前端只读直查
 */
import { callDiarySave, callDiarySeal } from '../../miniprogram/utils/cloud'

describe('callDiarySeal（封存调用封装，§6.4）', () => {
  let callFunctionMock: jest.Mock

  beforeEach(() => {
    callFunctionMock = jest.fn()
    ;(globalThis as any).wx = { cloud: { callFunction: callFunctionMock, init: jest.fn() } }
  })

  test('透传 diary-seal 调用与统一包装响应', async () => {
    callFunctionMock.mockResolvedValue({
      result: { errCode: 0, errMsg: 'ok', data: { date: '2026-12-25', sealed: true } }
    })
    const res = await callDiarySeal({ bookId: 'default', date: '2026-12-25' })
    expect(callFunctionMock).toHaveBeenCalledWith({
      name: 'diary-seal',
      data: { bookId: 'default', date: '2026-12-25' }
    })
    expect(res).toEqual({
      errCode: 0,
      errMsg: 'ok',
      data: { date: '2026-12-25', sealed: true }
    })
  })

  test('调用失败（弱网 reject）→ 2002 同语义', async () => {
    callFunctionMock.mockRejectedValue(new Error('network down'))
    const res = await callDiarySeal({ bookId: 'default', date: '2026-12-25' })
    expect(res).toEqual({ errCode: 2002, errMsg: '网络异常，请稍后重试', data: null })
  })

  test('云端响应未按约定包装 → 归一 5001', async () => {
    callFunctionMock.mockResolvedValue({ result: 'unexpected' })
    const res = await callDiarySeal({ bookId: 'default', date: '2026-12-25' })
    expect(res).toEqual({ errCode: 5001, errMsg: '保存失败，请稍后重试', data: null })
  })
})

describe('callDiarySave（云函数调用封装）', () => {
  let callFunctionMock: jest.Mock

  beforeEach(() => {
    callFunctionMock = jest.fn()
    ;(globalThis as any).wx = { cloud: { callFunction: callFunctionMock, init: jest.fn() } }
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  test('透传云端统一包装响应 { errCode, errMsg, data }（§6.1）', async () => {
    callFunctionMock.mockResolvedValue({
      result: { errCode: 0, errMsg: 'ok', data: { date: '2026-12-25', quadrantIndex: 0, hasContent: true, sealed: false } }
    })
    const res = await callDiarySave({ bookId: 'default', date: '2026-12-25', quadrantIndex: 0, content: 'hi' })
    expect(callFunctionMock).toHaveBeenCalledWith({
      name: 'diary-save',
      data: { bookId: 'default', date: '2026-12-25', quadrantIndex: 0, content: 'hi' }
    })
    expect(res).toEqual({
      errCode: 0,
      errMsg: 'ok',
      data: { date: '2026-12-25', quadrantIndex: 0, hasContent: true, sealed: false }
    })
  })

  test('调用失败（弱网 reject）→ 按 2002 同语义处理，草稿保留可重试（§6.1 超时口径）', async () => {
    callFunctionMock.mockRejectedValue(new Error('network down'))
    const res = await callDiarySave({ bookId: 'default', date: '2026-12-25', quadrantIndex: 0, content: 'hi' })
    expect(res).toEqual({ errCode: 2002, errMsg: '网络异常，请稍后重试', data: null })
  })

  test('云端响应未按约定包装 → 归一为 5001', async () => {
    callFunctionMock.mockResolvedValue({ result: 'unexpected' })
    const res = await callDiarySave({ bookId: 'default', date: '2026-12-25', quadrantIndex: 0, content: 'hi' })
    expect(res).toEqual({ errCode: 5001, errMsg: '保存失败，请稍后重试', data: null })
  })

  test('callFunction 超时 10s → 按 2002 语义处理（§6.1 超时口径）', async () => {
    jest.useFakeTimers()
    let resolvePending!: (v: any) => void
    callFunctionMock.mockReturnValue(
      new Promise(resolve => {
        resolvePending = resolve
      })
    )
    const p = callDiarySave({ bookId: 'default', date: '2026-12-25', quadrantIndex: 0, content: 'hi' })
    jest.advanceTimersByTime(10000)
    await expect(p).resolves.toEqual({ errCode: 2002, errMsg: '网络异常，请稍后重试', data: null })
    // 清理悬挂 promise，避免测试进程悬挂
    resolvePending({ result: { errCode: 0 } })
  })
})

describe('前端直查契约（只读，条件查询免 openid 依赖）[§6.7 / B1 修订]', () => {
  let col: any
  let callFunctionMock: jest.Mock

  function setupWx() {
    col = {} as any
    col.where = jest.fn(() => col)
    col.limit = jest.fn(() => col)
    col.count = jest.fn()
    col.get = jest.fn()
    callFunctionMock = jest.fn()
    ;(globalThis as any).wx = {
      cloud: {
        callFunction: callFunctionMock,
        init: jest.fn(),
        database: jest.fn(() => ({ collection: jest.fn(() => col) }))
      }
    }
  }

  beforeEach(setupWx)

  test('封面累计天数：where({ bookId, hasContent: true }).count()（C-10 ②/O-02）', async () => {
    const { queryCoverTotal } = await import('../../miniprogram/utils/cloud')
    col.count.mockResolvedValue({ total: 7 })
    await expect(queryCoverTotal('default')).resolves.toBe(7)
    expect(col.where).toHaveBeenCalledWith({ bookId: 'default', hasContent: true })
    expect(col.limit).not.toHaveBeenCalled()
  })

  test('封面累计天数：查询失败返回 null（不伪装为 0）', async () => {
    const { queryCoverTotal } = await import('../../miniprogram/utils/cloud')
    col.count.mockRejectedValue(new Error('db error'))
    await expect(queryCoverTotal('default')).resolves.toBeNull()
  })

  test('单日正文读取：where({ bookId, date }).limit(1).get()（§6.7）', async () => {
    const { querySingleDayDiary } = await import('../../miniprogram/utils/cloud')
    const doc = { _id: 'o_x_default_2026-12-25', date: '2026-12-25', hasContent: true, sealed: false }
    col.get.mockResolvedValue({ data: [doc] })
    await expect(querySingleDayDiary('default', '2026-12-25')).resolves.toEqual(doc)
    expect(col.where).toHaveBeenCalledWith({ bookId: 'default', date: '2026-12-25' })
    expect(col.limit).toHaveBeenCalledWith(1)
  })

  test('单日无记录（数组为空）→ 返回 null（全空态语义）', async () => {
    const { querySingleDayDiary } = await import('../../miniprogram/utils/cloud')
    col.get.mockResolvedValue({ data: [] })
    await expect(querySingleDayDiary('default', '2026-12-25')).resolves.toBeNull()
  })

  test('单日读取失败 → null（不阻塞渲染）', async () => {
    const { querySingleDayDiary } = await import('../../miniprogram/utils/cloud')
    col.get.mockRejectedValue(new Error('db error'))
    await expect(querySingleDayDiary('default', '2026-12-25')).resolves.toBeNull()
  })

  test('users 配置读取：users.limit(1).get()（§6.7）', async () => {
    const { queryUserConfig } = await import('../../miniprogram/utils/cloud')
    const doc = { themeKey: 'gray', defaultBookId: 'default', quadrantTitles: ['a', 'b', 'c', 'd'] }
    col.get.mockResolvedValue({ data: [doc] })
    await expect(queryUserConfig()).resolves.toEqual(doc)
    expect(col.where).not.toHaveBeenCalled()
    expect(col.limit).toHaveBeenCalledWith(1)
  })

  test('users 文档不存在（空数组）→ null（触发本地默认兜底）', async () => {
    const { queryUserConfig } = await import('../../miniprogram/utils/cloud')
    col.get.mockResolvedValue({ data: [] })
    await expect(queryUserConfig()).resolves.toBeNull()
  })

  test('users 读取失败 → null（兜底不阻塞启动）', async () => {
    const { queryUserConfig } = await import('../../miniprogram/utils/cloud')
    col.get.mockRejectedValue(new Error('db error'))
    await expect(queryUserConfig()).resolves.toBeNull()
  })
})
