import { describe, it, expect } from 'vitest'
import { getTaskSlaStatus } from '@/utils/task-sla'

describe('getTaskSlaStatus', () => {
  it('sem prazo → normal', () => {
    expect(getTaskSlaStatus(null)).toBe('normal')
    expect(getTaskSlaStatus(undefined)).toBe('normal')
  })
  it('prazo inválido → normal', () => {
    expect(getTaskSlaStatus('not-a-date')).toBe('normal')
  })
  it('agora > due → overdue', () => {
    const due = new Date('2026-01-01T00:00:00Z')
    const now = new Date('2026-01-02T00:00:00Z')
    expect(getTaskSlaStatus(due.toISOString(), now)).toBe('overdue')
  })
  it('faltam <= dueSoonHours → dueSoon', () => {
    const now = new Date('2026-01-01T00:00:00Z')
    const due = new Date('2026-01-01T03:00:00Z') // 3h
    expect(getTaskSlaStatus(due.toISOString(), now, 4)).toBe('dueSoon')
  })
  it('folga suficiente → normal', () => {
    const now = new Date('2026-01-01T00:00:00Z')
    const due = new Date('2026-01-02T00:00:00Z')
    expect(getTaskSlaStatus(due.toISOString(), now, 4)).toBe('normal')
  })
  it('dueSoonHours=0 desliga dueSoon mas não overdue', () => {
    const now = new Date('2026-01-01T00:00:00Z')
    const due = new Date('2026-01-01T01:00:00Z')
    expect(getTaskSlaStatus(due.toISOString(), now, 0)).toBe('normal')
    const past = new Date('2025-12-31T00:00:00Z')
    expect(getTaskSlaStatus(past.toISOString(), now, 0)).toBe('overdue')
  })
})
