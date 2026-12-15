import { describe, it, expect } from 'vitest'
import { getReactivationDueDate, getTaskSlaStatus } from '@/utils/task-sla'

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

describe('getReactivationDueDate', () => {
  const now = new Date('2026-01-01T00:00:00Z')

  it('preserva prazo futuro válido', () => {
    const due = new Date('2026-01-10T00:00:00Z').toISOString()
    expect(getReactivationDueDate(due, 1, now)).toEqual({
      dueDate: due,
      preserved: true,
    })
  })

  it('calcula agora + N dias quando o prazo passou, é inválido ou ausente', () => {
    const expected = new Date('2026-01-03T00:00:00Z').toISOString()
    expect(
      getReactivationDueDate(new Date('2025-12-20T00:00:00Z').toISOString(), 2, now)
    ).toEqual({ dueDate: expected, preserved: false })
    expect(getReactivationDueDate('not-a-date', 2, now)).toEqual({
      dueDate: expected,
      preserved: false,
    })
    expect(getReactivationDueDate(null, 2, now)).toEqual({
      dueDate: expected,
      preserved: false,
    })
  })
})
