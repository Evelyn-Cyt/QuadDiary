/**
 * 云函数 diary-seal 单元测试 [SPEC §6.4 / R-03 / R-09 / C-11 / A2-07 / A2-09]
 * 验证：参数校验（含 R-09 容差）、当日有效内容校验（3001）、已封存幂等短路（不重复复核与写库）、
 * 4 象限非空正文以 \n 拼接后 msgSecCheck v2.0 复核、2001/2002 均不置 sealed、成功置 sealed:true
 */
/** 模块标记（避免与其他测试文件的全局作用域合并冲突） */
export {}

/** 持久虚拟 mock：loadFn() 每次重新加载云函数模块时复用同一 cloudMock 对象 */
const cloudMock: any = {
  DYNAMIC_CURRENT_ENV: Symbol('DYNAMIC_CURRENT_ENV'),
  init: jest.fn(),
  database: jest.fn(),
  getWXContext: jest.fn(),
  openapi: { security: { msgSecCheck: jest.fn() } }
}
jest.mock('wx-server-sdk', () => cloudMock, { virtual: true })

const OPENID = 'o_test_openid'
const DATE = '2026-12-25'
const DEFAULT_TITLES = ['时间轴', '吃了么', '碎碎念', '感恩日记']

function buildCloudMock() {
  const docRef = { get: jest.fn(), update: jest.fn() }
  const col = { doc: jest.fn((_id: string) => docRef) }
  const db = { collection: jest.fn(() => col) }
  cloudMock.init.mockReset()
  cloudMock.database.mockReset().mockImplementation(() => db)
  cloudMock.getWXContext.mockReset().mockImplementation(() => ({ OPENID }))
  cloudMock.openapi.security.msgSecCheck
    .mockReset()
    .mockImplementation(async () => ({ errCode: 0, errMsg: 'ok', result: { suggest: 'pass', label: 0 } }))
  return { db, col, docRef, secCheck: cloudMock.openapi.security.msgSecCheck }
}

/** 每个用例重新加载云函数模块，保证 mock 隔离 */
function loadFn(): { main: (event: any, context?: any) => Promise<any> } {
  jest.resetModules()
  return require('../../cloudfunctions/diary-seal/index.js')
}

const pad = (n: number) => String(n).padStart(2, '0')
function utcDateStr(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86400000)
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}

function call(overrides: Record<string, any> = {}) {
  const fn = loadFn()
  return fn.main({ bookId: 'default', date: DATE, ...overrides }, {})
}

function sealedReadyDoc(overrides: Record<string, any> = {}) {
  return {
    _id: `${OPENID}_default_${DATE}`,
    _openid: OPENID,
    bookId: 'default',
    date: DATE,
    quadrantTitles: DEFAULT_TITLES,
    quadrants: [
      { content: '时间轴内容', images: [] },
      { content: '早餐吃了包子', images: [] },
      { content: '今天心情不错', images: [] },
      { content: '感恩好天气', images: [] }
    ],
    hasContent: true,
    sealed: false,
    createdAt: new Date('2026-12-25T08:00:00Z'),
    updatedAt: new Date('2026-12-25T08:00:00Z'),
    ...overrides
  }
}

describe('① 参数校验（1001 / R-09 未来日期容差）', () => {
  test.each([
    ['bookId 非 default', { bookId: 'other' }],
    ['bookId 缺失', { bookId: undefined }],
    ['date 缺失', { date: undefined }],
    ['date 格式非法（未补零）', { date: '2026-2-3' }],
    ['date 月份非法', { date: '2026-13-01' }],
    ['date 日非法', { date: '2026-02-30' }],
    ['date 非字符串', { date: 123 }]
  ])('%s → 1001', async (_name, overrides) => {
    buildCloudMock()
    const res = await call(overrides)
    expect(res.errCode).toBe(1001)
    expect(res.data).toBeNull()
  })

  test('超出 UTC 当前日期 + 1 天容差的未来 date → 1001（R-09）', async () => {
    buildCloudMock()
    const res = await call({ date: utcDateStr(2) })
    expect(res.errCode).toBe(1001)
  })

  test('OPENID 缺失（非小程序调用环境）→ 5001', async () => {
    buildCloudMock()
    const fn = loadFn()
    cloudMock.getWXContext.mockReturnValueOnce({})
    const res = await fn.main({ bookId: 'default', date: DATE }, {})
    expect(res.errCode).toBe(5001)
  })
})

