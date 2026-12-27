/**
 * 日期服务（M11 内聚工具部分）[SPEC D-01 / R-08]
 * date 取本地自然日 'YYYY-MM-DD'，字典序即时间序；所有跨零点场景通过锁定 targetDate 消除漂移
 */

const pad = (n: number) => String(n).padStart(2, '0')

/** 本地自然日格式化：'YYYY-MM-DD'（本地时区，无 UTC 偏移） */
export function formatLocalDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
