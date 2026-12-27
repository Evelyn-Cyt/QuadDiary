/**
 * M02 四象限日记页 [SPEC S-02 / S-03 / S-06 / S-10 / §4.2 M02/M11 / A2-02~A2-13]
 *
 * M2 范围（D5/D6）：
 * - 2×2 主视图：云端数据 + 本地未同步草稿合并渲染（getMergedQuadrants）、空态文案（§2.1.1 逐字）、
 *   4 行截断、risky 敏感角标、标题快照；月份书签栏（M2 仅展示，月历抽屉属 M3）
 * - 底部操作栏双态：未封存"今日封存"（全空置灰+轻提示）/ 已封存"合上日记本"（合书 300ms 回封面）
 * - 封存仪式：前置拦截 risky（S-06 逐字提示）→ seal-flow 编排（等待队列清空 → diary-seal →
 *   轻震动 → 盖章 250ms → 停顿 300ms → 合书 300ms → redirectTo 封面，850ms 全屏交互锁）
 * - targetDate 锁定（onLoad 时锁定，S-10/R-08 跨零点不漂移；M2 本页恒为今日，翻页属 M3）
 * - onHide 尽力触发当日云端同步（A2-10）；diary-save 成功经 saveResultListener 刷新视图（§4.3-(2)）
 *
 * M3 范围（禁止在本阶段实现）：左右滑动翻页与游标分页、月历抽屉、主题面板、"回到今天"胶囊、
 * 跨零点前台轻提示、hasContent 翻转失效游标缓存。
 */
import { callDiarySeal, querySingleDayDiary } from '../../utils/cloud'
import { BOOK_ID, QUADRANT_TITLES } from '../../utils/constants'
import { formatLocalDate } from '../../utils/datetime'
import {
  DiarySaveResultPayload,
  flushAndSyncDay,
  getDraft,
  getMergedQuadrants,
  hasRiskyDraft,
  MergedQuadrant,
  setSaveResultListener
} from '../../utils/draft'
import { formatBookmarkDate, formatStampDate } from '../../utils/format'
import { getInitialTheme, themeClass } from '../../utils/theme'
import { deriveEditorSyncState } from '../../components/quadrant-editor/helpers'
import { createSealFlow, SealPhase } from './seal-flow'
import { buildQuadrantViews, hasAnyQuadrantContent, QuadrantView } from './view-model'

/** 合上日记本合书动画时长（ms），与 WXSS transition 一致（S-03：300ms） */
const CLOSE_BOOK_MS = 300

