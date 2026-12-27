/**
 * 展示格式化测试 [SPEC S-01 / E2 修订 / S-02 书签栏]
 */
import { formatBookmarkDate, formatDaysText, formatStampDate, formatYearMonth } from '../../miniprogram/utils/format'

describe('formatDaysText（封面累计天数文案）', () => {
  test('0 天展示"已记录 0 天"（E2 修订口径）', () => {
    expect(formatDaysText(0)).toBe('已记录 0 天')
  })

  test('非 0 天拼接数字', () => {
    expect(formatDaysText(12)).toBe('已记录 12 天')
    expect(formatDaysText(365)).toBe('已记录 365 天')
  })
})

describe('formatYearMonth（封面当前年月装饰）', () => {
  test('格式为 YYYY年M月', () => {
    expect(formatYearMonth(new Date(2026, 11, 25))).toBe('2026年12月')
    expect(formatYearMonth(new Date(2026, 0, 1))).toBe('2026年1月')
  })
})

describe('formatBookmarkDate（顶部月份书签栏日期标题，S-02）', () => {
  test('SPEC 示例逐字：2026-12-25 → "2026年 12月 25日 周五"（▾ 由 WXML 单独渲染）', () => {
    expect(formatBookmarkDate('2026-12-25')).toBe('2026年 12月 25日 周五')
  })

  test('月/日不补零（与 formatYearMonth 口径一致）', () => {
    expect(formatBookmarkDate('2026-01-01')).toBe('2026年 1月 1日 周四')
  })

  test('星期映射覆盖一周各日', () => {
    // 2026-12-20(周日) ~ 2026-12-26(周六)
    expect(formatBookmarkDate('2026-12-20')).toBe('2026年 12月 20日 周日')
    expect(formatBookmarkDate('2026-12-21')).toBe('2026年 12月 21日 周一')
    expect(formatBookmarkDate('2026-12-22')).toBe('2026年 12月 22日 周二')
    expect(formatBookmarkDate('2026-12-23')).toBe('2026年 12月 23日 周三')
    expect(formatBookmarkDate('2026-12-24')).toBe('2026年 12月 24日 周四')
    expect(formatBookmarkDate('2026-12-26')).toBe('2026年 12月 26日 周六')
  })
})

describe('formatStampDate（当日日期印章，S-02/A2-09）', () => {
  test('格式为 M月D日（不补零、不含年份）', () => {
    expect(formatStampDate('2026-12-25')).toBe('12月25日')
    expect(formatStampDate('2026-01-05')).toBe('1月5日')
  })
})
