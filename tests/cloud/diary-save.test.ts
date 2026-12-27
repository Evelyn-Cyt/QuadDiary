/**
 * 云函数 diary-save 单元测试 [SPEC §6.3 / R-02 / R-07 / R-09 / C-11 / C-12 / A1-02~A1-06 / A1-10]
 * 通过 jest 虚拟模块替换 wx-server-sdk，验证：参数/字数校验、内容安全三态、
 * db.runTransaction 读-合-写、空文档异常捕获转 add()、hasContent 重算、sealed 清空联动、复合主键防重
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
  const tCol = { doc: jest.fn(() => docRef), add: jest.fn() }
  const tx = { collection: jest.fn(() => tCol) }
  const db = {
    runTransaction: jest.fn(async (cb: (t: any) => Promise<any>) => cb(tx)),
    command: {}
  }
  cloudMock.init.mockReset()
  cloudMock.database.mockReset().mockImplementation(() => db)
  cloudMock.getWXContext.mockReset().mockImplementation(() => ({ OPENID }))
  cloudMock.openapi.security.msgSecCheck
    .mockReset()
    .mockImplementation(async () => ({ errCode: 0, errMsg: 'ok', result: { suggest: 'pass', label: 0 } }))
  return { db, tx, tCol, docRef, secCheck: cloudMock.openapi.security.msgSecCheck }
}

/** 每个用例重新加载云函数模块，保证 mock 隔离 */
function loadFn(): { main: (event: any, context?: any) => Promise<any> } {
  jest.resetModules()
  return require('../../cloudfunctions/diary-save/index.js')
}

const pad = (n: number) => String(n).padStart(2, '0')
function utcDateStr(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86400000)
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}

function call(overrides: Record<string, any> = {}) {
  const fn = loadFn()
  return fn.main(
    { bookId: 'default', date: DATE, quadrantIndex: 0, content: 'hi', ...overrides },
    {}
  )
}

function existingDoc(overrides: Record<string, any> = {}) {
  return {
    _id: `${OPENID}_default_${DATE}`,
    _openid: OPENID,
    bookId: 'default',
    date: DATE,
    quadrantTitles: DEFAULT_TITLES,
    quadrants: [
      { content: '', images: [] },
      { content: '', images: [] },
      { content: '', images: [] },
      { content: '', images: [] }
    ],
    hasContent: false,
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
    ['date 非字符串', { date: 123 }],
    ['quadrantIndex 越界（负）', { quadrantIndex: -1 }],
    ['quadrantIndex 越界（>3）', { quadrantIndex: 4 }],
    ['quadrantIndex 非整数', { quadrantIndex: 1.5 }],
    ['content 非字符串', { content: 123 }]
  ])('%s → 1001', async (_name, overrides) => {
    buildCloudMock()
    const res = await call(overrides)
    expect(res.errCode).toBe(1001)
    expect(res.data).toBeNull()
  })

  test('超出 UTC 当前日期 + 1 天容差的未来 date → 1001（A1-03 / R-09）', async () => {
    buildCloudMock()
    const res = await call({ date: utcDateStr(2) })
    expect(res.errCode).toBe(1001)
  })

  test('容差边界：date = UTC 当前日期 + 1 天 → 放行（覆盖 UTC+14 时区）', async () => {
    buildCloudMock()
    const res = await call({ date: utcDateStr(1), content: '' })
    expect(res.errCode).toBe(0)
  })

  test('OPENID 缺失（非小程序调用环境）→ 5001', async () => {
    buildCloudMock()
    const fn = loadFn()
    cloudMock.getWXContext.mockReturnValueOnce({})
    const res = await fn.main({ bookId: 'default', date: DATE, quadrantIndex: 0, content: 'hi' }, {})
    expect(res.errCode).toBe(5001)
  })
})

describe('② 字数校验（1002 / A1-03）', () => {
  test('501 字 → 1002，不调用安全检测、不开启事务、不入库', async () => {
    const { tCol, secCheck, db } = buildCloudMock()
    const res = await call({ content: 'a'.repeat(501) })
    expect(res).toEqual({ errCode: 1002, errMsg: expect.stringContaining('500'), data: null })
    expect(secCheck).not.toHaveBeenCalled()
    expect(db.runTransaction).not.toHaveBeenCalled()
    expect(tCol.add).not.toHaveBeenCalled()
  })

  test('500 字边界 → 通过校验', async () => {
    buildCloudMock()
    const res = await call({ content: 'a'.repeat(500) })
    expect(res.errCode).toBe(0)
  })
})

