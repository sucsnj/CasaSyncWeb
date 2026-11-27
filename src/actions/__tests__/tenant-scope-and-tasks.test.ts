import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/headers', () => ({ cookies: () => ({ getAll: () => [], set: vi.fn(), get: vi.fn() }) }))

const activeHouse = { id: 'house-1', name: 'Casa', image_url: null, owner_id: 'admin-1' }

vi.mock('@/utils/house', () => ({
  getActiveAdminHouse: vi.fn(async () => activeHouse),
  getSessionProfile: vi.fn(async () => ({ user: { id: 'admin-1' }, profile: { user_role: 'ADMIN' } })),
  getDependentHouse: vi.fn(async () => null),
}))

const queues: Record<string, unknown[]> = {}

function makeBuilder(table: string) {
  const builder: Record<string, (...a: unknown[]) => unknown> = {}
  for (const m of ['select', 'eq', 'update', 'insert', 'delete']) {
    builder[m] = vi.fn(() => builder)
  }
  const consume = () => (queues[table] && queues[table].length ? (queues[table].shift() as unknown) : { data: null, error: null })
  builder.maybeSingle = vi.fn(async () => consume())
  builder.single = vi.fn(async () => consume())
  builder.then = (resolve: unknown, reject?: unknown) => Promise.resolve(consume()).then(resolve as (v: unknown) => unknown, reject as (e: unknown) => unknown)
  return builder
}

const adminMock: { from: (table: string) => ReturnType<typeof makeBuilder> } = { from: (table: string) => makeBuilder(table) }

vi.mock('@/utils/supabase/admin', () => ({
  createAdminClient: () => adminMock,
}))

vi.mock('@/utils/house-settings', () => ({
  getHouseTaskDecaySettings: vi.fn(async () => ({ enabled: false, periodHours: 24, pointsPerPeriod: 1 })),
  getHouseTaskSlaSettings: vi.fn(async () => ({ defaultDueDays: 1, dueSoonHours: 4 })),
  getHouseExtensionRulesSettings: vi.fn(async () => ({ dayOptions: [1, 3], maxExtensions: 0 })),
  getHouseTaskRulesSettings: vi.fn(async () => ({ maxPointsPerTask: 0, maxActiveTasks: 0 })),
  getHouseTextLimitsSettings: vi.fn(async () => ({})),
  getHouseAttachmentSettings: vi.fn(async () => ({})),
  getHouseAttachmentBudgetSettings: vi.fn(async () => ({})),
}))

vi.mock('@/utils/notifications', () => ({
  notifyUser: vi.fn(async () => undefined),
  notifyHouse: vi.fn(async () => undefined),
  toPushPayload: vi.fn(() => ({})),
}))

vi.mock('./push', () => ({
  sendPushToHouseAdmins: vi.fn(async () => undefined),
  sendPushToUser: vi.fn(async () => undefined),
}))

vi.mock('./achievements', () => ({
  registerAchievementProgress: vi.fn(async () => undefined),
}))

vi.mock('@/utils/storage', () => ({
  removeStorageFile: vi.fn(async () => undefined),
}))

vi.mock('@/utils/task-normalize', () => ({
  normalizeTaskTitle: (s: string) => s.trim().toLowerCase(),
}))

vi.mock('@/utils/text-limits', () => ({
  checkTextLimit: vi.fn(() => ({ ok: true })),
}))

vi.mock('@/utils/task-attachment', () => ({
  attachmentTypeFromName: vi.fn(() => null),
  validateTaskAttachment: vi.fn(() => ({ ok: true })),
}))

vi.mock('@/utils/attachment-usage', () => ({
  checkAttachmentBudget: vi.fn(async () => ({ ok: true })),
  checkAttachmentFile: vi.fn(async () => ({ ok: true })),
  storageObjectBytes: vi.fn(async () => 0),
}))

import { approveTask, markTaskNotDelivered, restoreTask } from '@/actions/tasks'