describe('② 当日有效内容校验（3001 / R-03）', () => {
  test('文档不存在（data 为 null）→ 3001，不调安全检测、不写库', async () => {
    const { docRef, secCheck } = buildCloudMock()
    docRef.get.mockResolvedValueOnce({ data: null })
    const res = await call()
    expect(res).toEqual({ errCode: 3001, errMsg: '先随便写一点再封存吧～', data: null })
    expect(secCheck).not.toHaveBeenCalled()
    expect(docRef.update).not.toHaveBeenCalled()
  })

  test('文档不存在（get 抛 not exist 异常）→ 3001', async () => {
    const { docRef, secCheck } = buildCloudMock()
    docRef.get.mockRejectedValueOnce({ errCode: -502004, errMsg: 'document.get:fail document not exists' })
    const res = await call()
    expect(res.errCode).toBe(3001)
    expect(secCheck).not.toHaveBeenCalled()
    expect(docRef.update).not.toHaveBeenCalled()
  })

  test('文档存在但 hasContent=false → 3001', async () => {
    const { docRef, secCheck } = buildCloudMock()
    docRef.get.mockResolvedValueOnce({
      data: sealedReadyDoc({ hasContent: false, quadrants: [
        { content: '', images: [] }, { content: '', images: [] }, { content: '', images: [] }, { content: '', images: [] }
      ] })
    })
    const res = await call()
    expect(res.errCode).toBe(3001)
    expect(secCheck).not.toHaveBeenCalled()
  })

  test('脏数据兜底：hasContent=true 但 4 象限全部空白 → 3001（不放行空复核）', async () => {
    const { docRef, secCheck } = buildCloudMock()
    docRef.get.mockResolvedValueOnce({
      data: sealedReadyDoc({ quadrants: [
        { content: '   ', images: [] }, { content: '', images: [] }, { content: '\n\t', images: [] }, { content: '', images: [] }
      ] })
    })
    const res = await call()
    expect(res.errCode).toBe(3001)
    expect(secCheck).not.toHaveBeenCalled()
  })
})

describe('③ 幂等短路（§6.4 ③ / A2-07 / A2-09 不重复盖章）', () => {
  test('已封存（sealed=true）→ 直接返回成功，不重复执行安全复核与写库', async () => {
    const { docRef, secCheck } = buildCloudMock()
    docRef.get.mockResolvedValueOnce({ data: sealedReadyDoc({ sealed: true }) })
    const res = await call()
    expect(res).toEqual({ errCode: 0, errMsg: 'ok', data: { date: DATE, sealed: true } })
    expect(secCheck).not.toHaveBeenCalled()
    expect(docRef.update).not.toHaveBeenCalled()
  })
})

describe('④ \\n 拼接复核（C-11 / §6.4 ④）', () => {
  test('4 象限非空正文按索引顺序以 \\n 拼接后调用 msgSecCheck v2.0', async () => {
    const { docRef, secCheck } = buildCloudMock()
    docRef.get.mockResolvedValueOnce({ data: sealedReadyDoc() })
    await call()
    expect(secCheck).toHaveBeenCalledTimes(1)
    expect(secCheck).toHaveBeenCalledWith({
      version: 2,
      openid: OPENID,
      scene: 4,
      content: '时间轴内容\n早餐吃了包子\n今天心情不错\n感恩好天气'
    })
  })

  test('空白象限跳过拼接（仅非空白正文按原顺序连接）', async () => {
    const { docRef, secCheck } = buildCloudMock()
    docRef.get.mockResolvedValueOnce({
      data: sealedReadyDoc({ quadrants: [
        { content: '时间轴内容', images: [] },
        { content: '   ', images: [] },
        { content: '今天心情不错', images: [] },
        { content: '', images: [] }
      ] })
    })
    await call()
    expect(secCheck).toHaveBeenCalledWith({
      version: 2,
      openid: OPENID,
      scene: 4,
      content: '时间轴内容\n今天心情不错'
    })
  })

  test('拼接总长上限 2003（4×500 + 3 个 \\n）仍正常复核', async () => {
    const { docRef, secCheck } = buildCloudMock()
    docRef.get.mockResolvedValueOnce({
      data: sealedReadyDoc({
        quadrants: [
          { content: 'a'.repeat(500), images: [] },
          { content: 'b'.repeat(500), images: [] },
          { content: 'c'.repeat(500), images: [] },
          { content: 'd'.repeat(500), images: [] }
        ]
      })
    })
    const res = await call()
    expect(secCheck).toHaveBeenCalledTimes(1)
    const arg = secCheck.mock.calls[0][0]
    expect(arg.content.length).toBe(2003)
    expect(res.errCode).toBe(0)
  })
})

