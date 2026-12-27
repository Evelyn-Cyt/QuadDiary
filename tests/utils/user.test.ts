/**
 * users 兜底约定测试 [SPEC S-14 / §5.1 兜底约定]
 * 前端直查 users.limit(1).get() 结果为空 → 直接使用本地默认配置，不阻塞启动
 */
jest.mock('../../miniprogram/utils/cloud', () => ({
  queryUserConfig: jest.fn(),
  querySingleDayDiary: jest.fn(),
  queryCoverTotal: jest.fn(),
  callDiarySave: jest.fn()
}))

import { queryUserConfig } from '../../miniprogram/utils/cloud'
import { getDefaultUserConfig, loadUserConfig } from '../../miniprogram/utils/user'

const mockQuery = queryUserConfig as jest.Mock

describe('getDefaultUserConfig（本地默认配置）', () => {
  test('默认 paper / default / 固定四标题', () => {
    expect(getDefaultUserConfig()).toEqual({
      themeKey: 'paper',
      defaultBookId: 'default',
      quadrantTitles: ['时间轴', '吃了么', '碎碎念', '感恩日记']
    })
  })

  test('quadrantTitles 返回副本，修改不影响常量基线', () => {
    const cfg = getDefaultUserConfig()
    cfg.quadrantTitles[0] = '被改掉'
    expect(getDefaultUserConfig().quadrantTitles[0]).toBe('时间轴')
  })
})

describe('loadUserConfig（users 兜底）', () => {
  beforeEach(() => {
    mockQuery.mockReset()
  })

  test('users 文档不存在（空数组）→ 本地默认配置，不阻塞（§5.1）', async () => {
    mockQuery.mockResolvedValue(null)
    await expect(loadUserConfig()).resolves.toEqual({
      themeKey: 'paper',
      defaultBookId: 'default',
      quadrantTitles: ['时间轴', '吃了么', '碎碎念', '感恩日记']
    })
  })

  test('users 文档存在 → 映射云端配置', async () => {
    mockQuery.mockResolvedValue({
      themeKey: 'green',
      defaultBookId: 'default',
      quadrantTitles: ['时间轴', '吃了么', '碎碎念', '感恩日记']
    })
    const cfg = await loadUserConfig()
    expect(cfg.themeKey).toBe('green')
    expect(cfg.defaultBookId).toBe('default')
  })

  test('themeKey 非法（枚举外）→ 回落 paper', async () => {
    mockQuery.mockResolvedValue({ themeKey: 'blue', defaultBookId: 'default', quadrantTitles: [] })
    const cfg = await loadUserConfig()
    expect(cfg.themeKey).toBe('paper')
  })

  test('quadrantTitles 结构非法（长度≠4）→ 回落默认标题', async () => {
    mockQuery.mockResolvedValue({ themeKey: 'paper', defaultBookId: 'default', quadrantTitles: ['只有一条'] })
    const cfg = await loadUserConfig()
    expect(cfg.quadrantTitles).toEqual(['时间轴', '吃了么', '碎碎念', '感恩日记'])
  })

  test('defaultBookId 缺失 → 回落 default（D-02）', async () => {
    mockQuery.mockResolvedValue({ themeKey: 'paper', quadrantTitles: ['时间轴', '吃了么', '碎碎念', '感恩日记'] })
    const cfg = await loadUserConfig()
    expect(cfg.defaultBookId).toBe('default')
  })
})
