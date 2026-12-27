/**
 * QuadDiary 小程序入口 [SPEC C-02 / S-05 ③ / R-06]
 * onLaunch：云开发初始化（缺省使用账号默认云环境；如需指定环境请在 env 中填写环境 ID）
 * onShow：全局单飞静默补传（覆盖冷启动与任意页面热切回，不阻塞 UI）
 */
import { onAppShowBackfill } from './utils/draft'

App({
  onLaunch() {
    if (!wx.cloud) {
      console.error('当前基础库过低，不支持云开发能力，请升级基础库（C-08）')
      return
    }
    wx.cloud.init({
      // env 未指定时使用云开发默认环境；多环境账号请在此固定环境 ID
      traceUser: true
    })
  },

  onShow() {
    // 补传流（§4.3-(7)）：扫描 synced:false 且未 risky 的草稿，同日串行重发，全程静默
    onAppShowBackfill()
  }
})
