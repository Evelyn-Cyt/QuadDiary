/**
 * 主题服务 [SPEC S-14 / §5.1 兜底约定 / E1 修订]
 * 冷启动首帧同步读取 cache_theme_key 防闪烁；云端 users 读取返回时静默校对更新
 */
import { DEFAULT_THEME, THEME_CACHE_KEY, THEME_KEYS, ThemeKey } from './constants'

/** 读取首帧主题：本地缓存优先，缺失/非法回落 paper（同步调用，不阻塞渲染） */
export function getInitialTheme(): ThemeKey {
  try {
    const cached = wx.getStorageSync(THEME_CACHE_KEY)
    return (THEME_KEYS as readonly string[]).includes(cached) ? (cached as ThemeKey) : DEFAULT_THEME
  } catch (e) {
    return DEFAULT_THEME
  }
}

/** 切换主题时同步刷新本地缓存 */
export function cacheTheme(theme: ThemeKey): void {
  try {
    wx.setStorageSync(THEME_CACHE_KEY, theme)
  } catch (e) {
    // 存储失败不阻塞：主题仍可由 users 云端配置校对
  }
}

/** 任意值校验为合法主题枚举（非法返回 null） */
export function toValidTheme(key: unknown): ThemeKey | null {
  return typeof key === 'string' && (THEME_KEYS as readonly string[]).includes(key)
    ? (key as ThemeKey)
    : null
}

/**
 * 云端 users 读取返回时静默校对缓存：
 * 仅当文档存在且 themeKey 合法时更新；文档不存在（新用户）保持本地缓存不变
 */
export function calibrateThemeFromUser<T extends { themeKey?: string } | null>(doc: T): void {
  const valid = toValidTheme((doc as { themeKey?: string } | null)?.themeKey)
  if (valid) cacheTheme(valid)
}

/** 页面根节点主题类名：theme-<key>（主题纹理样式于 M3 落地） */
export function themeClass(theme: ThemeKey): string {
  return `theme-${theme}`
}
