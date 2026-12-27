/**
 * users 兜底约定 [SPEC S-14 / §5.1 兜底约定 / A3-09]
 * 前端直查 users 文档不存在时，直接使用本地默认配置（paper / 'default' / 默认四象限标题），不阻塞启动
 * 文档在首次主题切换时由 user-update-theme Upsert 创建（M3）
 */
import { BOOK_ID, DEFAULT_THEME, QUADRANT_TITLES, ThemeKey } from './constants'
import { queryUserConfig, UserDoc } from './cloud'
import { toValidTheme } from './theme'

export interface UserConfig {
  themeKey: ThemeKey
  defaultBookId: string
  quadrantTitles: string[]
}

/** 本地默认配置（§5.1 兜底约定逐字口径） */
export function getDefaultUserConfig(): UserConfig {
  return {
    themeKey: DEFAULT_THEME,
    defaultBookId: BOOK_ID,
    quadrantTitles: [...QUADRANT_TITLES]
  }
}

/**
 * 加载用户配置：云端文档缺失/非法字段逐项回落默认值，任何情况不阻塞启动
 */
export async function loadUserConfig(): Promise<UserConfig> {
  const doc: UserDoc | null = await queryUserConfig()
  if (!doc) {
    return getDefaultUserConfig()
  }
  const themeKey = toValidTheme(doc.themeKey) ?? DEFAULT_THEME
  const titles =
    Array.isArray(doc.quadrantTitles) &&
    doc.quadrantTitles.length === QUADRANT_TITLES.length &&
    doc.quadrantTitles.every(t => typeof t === 'string')
      ? doc.quadrantTitles
      : [...QUADRANT_TITLES]
  return {
    themeKey,
    defaultBookId: typeof doc.defaultBookId === 'string' && doc.defaultBookId ? doc.defaultBookId : BOOK_ID,
    quadrantTitles: [...titles]
  }
}