Page({
  data: {
    themeClass: 'theme-paper',
    bookmarkTitle: '',
    targetDate: '',
    quadrantViews: [] as QuadrantView[],
    sealed: false,
    hasAnyContent: false,
    stampText: '',
    // 编辑器弹层
    editorVisible: false,
    editorIndex: -1,
    editorTitle: '',
    editorContent: '',
    editorState: '',
    // 封存仪式
    sealing: false,
    sealPhase: 'idle' as SealPhase,
    closing: false
  },

  // ---- 页面实例态（非渲染数据） ----
  cloudContents: ['', '', '', ''] as string[],
  currentTitles: QUADRANT_TITLES.slice() as string[],
  merged: [] as MergedQuadrant[],
  sealFlow: null as ReturnType<typeof createSealFlow> | null,

  onLoad() {
    // S-10/R-08：targetDate 锁定（跨零点保存不漂移；M2 本页恒为今日）
    const targetDate = formatLocalDate(new Date())
    // 版本标记（真机验证用：Console 出现此行 = M2 修复代码已生效；消失 = IDE 未重新编译）
    console.log('[diary] page loaded (M2-fix-02 onEditorFinish-refresh + seal-loading)', targetDate)
    this.setData({
      targetDate,
      themeClass: themeClass(getInitialTheme()),
      bookmarkTitle: formatBookmarkDate(targetDate)
    })
    this.sealFlow = createSealFlow({
      waitForSyncQueue: () => flushAndSyncDay(BOOK_ID, this.data.targetDate),
      callSeal: () => callDiarySeal({ bookId: BOOK_ID, date: this.data.targetDate }),
      vibrate: () => wx.vibrateShort({ type: 'light' }),
      onPhase: p => this.onSealPhase(p),
      showToast: msg => wx.showToast({ title: msg, icon: 'none' }),
      // §6.10 单栈路由：封存仪式尾部合书后回封面（页面栈深恒为 1）
      redirectHome: () => wx.redirectTo({ url: '/pages/cover/index' })
    })
    // §4.3-(2)：以 diary-save 响应的 hasContent/sealed 刷新视图（印章、按钮双态、全空判定）
    setSaveResultListener(p => this.onDiarySaved(p))
  },

  onShow() {
    // 每次进入（开书/回进）加载当日数据并合并本地草稿
    this.loadDay()
  },

  onHide() {
    // S-05 ②/A2-10：切后台尽力触发当日云端同步（失败草稿保留，onShow 补传兜底）
    void flushAndSyncDay(BOOK_ID, this.data.targetDate)
  },

  onUnload() {
    setSaveResultListener(null)
  },

  async loadDay() {
    const doc = await querySingleDayDiary(BOOK_ID, this.data.targetDate)
    if (doc) {
      const quads = Array.isArray(doc.quadrants) ? doc.quadrants : []
      this.cloudContents = [0, 1, 2, 3].map(i => {
        const q = quads[i]
        return q && typeof q.content === 'string' ? q.content : ''
      })
      this.currentTitles =
        Array.isArray(doc.quadrantTitles) && doc.quadrantTitles.length === QUADRANT_TITLES.length
          ? doc.quadrantTitles.slice()
          : QUADRANT_TITLES.slice()
      this.refreshView(doc.sealed === true)
    } else {
      // 单日无记录（数组为空，§6.7 边界语义）→ 全空态渲染（合并本地未同步草稿）
      this.cloudContents = ['', '', '', '']
      this.currentTitles = QUADRANT_TITLES.slice()
      this.refreshView(false)
    }
  },

  refreshView(sealed: boolean) {
    const merged = getMergedQuadrants(BOOK_ID, this.data.targetDate, this.cloudContents)
    this.merged = merged
    this.setData({
      quadrantViews: buildQuadrantViews(merged, this.currentTitles),
      sealed,
      hasAnyContent: hasAnyQuadrantContent(merged),
      stampText: sealed ? formatStampDate(this.data.targetDate) : ''
    })
  },

  onDiarySaved(p: DiarySaveResultPayload) {
    if (p.bookId !== BOOK_ID || p.date !== this.data.targetDate) return
    // 同步成功：更新该象限云端内容快照（草稿已被清除，合并视图以云端为准），刷新派生态
    // （hasContent 翻转时失效游标锚点列表与预加载缓存属 M3 翻页范围）
    this.cloudContents[p.index] = p.content
    this.refreshView(p.sealed)
  },

  // ---- 主视图交互 ----

  onCardTap(e: WechatMiniprogram.TouchEvent) {
    if (this.data.editorVisible || this.data.sealing) return
    const index = Number(e.currentTarget.dataset.index)
    if (!(index >= 0 && index <= 3)) return
    // 草稿回显（§6.8：本地草稿优先于云端内容，保证弱网不丢字）
    const draft = getDraft(BOOK_ID, this.data.targetDate, index)
    // 防护：loadDay 未完成（merged 未重建）时点击卡片不崩，回落草稿/空串
    const fallback = this.merged[index] ? this.merged[index].content : ''
    const content = draft ? draft.content : fallback
    this.setData({
      editorVisible: true,
      editorIndex: index,
      editorTitle: this.currentTitles[index],
      editorContent: content,
      editorState: deriveEditorSyncState(draft)
    })
  },

  /** §6.9 finish 事件：关闭弹层并**立即重建合并视图**（本地草稿优先于云端，§6.8 草稿回显） */
  onEditorFinish() {
    this.setData({ editorVisible: false, editorIndex: -1 })
    // 根因修复（M2 真机调试-01 问题 1/2）：主视图不得唯一依赖 diary-save 成功回调刷新——
    // 冷启动/弱网下 diary-save 可能延迟或失败（2002），关闭弹层此刻即重建 merged：
    // 保存成功 → 草稿清除后回调再刷新为云端值；保存失败 → 草稿保留在此处即正确展示
    this.refreshView(this.data.sealed)
  },

  // ---- 封存仪式（S-06 / D6） ----

  onSealTap() {
    if (this.data.sealing || this.data.closing) return
    // A2-06：四象限全空置灰，点击轻提示，不发起 diary-seal
    if (!this.data.hasAnyContent) {
      wx.showToast({ title: '先随便写一点再封存吧～', icon: 'none' })
      return
    }
    // S-06 逐字：当日存在 risky:true 草稿时直接阻断封存并提示
    if (hasRiskyDraft(BOOK_ID, this.data.targetDate)) {
      wx.showToast({ title: '存在未通过安全检测的内容，请修改后再封存', icon: 'none' })
      return
    }
    // seal-flow 内部：等待同步队列清空 → diary-seal → 动效编排（loading 防连点由 flow 内部锁承担）
    if (this.sealFlow) this.sealFlow.start()
  },

  onSealPhase(p: SealPhase) {
    // preparing/calling：按钮 loading；stamped/paused/closing：动效 + 全屏交互锁（A2-08）
    // failed：解除 loading 停留主视图；done：redirectHome 已由 flow 执行
    this.setData({
      sealPhase: p,
      sealing:
        p === 'preparing' || p === 'calling' || p === 'stamped' || p === 'paused' || p === 'closing'
    })
    // 封存过程阶段反馈（M2 真机调试-01 问题 4：preparing 串行补传耗时较长，需明确文案避免"无感缓冲"）
    if (p === 'preparing') {
      wx.showLoading({ title: '正在保存日记…', mask: true })
    } else if (p === 'calling') {
      wx.showLoading({ title: '正在封存…', mask: true })
    } else if (p === 'stamped') {
      // 动效开始，撤去 loading；盖章瞬间锁定印章文案（动效印章与后续常驻印章同源）
      wx.hideLoading()
      this.setData({ stampText: formatStampDate(this.data.targetDate) })
    } else if (p === 'failed') {
      // 先撤 loading 再 Toast（同一原生层，顺序由 onPhase 先于 flow 内 showToast 保证）
      wx.hideLoading()
    }
  },

  /** S-03/A2-09："合上日记本"（已封存态）：合书 300ms → redirectTo 回封面，不重复盖章 */
  onCloseTap() {
    if (this.data.closing || this.data.sealing) return
    this.setData({ closing: true })
    setTimeout(() => wx.redirectTo({ url: '/pages/cover/index' }), CLOSE_BOOK_MS)
  },

  noop() {
    // 850ms 封存交互锁期间吞掉点击/滑动（A2-08）
  }
})
