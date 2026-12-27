/**
 * 四象限主视图纯逻辑（M02 内聚，L2）[SPEC S-02 / §2.1.1 / D-04 / S-03]
 * 职责：单日 4 象限渲染数据组装（标题快照、合并内容、空态文案、risky 角标数据）、
 *       全空判定（"今日封存"置灰数据源）。页面 WXML/setData 胶水不在此文件。
 */
import { EMPTY_QUADRANT_HINTS, QUADRANT_TITLES } from '../../utils/constants'
import { MergedQuadrant } from '../../utils/draft'

export interface QuadrantView {
  index: number
  title: string
  content: string
  empty: boolean
  emptyText: string
  risky: boolean
}

/** 标题快照合法性：长度 4 且全为字符串，否则回落默认（D-04） */
function safeTitles(titles?: string[]): string[] {
  if (
    Array.isArray(titles) &&
    titles.length === QUADRANT_TITLES.length &&
    titles.every(t => typeof t === 'string')
  ) {
    return titles
  }
  return [...QUADRANT_TITLES]
}

/**
 * 单日 4 象限渲染视图（S-02）：标题（当日快照优先）、合并内容、空态文案（§2.1.1 逐字）、
 * risky 敏感角标数据。empty 以 trim 口径判定（纯空白视为空）。
 */
export function buildQuadrantViews(mergedQuadrants: MergedQuadrant[], titles?: string[]): QuadrantView[] {
  const ts = safeTitles(titles)
  return mergedQuadrants.map((q, i) => ({
    index: i,
    title: ts[i],
    content: q.content,
    empty: q.content.trim().length === 0,
    emptyText: EMPTY_QUADRANT_HINTS[i],
    risky: q.risky === true
  }))
}

/** 四象限全空判定（S-03：全空时"今日封存"置灰；合并视图口径——本地未同步草稿也算内容） */
export function hasAnyQuadrantContent(mergedQuadrants: MergedQuadrant[]): boolean {
  return mergedQuadrants.some(q => q.content.trim().length > 0)
}
