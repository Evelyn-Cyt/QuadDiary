/**
 * 常量基线测试 [SPEC D-02 / D-03 / D-04 / D-05 / C-04]
 */
import {
  BOOK_ID,
  CONTENT_MAX,
  EMPTY_QUADRANT_HINTS,
  IMAGE_ENABLED_QUADRANTS,
  QUADRANT_COUNT,
  QUADRANT_TITLES,
  DEFAULT_THEME,
  THEME_KEYS
} from '../../miniprogram/utils/constants'

describe('常量基线（D1 数据模型与常量基线）', () => {
  test('D-02: P0 bookId 恒为 default', () => {
    expect(BOOK_ID).toBe('default')
  })

  test('D-02: 象限数量为 4，索引位 0~3', () => {
    expect(QUADRANT_COUNT).toBe(4)
  })

  test('D-04: quadrantTitles 逐字固定为默认四标题快照', () => {
    expect(Array.from(QUADRANT_TITLES)).toEqual(['时间轴', '吃了么', '碎碎念', '感恩日记'])
  })

  test('D-03: 单象限纯文本上限 500 字（前后端同口径）', () => {
    expect(CONTENT_MAX).toBe(500)
  })

  test('C-04/X-03: P0 imageEnabledQuadrants 恒为空数组（图片功能不渲染不上传）', () => {
    expect(IMAGE_ENABLED_QUADRANTS).toEqual([])
  })

  test('D-05: themeKey 枚举 paper|gray|pink|green，默认 paper', () => {
    expect(Array.from(THEME_KEYS)).toEqual(['paper', 'gray', 'pink', 'green'])
    expect(DEFAULT_THEME).toBe('paper')
  })

  test('§2.1.1: 空态引导文案逐字固定（索引位与象限一一对应）', () => {
    expect(Array.from(EMPTY_QUADRANT_HINTS)).toEqual([
      '记下今天做过的一两件事就好～',
      '三餐或零食，随便记一笔～',
      '脑海里闪过的想法都可以放这里～',
      '今天有没有一件值得开心的小事？'
    ])
  })
})
