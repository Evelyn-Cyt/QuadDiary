/**
 * 展示格式化 [SPEC S-01 / S-02 / E2 修订]
 */

const pad = (n: number) => String(n).padStart(2, '0')

/** 星期中文名，getDay() 0~6 依次映射（周日~周六） */
const WEEKDAY_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const

/** 封面当前年月装饰：'YYYY年M月' */
export function formatYearMonth(d: Date): string {
  return `${d.getFullYear()}年${d.getMonth() + 1}月`
}

/** 封面累计天数文案：0 天展示"已记录 0 天"（E2 修订口径，逐字固定） */
export function formatDaysText(total: number): string {
  return `已记录 ${total} 天`
}

/**
 * 四象限页顶部月份书签栏日期标题（S-02）：
 * 'YYYY-MM-DD' → 'YYYY年 M月 D日 周X'（月/日不补零；'▾' 展开箭头由 WXML 单独渲染）
 */
export function formatBookmarkDate(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!m) return ''
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}年 ${d.getMonth() + 1}月 ${d.getDate()}日 ${WEEKDAY_NAMES[d.getDay()]}`
}

/** 当日日期印章（S-02/A2-09）：'YYYY-MM-DD' → 'M月D日' */
export function formatStampDate(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!m) return ''
  return `${Number(m[2])}月${Number(m[3])}日`
}
