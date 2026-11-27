import { describe, it, expect } from 'vitest'
import { DEPENDENT_STAT_COLUMNS } from '@/utils/dependent-stats'

describe('dependent-stats', () => {
  it('mapeia métricas para colunas', () => {
    expect(DEPENDENT_STAT_COLUMNS.TASKS_APPROVED).toBe('tasks_approved_count')
    expect(DEPENDENT_STAT_COLUMNS.STREAK_LOGIN_DAYS).toBe('streak_login_days')
  })
  it('não inclui EARNED_POINTS/MANUAL', () => {
    const m = DEPENDENT_STAT_COLUMNS as Record<string, unknown>
    expect(m.EARNED_POINTS).toBeUndefined()
    expect(m.MANUAL).toBeUndefined()
  })
})
