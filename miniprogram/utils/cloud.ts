/**
 * L3 数据访问层 [SPEC §4.1 L3 / §6.1 / §6.7 / C-09 / C-10 / O-02]
 * - 云函数调用封装：统一响应包装归一、callFunction 超时 10s 按 2002 同语义处理（禁止页面直接散调）
 * - 前端只读直查（4 类白名单中的 M1 所需 3 类）：条件查询免 openid 依赖，安全规则自动限定本人
 *   （M3 增补第 4 类：月历打点必须走云函数 diary-calendar，不得前端枚举整月）
 */

export interface CloudResponse<T> {
  errCode: number
  errMsg: string
  data: T | null
}

/** diary-save 响应 data（§6.3） */
export interface DiarySaveResult {
  date: string
  quadrantIndex: number
  hasContent: boolean
  sealed: boolean
}

/** diary-seal 响应 data（§6.4） */
export interface DiarySealResult {
  date: string
  sealed: boolean
}

/** diaries 文档（前端直查读取，§5.2） */
export interface DiaryDoc {
  _id: string
  date: string
  quadrantTitles: string[]
  quadrants: Array<{ content: string; images: string[] }>
  hasContent: boolean
  sealed: boolean
}

/** users 文档（前端直查读取，§5.1） */
export interface UserDoc {
  themeKey: string
  defaultBookId?: string
  quadrantTitles?: string[]
}

const CALL_TIMEOUT_MS = 10000

const NETWORK_ERROR_RESPONSE = { errCode: 2002, errMsg: '网络异常，请稍后重试', data: null }

/**
 * 云函数统一调用封装（§6.1）：
 * - 超时 10s / 调用失败 → 2002 同语义（草稿保留，可重试）
 * - 云端响应未按 { errCode, errMsg, data } 包装 → 归一 5001
 */
function callFunction<T>(name: string, data: object): Promise<CloudResponse<T>> {
  return new Promise(resolve => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      resolve({ ...NETWORK_ERROR_RESPONSE })
    }, CALL_TIMEOUT_MS)
    const finish = (res: { errCode: number; errMsg: string; data: T | null }) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(res)
    }
    wx.cloud
      .callFunction({ name, data })
      .then((res: any) => {
        const r = res && res.result
        if (r && typeof r.errCode === 'number') {
          finish({
            errCode: r.errCode,
            errMsg: typeof r.errMsg === 'string' ? r.errMsg : '',
            data: r.data === undefined ? null : r.data
          })
        } else {
          finish({ errCode: 5001, errMsg: '保存失败，请稍后重试', data: null })
        }
      })
      .catch(err => {
        // 诊断日志（真机 Console 可见）：区分超时/拒绝/其他调用失败，2002 同语义处理（草稿保留可重试）
        console.warn('[cloud] callFunction failed:', name, err)
        finish({ ...NETWORK_ERROR_RESPONSE })
      })
  })
}

/** diary-save 调用（§6.3） */
export function callDiarySave(params: {
  bookId: string
  date: string
  quadrantIndex: number
  content: string
}): Promise<CloudResponse<DiarySaveResult>> {
  return callFunction<DiarySaveResult>('diary-save', params)
}

/** diary-seal 调用（§6.4） */
export function callDiarySeal(params: {
  bookId: string
  date: string
}): Promise<CloudResponse<DiarySealResult>> {
  return callFunction<DiarySealResult>('diary-seal', params)
}

/**
 * 封面累计天数直查（C-10 ② / S-01 / A1-09）：
 * diaries.where({ bookId, hasContent: true }).count()
 * 查询失败返回 null（不伪装为 0，由调用方保持现状）
 */
export async function queryCoverTotal(bookId: string): Promise<number | null> {
  try {
    const db = wx.cloud.database()
    const res: any = await db
      .collection('diaries')
      .where({ bookId, hasContent: true })
      .count()
    return res && typeof res.total === 'number' ? res.total : null
  } catch (e) {
    console.warn('[cloud] queryCoverTotal failed', e)
    return null
  }
}

/**
 * 单日正文读取直查（C-10 ① / §6.7）：
 * diaries.where({ bookId, date }).limit(1).get()；数组为空即该日无记录（全空态）
 */
export async function querySingleDayDiary(bookId: string, date: string): Promise<DiaryDoc | null> {
  try {
    const db = wx.cloud.database()
    const res: any = await db
      .collection('diaries')
      .where({ bookId, date })
      .limit(1)
      .get()
    const list = res && (res.data as DiaryDoc[])
    return list && list.length > 0 ? list[0] : null
  } catch (e) {
    console.warn('[cloud] querySingleDayDiary failed', e)
    return null
  }
}

/**
 * users 配置读取直查（C-10 ④ / §6.7 / §5.1 兜底约定）：
 * users.limit(1).get()；为空/失败返回 null → 调用方使用本地默认配置，不阻塞启动
 */
export async function queryUserConfig(): Promise<UserDoc | null> {
  try {
    const db = wx.cloud.database()
    const res: any = await db
      .collection('users')
      .limit(1)
      .get()
    const list = res && (res.data as UserDoc[])
    return list && list.length > 0 ? list[0] : null
  } catch (e) {
    console.warn('[cloud] queryUserConfig failed', e)
    return null
  }
}
