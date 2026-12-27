/**
 * 云函数 diary-save [SPEC §6.3 / R-01 / R-02 / R-07 / R-08 / R-09 / C-11 / C-12 / C-13]
 *
 * 处理顺序（契约固定，不得调整）：
 * ① 参数校验（bookId='default'；date 匹配 YYYY-MM-DD 且不晚于 UTC 当前日期 + 1 天容差；
 *    quadrantIndex ∈ {0,1,2,3}；content 为 string）
 * ② 字数校验 content.length ≤ 500（JS 字符串 length 口径，前后端一致）
 * ③ 若 content.trim().length > 0 调 msgSecCheck v2.0（version:2、openid、scene:4），空白文本跳过检测
 * ④ db.runTransaction 事务内 doc(_id).get()（显式捕获"文档不存在"异常视为新建）
 * ⑤ 内存合并当前象限
 * ⑥ 重算 hasContent（任一象限 content.trim().length > 0）
 * ⑦ hasContent === false 时联动 sealed = false（清空联动）
 * ⑧ 事务内 add()（完整结构+当日标题快照）或 update()（路径语法局部更新，禁止 doc.set 全量覆盖）
 *
 * 统一响应包装：{ errCode, errMsg, data }（§6.1）；错误码 1001/1002/2001/2002/5001（§6.2 逐字采用）
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

const db = cloud.database()

const BOOK_ID = 'default'
const QUADRANT_COUNT = 4
const DEFAULT_QUADRANT_TITLES = ['时间轴', '吃了么', '碎碎念', '感恩日记']
const CONTENT_MAX = 500
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

// ---- 统一响应包装（§6.1 / §6.2 错误码与文案逐字采用） ----

function ok(data) {
  return { errCode: 0, errMsg: 'ok', data }
}

function fail(errCode, errMsg) {
  return { errCode, errMsg, data: null }
}

// ---- 参数校验工具 ----

/** 'YYYY-MM-DD' 且为真实日历日期（字典序即时间序，D-01） */
function isValidDate(s) {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false
  const parts = s.split('-')
  const y = Number(parts[0])
  const m = Number(parts[1])
  const d = Number(parts[2])
  if (m < 1 || m > 12 || d < 1) return false
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return d <= daysInMonth
}