describe('markTaskNotDelivered', () => {
  beforeEach(() => {
    for (const k of Object.keys(queues)) delete queues[k]
    vi.clearAllMocks()
  })
  it('rejeita tarefa não aberta', async () => {
    queues.house_members = [{ data: { id: 'hm' }, error: null }]
    queues.tasks = [{ data: { house_id: 'house-1', status: 'COMPLETED', points: 10, assigned_to: 'dep-1', title: 'T', created_at: '2026-01-01T00:00:00Z', due_date: '2020-01-02T00:00:00Z', decay_started_at: null }, error: null }]
    const r = await markTaskNotDelivered('task-1')
    expect(r.ok).toBe(false)
  })
  it('rejeita tarefa de outra casa', async () => {
    queues.house_members = [{ data: { id: 'hm' }, error: null }]
    queues.tasks = [{ data: { house_id: 'house-2', status: 'PENDING', points: 10, assigned_to: 'dep-1', title: 'T', created_at: '2026-01-01T00:00:00Z', due_date: '2020-01-02T00:00:00Z', decay_started_at: null }, error: null }]
    const r = await markTaskNotDelivered('task-1')
    expect(r.ok).toBe(false)
  })
})

describe('restoreTask', () => {
  beforeEach(() => {
    for (const k of Object.keys(queues)) delete queues[k]
    vi.clearAllMocks()
  })
  it('rejeita tarefa não aprovada', async () => {
    queues.house_members = [{ data: { id: 'hm' }, error: null }]
    queues.tasks = [{ data: { house_id: 'house-1', status: 'PENDING', title: 'T', assigned_to: 'dep-1' }, error: null }]
    const r = await restoreTask('task-1')
    expect(r.ok).toBe(false)
  })
  it('rejeita tarefa de outra casa', async () => {
    queues.house_members = [{ data: { id: 'hm' }, error: null }]
    queues.tasks = [{ data: { house_id: 'house-2', status: 'APPROVED', title: 'T', assigned_to: 'dep-1' }, error: null }]
    const r = await restoreTask('task-1')
    expect(r.ok).toBe(false)
  })
})

describe('approveTask', () => {
  beforeEach(() => {
    for (const k of Object.keys(queues)) delete queues[k]
    vi.clearAllMocks()
  })

  it('rejeita quando tarefa não está COMPLETED', async () => {
    queues.house_members = [{ data: { id: 'hm' }, error: null }]
    queues.tasks = [{ data: { house_id: 'house-1', status: 'PENDING', points: 10, assigned_to: 'dep-1', title: 'T', created_at: '2026-01-01T00:00:00Z', due_date: '2026-01-02T00:00:00Z', decay_started_at: null }, error: null }]
    const r = await approveTask('task-1')
    expect(r.ok).toBe(false)
  })

  it('rejeita tarefa de outra casa', async () => {
    queues.house_members = [{ data: { id: 'hm' }, error: null }]
    queues.tasks = [{ data: { house_id: 'house-2', status: 'COMPLETED', points: 10, assigned_to: 'dep-1', title: 'T', created_at: '2026-01-01T00:00:00Z', due_date: '2026-01-02T00:00:00Z', decay_started_at: null }, error: null }]
    const r = await approveTask('task-1')
    expect(r.ok).toBe(false)
  })

  it('aprova tarefa COMPLETED da casa ativa', async () => {
    queues.house_members = [{ data: { id: 'hm' }, error: null }]
    queues.tasks = [
      { data: { house_id: 'house-1', status: 'COMPLETED', points: 10, assigned_to: 'dep-1', title: 'T', created_at: '2026-01-01T00:00:00Z', due_date: '2026-01-02T00:00:00Z', decay_started_at: null }, error: null },
      { data: [{ id: 'task-1' }], error: null },
    ]
    queues.profiles = [
      { data: { points: 0 }, error: null },
      { data: [{ id: 'p' }], error: null },
    ]
    const r = await approveTask('task-1')
    expect(r.ok).toBe(true)
  })
})