describe('③ 内容安全（C-11 / L-01 / A1-04：2001/2002 均不入库）', () => {
  test('非空白正文调用 msgSecCheck v2.0（version:2、openid、scene:4）', async () => {
    const { secCheck } = buildCloudMock()
    await call({ content: '今天很开心' })
    expect(secCheck).toHaveBeenCalledWith({
      version: 2,
      openid: OPENID,
      scene: 4,
      content: '今天很开心'
    })
  })

  test('suggest=risky → 2001，云端不入库', async () => {
    const { secCheck, tCol, docRef } = buildCloudMock()
    secCheck.mockResolvedValueOnce({ errCode: 0, result: { suggest: 'risky', label: 20002 } })
    const res = await call()
    expect(res).toEqual({ errCode: 2001, errMsg: '内容包含敏感信息，请修改后保存', data: null })
    expect(tCol.add).not.toHaveBeenCalled()
    expect(docRef.update).not.toHaveBeenCalled()
  })

  test('msgSecCheck reject 87014（未通过）→ 2001，不入库', async () => {
    const { secCheck, tCol } = buildCloudMock()
    secCheck.mockRejectedValueOnce({ errCode: 87014, errMsg: 'risky' })
    const res = await call()
    expect(res.errCode).toBe(2001)
    expect(tCol.add).not.toHaveBeenCalled()
  })

  test('msgSecCheck 超时/异常 → 2002，云端不入库且不放行（A1-04）', async () => {
    const { secCheck, tCol } = buildCloudMock()
    secCheck.mockRejectedValueOnce({ errCode: -1, errMsg: 'timeout' })
    const res = await call()
    expect(res).toEqual({ errCode: 2002, errMsg: '网络异常，请稍后重试', data: null })
    expect(tCol.add).not.toHaveBeenCalled()
  })

  test('空白文本（纯空格）跳过安全检测，正常落库（B2 / 清空联动可用）', async () => {
    const { secCheck, docRef } = buildCloudMock()
    docRef.get.mockRejectedValueOnce({ errCode: -502004, errMsg: 'document.get:fail document not exists' })
    const res = await call({ content: '   ' })
    expect(secCheck).not.toHaveBeenCalled()
    expect(res.errCode).toBe(0)
    expect(res.data.hasContent).toBe(false)
  })

  test('空串跳过安全检测', async () => {
    const { secCheck, docRef } = buildCloudMock()
    docRef.get.mockRejectedValueOnce({ errCode: -502004, errMsg: 'document.get:fail document not exists' })
    const res = await call({ content: '' })
    expect(secCheck).not.toHaveBeenCalled()
    expect(res.errCode).toBe(0)
  })
})

describe('④~⑧ 事务读-合-写（C-12 / A1-02 / A1-05）', () => {
  test('首次建档：事务内空文档异常捕获转 add()，写入完整结构（A1-02）', async () => {
    const { docRef, tCol, db } = buildCloudMock()
    docRef.get.mockRejectedValueOnce({ errCode: -502004, errMsg: 'document.get:fail document not exists' })
    const res = await call({ quadrantIndex: 2, content: '碎碎念内容' })

    expect(db.runTransaction).toHaveBeenCalledTimes(1)
    expect(docRef.get).toHaveBeenCalledWith()
    expect(tCol.add).toHaveBeenCalledTimes(1)
    expect(docRef.update).not.toHaveBeenCalled()

    const added = tCol.add.mock.calls[0][0].data
    expect(added._id).toBe(`${OPENID}_default_${DATE}`)
    expect(added._openid).toBe(OPENID)
    expect(added.bookId).toBe('default')
    expect(added.date).toBe(DATE)
    expect(added.quadrantTitles).toEqual(DEFAULT_TITLES)
    expect(added.quadrants).toHaveLength(4)
    expect(added.quadrants[2].content).toBe('碎碎念内容')
    expect(added.quadrants[2].images).toEqual([])
    expect(added.hasContent).toBe(true)
    expect(added.sealed).toBe(false)
    expect(added.createdAt).toBeInstanceOf(Date)
    expect(added.updatedAt).toBeInstanceOf(Date)

    expect(res).toEqual({
      errCode: 0,
      errMsg: 'ok',
      data: { date: DATE, quadrantIndex: 2, hasContent: true, sealed: false }
    })
  })

  test('已存在文档：update 路径语法局部更新，仅写对应索引位（A1-05 非全量覆盖）', async () => {
    const { docRef, tCol } = buildCloudMock()
    const old = existingDoc({
      quadrants: [
        { content: '先存的内容', images: [] },
        { content: '', images: [] },
        { content: '', images: [] },
        { content: '', images: [] }
      ],
      hasContent: true
    })
    docRef.get.mockResolvedValueOnce({ data: old })
    const res = await call({ quadrantIndex: 1, content: '第二个象限' })

    expect(tCol.add).not.toHaveBeenCalled()
    expect(docRef.update).toHaveBeenCalledTimes(1)
    const updateData = docRef.update.mock.calls[0][0].data
    expect(updateData['quadrants.1.content']).toBe('第二个象限')
    // 仅更新对应索引位：先存内容不进入 update data（非 doc.set 全量覆盖）
    expect(Object.keys(updateData)).not.toContain('quadrants.0.content')
    expect(updateData.hasContent).toBe(true)
    expect(res.data).toEqual({ date: DATE, quadrantIndex: 1, hasContent: true, sealed: false })
  })

  test('errMsg 形态的"文档不存在"异常同样按新建处理', async () => {
    const { docRef, tCol } = buildCloudMock()
    docRef.get.mockRejectedValueOnce(new Error('document not exists'))
    const res = await call()
    expect(tCol.add).toHaveBeenCalledTimes(1)
    expect(res.errCode).toBe(0)
  })

  test('事务内非"文档不存在"异常 → 上抛 → 5001', async () => {
    const { docRef } = buildCloudMock()
    docRef.get.mockRejectedValueOnce({ errCode: -1, errMsg: 'db connection lost' })
    const res = await call()
    expect(res.errCode).toBe(5001)
    expect(res.data).toBeNull()
  })
})

