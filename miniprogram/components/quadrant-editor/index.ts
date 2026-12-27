/**
 * M03 象限编辑器组件 [SPEC S-04 / §6.8 / §6.9 / A2-03~05 / A2-12 / A2-13]
 * - 全屏/半屏平滑弹层（半屏 85vh，translateY 过渡）
 * - 顶部展示象限标题与锁定日期 targetDate（S-10/R-08：由页面锁定传入，跨零点不漂移）
 * - 纯文本 ≤500 字（textarea maxlength + clampInput 兜底），右下角实时计数 x/500
 * - 同步状态三态：已暂存本地 / 保存中… / 已保存（经 draft.setSyncStateListener 驱动，A2-04）
 * - 点击"完成"或顶部拖拽区向下轻扫（deltaY ≥ 60px 且 |deltaY| > |deltaX|，A2-05）收起：
 *   同步收起键盘 → 立即触发云端同步（flushAndSyncDraft）→ 上报 finish（§6.9 负载逐字）
 * - 打开时自动聚焦键盘（A2-03）；正文区保留原生滚动（仅拖拽区绑手势）
 * - 底部图片工具栏与预览区占位容器存在但不渲染（C-04/X-03，A2-13）；无"放弃修改"入口（F-02）
 */
import { BOOK_ID, CONTENT_MAX } from '../../utils/constants'
import {
  flushAndSyncDraft,
  setSyncStateListener,
  stageDraft,
  SyncState
} from '../../utils/draft'
import {
  canCollapseGesture,
  clampInput,
  formatCount,
  SYNC_STATE_LABELS
} from './helpers'

/** 弹层收起动画时长（ms），与 WXSS transition 一致 */
const COLLAPSE_ANIM_MS = 300
/** 自动聚焦延迟（ms）：待弹层展开后再聚焦键盘 */
const FOCUS_DELAY_MS = 250

Component({
  properties: {
    visible: {
      type: Boolean,
      value: false
    },
    index: {
      type: Number,
      value: -1
    },
    title: {
      type: String,
      value: ''
    },
    targetDate: {
      type: String,
      value: ''
    },
    /** 回显内容（页面已按"本地草稿优先于云端"计算，§6.8 草稿回显） */
    initialContent: {
      type: String,
      value: ''
    },
    /** 初始三态文案（deriveEditorSyncState 计算结果） */
    initialState: {
      type: String,
      value: ''
    }
  },

  data: {
    content: '',
    count: '0/500',
    stateLabel: '',
    focus: false,
    closing: false,
    /** 下扫手势起点（拖拽区 touchstart 记录，A2-05） */
    gestureStartX: 0,
    gestureStartY: 0
  },

  observers: {
    visible(open: boolean) {
      if (open) {
        this.setData({
          content: this.properties.initialContent,
          count: formatCount(this.properties.initialContent.length),
          stateLabel: this.properties.initialState,
          closing: false
        })
        // A2-03：自动聚焦键盘（延迟至弹层展开后）
        setTimeout(() => {
          if (this.properties.visible && !this.data.closing) {
            this.setData({ focus: true })
          }
        }, FOCUS_DELAY_MS)
      } else {
        this.setData({ focus: false })
      }
    }
  },

  lifetimes: {
    attached() {
      // 三态监听（§6.8）：仅响应当前编辑象限的同步状态流转
      setSyncStateListener(ref => {
        if (
          ref.bookId !== BOOK_ID ||
          ref.index !== this.properties.index ||
          ref.date !== this.properties.targetDate
        ) {
          return
        }
        this.setData({ stateLabel: SYNC_STATE_LABELS[ref.state as SyncState] })
        // §6.9 syncstate 事件（负载 { state } 逐字）
        this.triggerEvent('syncstate', { state: ref.state })
      })
    },
    detached() {
      setSyncStateListener(null)
    }
  },

  methods: {
    onInput(e: WechatMiniprogram.TextareaInput) {
      const content = clampInput(e.detail.value, CONTENT_MAX)
      this.setData({ content, count: formatCount(content.length) })
      // P-05：1s 防抖本地暂存（synced:false）；用户重新编辑时 draft 内部重置 risky（§5.3）
      stageDraft(BOOK_ID, this.properties.targetDate, this.properties.index, content)
    },

    onDragStart(e: WechatMiniprogram.TouchEvent) {
      const t = e.touches[0]
      this.setData({ gestureStartX: t.clientX, gestureStartY: t.clientY })
    },

    onDragMove(e: WechatMiniprogram.TouchEvent) {
      if (this.data.closing) return
      const t = e.touches[0]
      const dx = t.clientX - this.data.gestureStartX
      const dy = t.clientY - this.data.gestureStartY
      if (canCollapseGesture(dx, dy)) {
        this.collapse()
      }
    },

    /** 点击"完成"收起（A2-05） */
    onFinishTap() {
      this.collapse()
    },

    /**
     * 收起（一次）：同步收起键盘 → 立即触发云端同步（S-04 收起立即触发）
     * → 下滑动画后上报 finish（§6.9 负载 { index, content, targetDate } 逐字）
     */
    collapse() {
      if (this.data.closing) return
      this.setData({ focus: false, closing: true })
      flushAndSyncDraft(BOOK_ID, this.properties.targetDate, this.properties.index)
      setTimeout(() => {
        this.setData({ closing: false })
        this.triggerEvent('finish', {
          index: this.properties.index,
          content: this.data.content,
          targetDate: this.properties.targetDate
        })
      }, COLLAPSE_ANIM_MS)
    },

    noop() {
      // 阻止冒泡/穿透占位
    }
  }
})
