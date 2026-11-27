import { describe, it, expect } from 'vitest'
import {
  countTextChars,
  exceedsTextLimit,
  textLimitLabel,
  checkTextLimit,
  TEXT_LIMIT_MIN,
  TEXT_LIMIT_MAX,
} from '@/utils/text-limits'

describe('text-limits', () => {
  it('countTextChars usa code points', () => {
    expect(countTextChars('a😀b')).toBe(3)
  })
  it('exceedsTextLimit: limit<=0 nunca estoura', () => {
    expect(exceedsTextLimit('abcdef', 0)).toBe(false)
    expect(exceedsTextLimit('abcdef', -1)).toBe(false)
  })
  it('exceedsTextLimit: compara com limite', () => {
    expect(exceedsTextLimit('abc', 3)).toBe(false)
    expect(exceedsTextLimit('abcd', 3)).toBe(true)
  })
  it('textLimitLabel', () => {
    expect(textLimitLabel(0)).toBe('sem limite')
    expect(textLimitLabel(5)).toBe('5 caracteres')
  })
  it('checkTextLimit retorna null quando ok', () => {
    expect(checkTextLimit('da tarefa', '  hi  ', 10)).toBeNull()
  })
  it('checkTextLimit retorna mensagem quando excede', () => {
    const msg = checkTextLimit('da tarefa', 'abcdef', 3)
    expect(msg).toContain('máximo 3 caracteres')
  })
  it('checkTextLimit com limit 0 → null', () => {
    expect(checkTextLimit('x', 'abcdef', 0)).toBeNull()
  })
  it('constantes', () => {
    expect(TEXT_LIMIT_MIN).toBe(0)
    expect(TEXT_LIMIT_MAX).toBe(2000)
  })
})
