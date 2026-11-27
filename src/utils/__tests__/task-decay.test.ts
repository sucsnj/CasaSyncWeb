import { describe, it, expect } from 'vitest'
import { getTaskCurrentPoints, getTaskDecayStart } from '@/utils/task-decay'
import type { TaskDecaySettings } from '@/utils/settings'

const enabled: TaskDecaySettings = {
  enabled: true,
  periodHours: 24,
  pointsPerPeriod: 1,
} as TaskDecaySettings

const disabled: TaskDecaySettings = {
  enabled: false,
  periodHours: 24,
  pointsPerPeriod: 1,
} as TaskDecaySettings

describe('getTaskCurrentPoints', () => {
  it('retorna base quando desativado', () => {
    const start = new Date('2026-01-01T00:00:00Z')
    const now = new Date('2026-01-05T00:00:00Z')
    expect(getTaskCurrentPoints(10, start.toISOString(), null, disabled, now)).toBe(10)
  })

  it('retorna base quando basePoints <= 0', () => {
    const start = new Date('2026-01-01T00:00:00Z')
    const now = new Date('2026-01-05T00:00:00Z')
    expect(getTaskCurrentPoints(0, start.toISOString(), null, enabled, now)).toBe(0)
  })

  it('decai 1 ponto por período completo', () => {
    const start = new Date('2026-01-01T00:00:00Z')
    const now = new Date('2026-01-03T00:00:00Z') // 2 períodos
    expect(getTaskCurrentPoints(10, start.toISOString(), null, enabled, now)).toBe(8)
  })

  it('não decai período incompleto', () => {
    const start = new Date('2026-01-01T00:00:00Z')
    const now = new Date('2026-01-01T12:00:00Z') // meio período
    expect(getTaskCurrentPoints(10, start.toISOString(), null, enabled, now)).toBe(10)
  })

  it('capa no due_date (não cresce após vencimento)', () => {
    const start = new Date('2026-01-01T00:00:00Z')
    const due = new Date('2026-01-02T00:00:00Z') // 1 período
    const now = new Date('2026-01-10T00:00:00Z')
    expect(getTaskCurrentPoints(10, start.toISOString(), due.toISOString(), enabled, now)).toBe(9)
  })

  it('piso em 0', () => {
    const start = new Date('2026-01-01T00:00:00Z')
    const now = new Date('2026-02-01T00:00:00Z')
    expect(getTaskCurrentPoints(2, start.toISOString(), null, enabled, now)).toBe(0)
  })

  it('startAt inválido retorna base', () => {
    const now = new Date('2026-01-05T00:00:00Z')
    expect(getTaskCurrentPoints(10, 'not-a-date', null, enabled, now)).toBe(10)
  })

  it('elapsed negativo retorna base', () => {
    const start = new Date('2026-01-05T00:00:00Z')
    const now = new Date('2026-01-01T00:00:00Z')
    expect(getTaskCurrentPoints(10, start.toISOString(), null, enabled, now)).toBe(10)
  })
})

describe('getTaskDecayStart', () => {
  it('usa decayStartedAt quando presente', () => {
    expect(getTaskDecayStart('2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z')).toBe('2026-01-02T00:00:00Z')
  })
  it('fallback para createdAt quando null', () => {
    expect(getTaskDecayStart('2026-01-01T00:00:00Z', null)).toBe('2026-01-01T00:00:00Z')
  })
})
