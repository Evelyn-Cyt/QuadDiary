/**
 * 数据模型与常量基线 [SPEC D-02 / D-03 / D-04 / D-05 / C-04 / §2.3]
 * P0 冻结基线：禁止在本文件之外散落同语义常量
 */

/** P0 单本日记本标识（D-02，P1 多本零迁移扩展预留） */
export const BOOK_ID = 'default'

/** 四象限数量，索引位 0~3 依次为：时间轴 / 吃了么 / 碎碎念 / 感恩日记 */
export const QUADRANT_COUNT = 4

/** quadrantTitles 默认快照（D-04，P0 不开放修改 UI；写入日记文档作为当日快照） */
export const QUADRANT_TITLES = ['时间轴', '吃了么', '碎碎念', '感恩日记'] as const

/** 空态引导文案（§2.1.1 逐字固定，不得改写），索引位与象限一一对应 */
export const EMPTY_QUADRANT_HINTS = [
  '记下今天做过的一两件事就好～',
  '三餐或零食，随便记一笔～',
  '脑海里闪过的想法都可以放这里～',
  '今天有没有一件值得开心的小事？'
] as const

/** 单象限纯文本上限（D-03，前后端同口径：content.length ≤ 500） */
export const CONTENT_MAX = 500

/** P0 图片象限恒为空（C-04/X-03：图片工具栏与预览区仅占位，不渲染、不上传） */
export const IMAGE_ENABLED_QUADRANTS: readonly number[] = []

/** 主题枚举（D-05），默认 paper */
export type ThemeKey = 'paper' | 'gray' | 'pink' | 'green'

export const THEME_KEYS: readonly ThemeKey[] = ['paper', 'gray', 'pink', 'green']

export const DEFAULT_THEME: ThemeKey = 'paper'

/** 主题本地缓存键（S-14/E1：冷启动首帧防 FOUC） */
export const THEME_CACHE_KEY = 'cache_theme_key'
