/**
 * 云函数 diary-seal [SPEC §6.4 / R-03 / R-09 / C-11 / M08]
 *
 * 处理顺序（契约固定，不得调整）：
 * ① 参数校验（bookId='default'；date 匹配 YYYY-MM-DD 真实日历日且不晚于 UTC 当前日期 + 1 天容差）
 * ② 读取当日文档，校验存在且 hasContent === true（至少 1 个非空白字符），否则 3001
 * ③ 幂等短路：若 sealed === true 直接返回成功（不重复复核与写库）
 * ④ 将 4 象限非空 content 以 \n 拼接后调用 msgSecCheck v2.0 复核
 *    （合并总长 ≤ 2003 字符 = 4×500 + 3，低于单次 2500 字上限）
 * ⑤ 更新 sealed: true
 *
 * 统一响应包装：{ errCode, errMsg, data }（§6.1）；错误码 1001/3001/2001/2002/5001（§6.2 逐字采用）
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

const db = cloud.database()

const BOOK_ID = 'default'
const QUADRANT_COUNT = 4
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

// ---- 统一响应包装（§6.1 / §6.2 错误码与文案逐字采用） ----

function ok(data) {
  return { errCode: 0, errMsg: 'ok', data }
}

function fail(errCode, errMsg) {
  return { errCode, errMsg, data: null }
}

// ---- 参数校验工具（与 diary-save 同口径） ----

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

/** R-09：最大可封存日期 = UTC 当前日期 + 1 天（容差覆盖全球最东时区 UTC+14） */
function maxAllowedDate(now) {
  const d = new Date(now.getTime() + 24 * 60 * 60 * 1000)
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** doc(_id).get() 对不存在文档可能返回空 data 或抛异常（与 diary-save 同口径） */
function isDocNotFoundError(err) {
  if (!err) return false
  if (err.errCode === -502004) return true
  const msg = String(err.errMsg || err.message || '')
  return msg.indexOf('not exist') !== -1
}

/**
 * 内容安全检测（C-11）：严格区分"检测未通过"（2001）与"检测服务超时/异常"（2002），
 * 两者均阻断置位、任何情况下不放行未检内容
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

// ---- 主入口 ----

exports.main = async (event) => {
  try {
    const wxContext = cloud.getWXContext()
    const openid = wxContext && wxContext.OPENID
    if (!openid) return fail(5001, '保存失败，请稍后重试')

    const bookId = event && event.bookId
    const date = event && event.date

    // ① 参数校验（含 R-09 未来日期容差）
    if (bookId !== BOOK_ID) return fail(1001, '参数错误，请检查后重试')
    if (!isValidDate(date)) return fail(1001, '参数错误，请检查后重试')
    if (date > maxAllowedDate(new Date())) return fail(1001, '参数错误，请检查后重试')

    // ② 读取当日文档，校验存在且 hasContent === true（至少 1 个非空白字符），否则 3001
    const _id = `${openid}_${bookId}_${date}`
    const col = db.collection('diaries')
    let doc = null
    try {
      const res = await col.doc(_id).get()
      doc = res && res.data
    } catch (err) {
      if (!isDocNotFoundError(err)) throw err
      doc = null
    }
    if (!doc || doc.hasContent !== true) return fail(3001, '先随便写一点再封存吧～')

    // ③ 幂等短路：已封存直接返回成功，不重复复核与写库
    if (doc.sealed === true) return ok({ date, sealed: true })

    // ④ 内容安全复核：4 象限非空 content 以 \n 拼接（索引顺序，空白象限跳过）
    const quadrants = Array.isArray(doc.quadrants) ? doc.quadrants : []
    const combined = []
    for (let i = 0; i < QUADRANT_COUNT; i++) {
      const q = quadrants[i]
      if (q && typeof q.content === 'string' && q.content.trim().length > 0) {
        combined.push(q.content)
      }
    }
    const joined = combined.join('\n')
    if (joined.trim().length === 0) return fail(3001, '先随便写一点再封存吧～')

    const checkResult = await secCheck(openid, joined)
    if (checkResult === 2001) return fail(2001, '当日内容包含敏感信息，请检查修改后再封存')
    if (checkResult === 2002) return fail(2002, '网络异常，请稍后重试')

    // ⑤ 置 sealed: true（局部更新，不触碰其他字段）
    await col.doc(_id).update({ data: { sealed: true, updatedAt: new Date() } })

    return ok({ date, sealed: true })
  } catch (err) {
    console.error('diary-seal internal error', err)
    return fail(5001, '保存失败，请稍后重试')
  }
}
