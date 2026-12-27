/**
 * M1 单元测试公共工具：wx 存储 Mock、微任务冲刷、diary-save 成功响应构造
 */

export interface WxStorageMock {
  getStorageSync: jest.Mock
  setStorageSync: jest.Mock
  removeStorageSync: jest.Mock
  getStorageInfoSync: jest.Mock
  __store: Map<string, any>
}

/** 基于内存 Map 的 wx 存储 Mock（getStorageSync 缺失键返回 ''，与真机语义一致） */
export function createWxStorageMock(): WxStorageMock {
  const store = new Map<string, any>()
  return {
    __store: store,
    getStorageSync: jest.fn((key: string) => (store.has(key) ? store.get(key) : '')),
    setStorageSync: jest.fn((key: string, value: any) => {
      store.set(key, value)
    }),
    removeStorageSync: jest.fn((key: string) => {
      store.delete(key)
    }),
    getStorageInfoSync: jest.fn(() => ({ keys: Array.from(store.keys()) }))
  }
}

/** 以默认结构写入一条草稿（可覆盖字段） */
export function seedDraft(key: string, entry: Record<string, any> = {}): void {
  const wx = (globalThis as any).wx
  wx.__store.set(key, { content: '', updatedAt: 1, synced: false, risky: false, ...entry })
}

/** 冲刷若干轮微任务，使串行队列/补传 IIFE 走完当前步骤 */
export async function flushMicrotasks(turns = 16): Promise<void> {
  for (let i = 0; i < turns; i++) {
    await Promise.resolve()
  }
}

/** diary-save 成功响应（统一包装结构见 §6.1） */
export function okDiarySaveResult(
  date: string,
  quadrantIndex: number,
  hasContent: boolean,
  sealed: boolean
) {
  return {
    result: {
      errCode: 0,
      errMsg: 'ok',
      data: { date, quadrantIndex, hasContent, sealed }
    }
  }
}

const pad = (n: number) => String(n).padStart(2, '0')

/** UTC 当前日期 + offsetDays 天的 'YYYY-MM-DD'（用于 R-09 未来日期容差用例） */
export function utcDateStr(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86400000)
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}