describe('⑤ 复核未通过/异常（2001 / 2002，均不置 sealed）', () => {
  test('suggest=risky → 2001，不更新 sealed', async () => {
    const { docRef, secCheck } = buildCloudMock()
    docRef.get.mockResolvedValueOnce({ data: sealedReadyDoc() })
    secCheck.mockResolvedValueOnce({ errCode: 0, result: { suggest: 'risky', label: 20002 } })
    const res = await call()
    expect(res).toEqual({
      errCode: 2001,
      errMsg: '当日内容包含敏感信息，请检查修改后再封存',
      data: null
    })
    expect(docRef.update).not.toHaveBeenCalled()
  })

  test('msgSecCheck reject 87014（未通过）→ 2001，不更新 sealed', async () => {
    const { docRef, secCheck } = buildCloudMock()
    docRef.get.mockResolvedValueOnce({ data: sealedReadyDoc() })
    secCheck.mockRejectedValueOnce({ errCode: 87014, errMsg: 'risky' })
    const res = await call()
    expect(res.errCode).toBe(2001)
    expect(docRef.update).not.toHaveBeenCalled()
  })

  test('msgSecCheck 超时/异常 → 2002，不更新 sealed（不放行未检内容）', async () => {
    const { docRef, secCheck } = buildCloudMock()
    docRef.get.mockResolvedValueOnce({ data: sealedReadyDoc() })
    secCheck.mockRejectedValueOnce({ errCode: -1, errMsg: 'timeout' })
    const res = await call()
    expect(res).toEqual({ errCode: 2002, errMsg: '网络异常，请稍后重试', data: null })
    expect(docRef.update).not.toHaveBeenCalled()
  })
})

describe('⑥ 成功置 sealed:true（§6.4 ⑤）', () => {
  test('复核通过 → update 局部更新 sealed 与 updatedAt，返回 { date, sealed: true }', async () => {
    const { docRef } = buildCloudMock()
    docRef.get.mockResolvedValueOnce({ data: sealedReadyDoc() })
    const res = await call()
    expect(res).toEqual({ errCode: 0, errMsg: 'ok', data: { date: DATE, sealed: true } })
    expect(docRef.update).toHaveBeenCalledTimes(1)
    const updateData = docRef.update.mock.calls[0][0].data
    expect(updateData.sealed).toBe(true)
    expect(updateData.updatedAt).toBeInstanceOf(Date)
    // 局部更新：不触碰 quadrants / quadrantTitles / hasContent
    expect(Object.keys(updateData)).toEqual(expect.arrayContaining(['sealed', 'updatedAt']))
    expect(Object.keys(updateData)).toHaveLength(2)
  })

  test('容差边界：date = UTC 当前日期 + 1 天 → 正常封存', async () => {
    const { docRef } = buildCloudMock()
    docRef.get.mockResolvedValueOnce({ data: sealedReadyDoc() })
    const res = await call({ date: utcDateStr(1) })
    expect(res.errCode).toBe(0)
    expect(res.data).toEqual({ date: utcDateStr(1), sealed: true })
  })
})

describe('⑦ 内部异常（5001）', () => {
  test('update 写库异常 → 5001', async () => {
    const { docRef } = buildCloudMock()
    docRef.get.mockResolvedValueOnce({ data: sealedReadyDoc() })
    docRef.update.mockRejectedValueOnce({ errCode: -1, errMsg: 'db error' })
    const res = await call()
    expect(res.errCode).toBe(5001)
    expect(res.data).toBeNull()
  })

  test('读取抛数据库连接异常 → 5001（区别于 3001）', async () => {
    const { docRef } = buildCloudMock()
    docRef.get.mockRejectedValueOnce({ errCode: -1, errMsg: 'db connection lost' })
    const res = await call()
    expect(res.errCode).toBe(5001)
    expect(res.data).toBeNull()
  })
})
