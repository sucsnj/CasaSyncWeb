import { describe, it, expect } from 'vitest'
import {
  isValidTimeZone,
  zonedOffsetMs,
  zonedWallClockToInstant,
  zonedWeekday,
  zonedDay,
  DEFAULT_HOUSE_TIMEZONE,
} from '@/utils/timezone'

describe('timezone', () => {
  it('isValidTimeZone', () => {
    expect(isValidTimeZone('America/Recife')).toBe(true)
    expect(isValidTimeZone('Not/A/Zone')).toBe(false)
    expect(isValidTimeZone(123)).toBe(false)
  })
  it('zonedOffsetMs retorna número', () => {
    const d = new Date('2026-06-10T12:00:00Z')
    const off = zonedOffsetMs(d, 'America/Recife')
    expect(typeof off).toBe('number')
  })
  it('zonedWallClockToInstant retorna Date válido', () => {
    const inst = zonedWallClockToInstant(2026, 6, 10, 8, 0, 'America/Recife')
    expect(inst).toBeInstanceOf(Date)
    expect(Number.isNaN(inst.getTime())).toBe(false)
  })
  it('zonedWeekday retorna 0-6', () => {
    const d = new Date('2026-06-10T12:00:00Z')
    const w = zonedWeekday(d, 'America/Recife')
    expect(w).toBeGreaterThanOrEqual(0)
    expect(w).toBeLessThanOrEqual(6)
  })
  it('zonedDay retorna string ISO date', () => {
    const d = new Date('2026-06-10T12:00:00Z')
    expect(zonedDay('America/Recife', 0, d)).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
  it('default timezone', () => {
    expect(DEFAULT_HOUSE_TIMEZONE).toBe('America/Recife')
  })
})
