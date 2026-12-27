/**
 * M01 封面页 [SPEC S-01 / M01 / A1-09 / S-14 / D4 / A2-01]
 * M1 已交付：拟物封面 + count() 累计天数直查（onLoad/onShow 刷新）+ cache_theme_key 首帧主题
 * M2 D4 新增：开书动效编排（300ms 防重复点击）→ wx.redirectTo 单栈路由进入今日四象限页
 */
import { queryCoverTotal, queryUserConfig } from '../../utils/cloud'
import { BOOK_ID } from '../../utils/constants'
import { formatYearMonth, formatDaysText } from '../../utils/format'
import { calibrateThemeFromUser, getInitialTheme, themeClass, toValidTheme } from '../../utils/theme'
import { createOpenBook } from './open-book'

Page({
  data: {
    themeClass: 'theme-paper',
    yearMonth: '',
    daysText: '已记录 0 天',
    opening: false
  },

  openBook: null as ReturnType<typeof createOpenBook> | null,

  onLoad() {
    // S-14/E1：首帧同步读取本地 cache_theme_key 渲染主题，消除冷启动主题闪烁
    this.openBook = createOpenBook({
      onPhaseChange: p => {
        if (p === 'animating') this.setData({ opening: true })
      },
      // §6.10 单栈路由：开书动效 300ms 完成后 redirectTo 进入今日四象限页（页面栈深恒为 1）
      redirect: () => wx.redirectTo({ url: '/pages/diary/index' })
    })
    this.setData({
      themeClass: themeClass(getInitialTheme()),
      yearMonth: formatYearMonth(new Date())
    })
  },

  onShow() {
    // S-01：每次进入页面（onLoad/onShow）刷新累计记录天数
    this.refreshCover()
  },

  /** 点击封面：开书动效（动画期间重复点击由 open-book 状态机屏蔽，A2-01） */
  onBookTap() {
    if (this.openBook) this.openBook.request()
  },

  async refreshCover() {
    // 封面累计天数 = hasContent:true 文档数（前端直查 count()，O-02）；查询失败保持现状不伪装为 0
    const total = await queryCoverTotal(BOOK_ID)
    if (total !== null) {
      this.setData({ daysText: formatDaysText(total) })
    }
    // users 兜底校对（§4.4-15）：云端 users 读取返回时静默校对本地主题缓存与首帧主题
    const userDoc = await queryUserConfig()
    calibrateThemeFromUser(userDoc)
    const validTheme = toValidTheme(userDoc && userDoc.themeKey)
    if (validTheme && themeClass(validTheme) !== this.data.themeClass) {
      this.setData({ themeClass: themeClass(validTheme) })
    }
  }
})