/** R-09：最大可写日期 = UTC 当前日期 + 1 天（容差覆盖全球最东时区 UTC+14） */
function maxAllowedDate(now) {
  const d = new Date(now.getTime() + 24 * 60 * 60 * 1000)
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/**
 * 事务内 doc(_id).get() 对不存在文档会抛异常（C-12）：
 * 以 errCode -502004 或 errMsg/message 含 "not exist" 判定为"文档不存在"
 */
function isDocNotFoundError(err) {
  if (!err) return false
  if (err.errCode === -502004) return true
  const msg = String(err.errMsg || err.message || '')
  return msg.indexOf('not exist') !== -1
}

/**
 * 内容安全检测（C-11）：严格区分"检测未通过"（2001）与"检测服务超时/异常"（2002），
 * 两者均阻断入库、任何情况下不放行未检内容
 * @returns {Promise<number>} 0 通过 / 2001 未通过 / 2002 超时或异常
 */
async function secCheck(openid, content) {
  try {
    const res = await cloud.openapi.security.msgSecCheck({
      version: 2,
      openid,
      scene: 4,
      content
    })
    if (res && res.errCode === 87014) return 2001
    const suggest = res && res.result && res.result.suggest
    if (suggest && suggest !== 'pass') return 2001
    return 0
  } catch (err) {
    if (err && (err.errCode === 87014 || String(err.errMsg || '').indexOf('87014') !== -1)) {
      return 2001
    }
    return 2002
  }
}

/**
 * 事务内读-合-写（④~⑧）。事务回调 resolve 即提交、throw 即回滚；
 * 返回 { hasContent, sealed } 供响应 data 使用
 */
async function runSaveTransaction(ctx) {
  return await db.runTransaction(async transaction => {
    const col = transaction.collection('diaries')
    let oldDoc = null
    try {
      const res = await col.doc(ctx._id).get()
      oldDoc = res && res.data
    } catch (err) {
      if (!isDocNotFoundError(err)) throw err
      oldDoc = null // 显式捕获"文档不存在"异常并视为新建走 add()
    }

    // ⑤ 内存合并 4 象限全集（hasContent/sealed 是依赖全集状态的派生字段）
    const quadrants = []
    for (let i = 0; i < QUADRANT_COUNT; i++) {
      const q = oldDoc && oldDoc.quadrants && oldDoc.quadrants[i]
      quadrants.push({
        content: q && typeof q.content === 'string' ? q.content : '',
        images: q && Array.isArray(q.images) ? q.images : []
      })
    }
    let sealed = oldDoc ? oldDoc.sealed === true : false
    const titles = oldDoc && Array.isArray(oldDoc.quadrantTitles) ? oldDoc.quadrantTitles : DEFAULT_QUADRANT_TITLES

    quadrants[ctx.quadrantIndex].content = ctx.content

    // ⑥ 重算 hasContent：任一象限 content.trim().length > 0
    const hasContent = quadrants.some(q => q.content.trim().length > 0)
    // ⑦ 清空联动：hasContent === false 时 sealed 自动置 false
    if (!hasContent) sealed = false

    // ⑧ 落库：存在则路径语法局部更新（仅写对应索引位，杜绝跨象限丢数据）；不存在则 add() 完整结构
    if (oldDoc) {
      await col.doc(ctx._id).update({
        data: {
          ['quadrants.' + ctx.quadrantIndex + '.content']: ctx.content,
          hasContent,
          sealed,
          updatedAt: ctx.now
        }
      })
    } else {
      await col.add({
        data: {
          _id: ctx._id,
          _openid: ctx.openid,
          bookId: ctx.bookId,
          date: ctx.date,
          quadrantTitles: titles,
          quadrants,
          hasContent,
          sealed,
          createdAt: ctx.now,
          updatedAt: ctx.now
        }
      })
    }
    return { hasContent, sealed }
  })
}

// ---- 主入口 ----

exports.main = async (event) => {
  try {
    const wxContext = cloud.getWXContext()
    const openid = wxContext && wxContext.OPENID
    if (!openid) return fail(5001, '保存失败，请稍后重试')

    const bookId = event && event.bookId
    const date = event && event.date
    const quadrantIndex = event && event.quadrantIndex
    const content = event && event.content

    // ① 参数校验（含 R-09 未来日期容差）
    if (bookId !== BOOK_ID) return fail(1001, '参数错误，请检查后重试')
    if (!isValidDate(date)) return fail(1001, '参数错误，请检查后重试')
    if (date > maxAllowedDate(new Date())) return fail(1001, '参数错误，请检查后重试')
    if (!Number.isInteger(quadrantIndex) || quadrantIndex < 0 || quadrantIndex >= QUADRANT_COUNT) {
      return fail(1001, '参数错误，请检查后重试')
    }
    if (typeof content !== 'string') return fail(1001, '参数错误，请检查后重试')

    // ② 字数校验（JS 字符串 length 口径）
    if (content.length > CONTENT_MAX) return fail(1002, '内容超出 500 字上限，请精简后再保存')

    // ③ 内容安全检测：非空白正文全检，空白文本跳过（无 UGC 风险，保障清空联动可用）
    if (content.trim().length > 0) {
      const checkResult = await secCheck(openid, content)
      if (checkResult === 2001) return fail(2001, '内容包含敏感信息，请修改后保存')
      if (checkResult === 2002) return fail(2002, '网络异常，请稍后重试')
    }

    // ④~⑧ 事务读-合-写；复合主键 ${_openid}_${bookId}_${date} 天然防重（C-13）
    const _id = `${openid}_${bookId}_${date}`
    const result = await runSaveTransaction({
      _id,
      openid,
      bookId,
      date,
      quadrantIndex,
      content,
      now: new Date()
    })

    return ok({
      date,
      quadrantIndex,
      hasContent: result.hasContent,
      sealed: result.sealed
    })
  } catch (err) {
    console.error('diary-save internal error', err)
    return fail(5001, '保存失败，请稍后重试')
  }
}