describe('派生字段重算与清空联动（R-02 ⑥⑦ / A1-06）', () => {
  test('已封存文档 4 象限全部清空重存：空白跳过检测、hasContent=false、sealed 联动 false', async () => {
    const { docRef, secCheck } = buildCloudMock()
    const old = existingDoc({
      quadrants: [
        { content: '曾经的内容', images: [] },
        { content: '', images: [] },
        { content: '', images: [] },
        { content: '', images: [] }
      ],
      hasContent: true,
      sealed: true
    })
    docRef.get.mockResolvedValueOnce({ data: old })
    const res = await call({ quadrantIndex: 0, content: '' })

    expect(secCheck).not.toHaveBeenCalled()
    expect(res.data).toEqual({ date: DATE, quadrantIndex: 0, hasContent: false, sealed: false })
    const updateData = docRef.update.mock.calls[0][0].data
    expect(updateData.hasContent).toBe(false)
    expect(updateData.sealed).toBe(false)
  })

  test('仍有内容时清空单象限：hasContent 保持 true，sealed 不被联动', async () => {
    const { docRef } = buildCloudMock()
    const old = existingDoc({
      quadrants: [
        { content: '象限0', images: [] },
        { content: '象限1', images: [] },
        { content: '', images: [] },
        { content: '', images: [] }
      ],
      hasContent: true,
      sealed: true
    })
    docRef.get.mockResolvedValueOnce({ data: old })
    const res = await call({ quadrantIndex: 0, content: '' })
    expect(res.data.hasContent).toBe(true)
    const updateData = docRef.update.mock.calls[0][0].data
    expect(updateData.sealed).toBe(true)
    expect(updateData.hasContent).toBe(true)
  })

  test('新建文档 4 象限全空：hasContent=false 且 sealed=false', async () => {
    const { docRef, tCol } = buildCloudMock()
    docRef.get.mockRejectedValueOnce({ errCode: -502004, errMsg: 'document.get:fail document not exists' })
    const res = await call({ content: '' })
    expect(res.data).toEqual({ date: DATE, quadrantIndex: 0, hasContent: false, sealed: false })
    expect(tCol.add.mock.calls[0][0].data.hasContent).toBe(false)
    expect(tCol.add.mock.calls[0][0].data.sealed).toBe(false)
  })

  test('已有文档 quadrantTitles 快照在更新时不被改写', async () => {
    const { docRef } = buildCloudMock()
    const old = existingDoc({ quadrantTitles: ['时间轴', '吃了么', '碎碎念', '感恩日记'] })
    docRef.get.mockResolvedValueOnce({ data: old })
    await call({ quadrantIndex: 0, content: 'x' })
    const updateData = docRef.update.mock.calls[0][0].data
    expect(updateData.quadrantTitles).toBeUndefined()
  })
})

describe('复合主键防重（A1-10 / C-13）', () => {
  test('同参数重复提交：首次建档、后续更新，不产生重复文档', async () => {
    const first = buildCloudMock()
    first.docRef.get.mockRejectedValueOnce({ errCode: -502004, errMsg: 'document.get:fail document not exists' })
    const r1 = await call({ quadrantIndex: 0, content: 'hello' })
    expect(r1.errCode).toBe(0)
    expect(first.tCol.add).toHaveBeenCalledTimes(1)

    const second = buildCloudMock()
    second.docRef.get.mockResolvedValueOnce({
      data: existingDoc({ quadrants: [{ content: 'hello', images: [] }, { content: '', images: [] }, { content: '', images: [] }, { content: '', images: [] }], hasContent: true })
    })
    const r2 = await call({ quadrantIndex: 0, content: 'hello' })
    expect(r2.errCode).toBe(0)
    expect(second.tCol.add).not.toHaveBeenCalled()
    expect(second.docRef.update).toHaveBeenCalledTimes(1)
    expect(second.docRef.update.mock.calls[0][0].data['quadrants.0.content']).toBe('hello')
  })
})
