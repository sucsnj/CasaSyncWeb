import { describe, it, expect } from 'vitest'
import { mergeSettings } from '@/utils/settings'

describe('mergeSettings', () => {
  it('aplica overrides sobre defaults', () => {
    const defaults = { a: 1, b: 2 }
    expect(mergeSettings({ a: 5 }, defaults)).toEqual({ a: 5, b: 2 })
  })
  it('ignora null (não apaga default booleano)', () => {
    const defaults = { enabled: false }
    expect(mergeSettings({ enabled: null }, defaults)).toEqual({ enabled: false })
  })
  it('null/undefined → defaults', () => {
    const defaults = { a: 1 }
    expect(mergeSettings(null, defaults)).toEqual({ a: 1 })
    expect(mergeSettings(undefined, defaults)).toEqual({ a: 1 })
  })
  it('remove null entries', () => {
    const defaults = { a: 1, b: 2 }
    expect(mergeSettings({ a: null, b: 3 }, defaults)).toEqual({ a: 1, b: 3 })
  })
})
