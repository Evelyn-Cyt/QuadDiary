/**
 * 四象限主视图纯逻辑测试 [SPEC S-02 / §2.1.1 / S-03 / A2-02 / A2-06]
 */
import {
  buildQuadrantViews,
  hasAnyQuadrantContent,
  QuadrantView
} from '../../../miniprogram/pages/diary/view-model'
import { MergedQuadrant } from '../../../miniprogram/utils/draft'

const CLOUD = ['a', '', 'c', '']

function merged(overrides: Partial<Record<number, Partial<MergedQuadrant>>> = {}): MergedQuadrant[] {
  const base: MergedQuadrant[] = [0, 1, 2, 3].map(i => ({
    content: CLOUD[i],
    risky: false,
    hasDraft: false
  }))
  for (const k of Object.keys(overrides)) {
    base[Number(k)] = { ...base[Number(k)], ...overrides[Number(k)] }
  }
  return base
}

describe('buildQuadrantViews（S-02 主视图渲染数据组装）', () => {
  test('默认标题 + 云端内容 + 空态文案逐字（§2.1.1）', () => {
    const views = buildQuadrantViews(merged())
    expect(views.map(v => v.title)).toEqual(['时间轴', '吃了么', '碎碎念', '感恩日记'])
    expect(views.map(v => v.content)).toEqual(['a', '', 'c', ''])
    expect(views.map(v => v.empty)).toEqual([false, true, false, true])
    expect(views.map(v => v.emptyText)).toEqual([
      '记下今天做过的一两件事就好～',
      '三餐或零食，随便记一笔～',
      '脑海里闪过的想法都可以放这里～',
      '今天有没有一件值得开心的小事？'
    ])
  })

  test('本地未同步草稿合并展示 + risky 透出（A2-02：弱网/risky 卡片展示本地草稿与敏感角标数据）', () => {
    const views = buildQuadrantViews(
      merged({
        1: { content: '本地草稿内容', hasDraft: true },
        2: { content: '违规草稿', risky: true, hasDraft: true }
      })
    )
    expect(views[1].content).toBe('本地草稿内容')
    expect(views[2].risky).toBe(true)
    expect(views[0].risky).toBe(false)
  })

  test('云端 quadrantTitles 快照优先，非法快照回落默认（D-04）', () => {
    const custom = ['甲', '乙', '丙', '丁']
    expect(buildQuadrantViews(merged(), custom).map(v => v.title)).toEqual(custom)
    expect(buildQuadrantViews(merged(), ['只', '有', '三']).map(v => v.title)).toEqual([
      '时间轴', '吃了么', '碎碎念', '感恩日记'
    ])
  })

  test('纯空白内容判定为空态（trim 口径）', () => {
    const views = buildQuadrantViews(merged({ 0: { content: '   ' } }))
    expect(views[0].empty).toBe(true)
    expect(views[0].content).toBe('   ')
  })

  test('视图索引位与象限一一对应（D-02）', () => {
    const views: QuadrantView[] = buildQuadrantViews(merged())
    expect(views.map(v => v.index)).toEqual([0, 1, 2, 3])
  })
})

describe('hasAnyQuadrantContent（S-03/A2-06：全空时"今日封存"置灰判定）', () => {
  test('四象限全空（空串/纯空白）→ false', () => {
    expect(hasAnyQuadrantContent(merged({ 0: { content: '  ' }, 1: { content: '' }, 2: { content: '' }, 3: { content: '' } }))).toBe(false)
  })

  test('任一象限有非空内容（含本地草稿）→ true', () => {
    expect(hasAnyQuadrantContent(merged())).toBe(true)
    expect(hasAnyQuadrantContent(merged({ 3: { content: '草稿', hasDraft: true } }))).toBe(true)
  })
})
