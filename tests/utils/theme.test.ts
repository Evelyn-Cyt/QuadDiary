/**
 * 主题缓存测试 [SPEC S-14 / §5.1 兜底约定 / E1 修订：cache_theme_key 防闪烁]
 */
import {
  calibrateThemeFromUser,
  cacheTheme,
  getInitialTheme,
  themeClass
} from '../../miniprogram/utils/theme'
import { createWxStorageMock } from '../helpers/test-utils'

const THEME_CACHE_KEY = 'cache_theme_key'

describe('getInitialTheme（冷启动首帧主题）', () => {
  beforeEach(() => {
    ;(globalThis as any).wx = createWxStorageMock()
  })

  test('无缓存时使用默认 paper（§5.1：无则 paper）', () => {
    expect(getInitialTheme()).toBe('paper')
  })

  test('读取本地 cache_theme_key（S-14：首帧优先本地缓存）', () => {
    ;(globalThis as any).wx.__store.set(THEME_CACHE_KEY, 'pink')
    expect(getInitialTheme()).toBe('pink')
  })

  test('缓存值非法时回落默认 paper（枚举外值不放行）', () => {
    ;(globalThis as any).wx.__store.set(THEME_CACHE_KEY, 'blue')
    expect(getInitialTheme()).toBe('paper')
  })
})

describe('cacheTheme（切换主题时同步刷新缓存）', () => {
  beforeEach(() => {
    ;(globalThis as any).wx = createWxStorageMock()
  })

  test('写入 cache_theme_key', () => {
    cacheTheme('green')
    expect((globalThis as any).wx.__store.get(THEME_CACHE_KEY)).toBe('green')
  })
})

describe('calibrateThemeFromUser（云端 users 读取返回时静默校对）', () => {
  beforeEach(() => {
    ;(globalThis as any).wx = createWxStorageMock()
  })

  test('users 文档存在且主题合法 → 更新缓存', () => {
    ;(globalThis as any).wx.__store.set(THEME_CACHE_KEY, 'paper')
    calibrateThemeFromUser({ themeKey: 'gray' })
    expect((globalThis as any).wx.__store.get(THEME_CACHE_KEY)).toBe('gray')
  })

  test('users 文档不存在（空）→ 缓存保持不变（不覆盖本地选择）', () => {
    ;(globalThis as any).wx.__store.set(THEME_CACHE_KEY, 'pink')
    calibrateThemeFromUser(null)
    expect((globalThis as any).wx.__store.get(THEME_CACHE_KEY)).toBe('pink')
  })

  test('users 文档 themeKey 非法 → 缓存保持不变', () => {
    calibrateThemeFromUser({ themeKey: 'blue' })
    expect((globalThis as any).wx.__store.has(THEME_CACHE_KEY)).toBe(false)
  })
})

describe('themeClass（页面根类名映射）', () => {
  test('返回 theme-<key> 类名', () => {
    expect(themeClass('pink')).toBe('theme-pink')
    expect(themeClass('paper')).toBe('theme-paper')
  })
})
