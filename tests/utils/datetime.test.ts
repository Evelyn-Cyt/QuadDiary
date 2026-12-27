/**
 * 日期服务测试 [SPEC D-01 / M11]
 * date 取本地自然日 'YYYY-MM-DD'，字典序即时间序
 */
import { formatLocalDate } from '../../miniprogram/utils/datetime'

describe('formatLocalDate（本地自然日格式化）', () => {
  test('月/日补零', () => {
    expect(formatLocalDate(new Date(2026, 0, 5))).toBe('2026-01-05')
  })

  test('年末日期', () => {
    expect(formatLocalDate(new Date(2026, 11, 31))).toBe('2026-12-31')
  })

  test('以本地时区构造的日期不做时区漂移', () => {
    // 用本地时区 new Date(y, m, d) 构造，输出必须与输入一致（无 UTC 偏移）
    expect(formatLocalDate(new Date(2026, 2, 8))).toBe('2026-03-08')
  })
})
