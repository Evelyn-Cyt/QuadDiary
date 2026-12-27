/**
 * 开书动效编排测试 [SPEC S-01 / D4 / C-03 / A2-01]
 * CSS 3D 动画 300ms 由 WXSS 承载，本模块验证：动效期防重复点击、300ms 后 redirectTo 单栈路由
 */
import { OPEN_BOOK_MS, createOpenBook, OpenBookPhase } from '../../../miniprogram/pages/cover/open-book'

describe('开书动效编排（S-01 / A2-01）', () => {
  let phases: OpenBookPhase[]
  let redirect: jest.Mock

  beforeEach(() => {
    jest.useFakeTimers()
    phases = []
    redirect = jest.fn()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  function create() {
    return createOpenBook({
      onPhaseChange: p => phases.push(p),
      redirect
    })
  }

  test('300ms 动效期间屏蔽重复点击（S-01/A2-01：动画期间重复点击无效）', () => {
    const book = create()
    book.request()
    book.request()
    book.request()
    jest.advanceTimersByTime(OPEN_BOOK_MS)
    expect(phases).toEqual(['animating', 'navigating'])
    expect(redirect).toHaveBeenCalledTimes(1)
  })

  test('request 立即进入 animating，redirect 恰在 300ms 后触发', () => {
    const book = create()
    book.request()
    expect(phases).toEqual(['animating'])
    expect(redirect).not.toHaveBeenCalled()
    jest.advanceTimersByTime(OPEN_BOOK_MS - 1)
    expect(redirect).not.toHaveBeenCalled()
    jest.advanceTimersByTime(1)
    expect(phases).toEqual(['animating', 'navigating'])
    expect(redirect).toHaveBeenCalledTimes(1)
  })

  test('navigating 终态后再次请求无效（防重复导航）', () => {
    const book = create()
    book.request()
    jest.advanceTimersByTime(OPEN_BOOK_MS)
    book.request()
    jest.advanceTimersByTime(OPEN_BOOK_MS)
    expect(redirect).toHaveBeenCalledTimes(1)
    expect(book.getPhase()).toBe('navigating')
  })
})
