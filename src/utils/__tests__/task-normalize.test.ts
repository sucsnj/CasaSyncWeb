import { describe, it, expect } from 'vitest'
import {
  normalizeTaskTitle,
  searchWords,
  rankTaskTitle,
  searchTasksByWords,
} from '@/utils/task-normalize'

describe('normalizeTaskTitle', () => {
  it('lowercase, remove acentos e colapsa espaços', () => {
    expect(normalizeTaskTitle('Lavar  Louça ')).toBe('lavar louca')
  })
})

describe('searchWords', () => {
  it('retorna palavras normalizadas', () => {
    expect(searchWords('Quarto Limpar')).toEqual(['quarto', 'limpar'])
  })
})

describe('rankTaskTitle', () => {
  it('null quando falta um termo', () => {
    expect(rankTaskTitle('Varrer a cozinha', ['varrer', 'sala'])).toBeNull()
  })
  it('retorna rank quando todos os termos casam', () => {
    const r = rankTaskTitle('Limpar o Quarto', ['limpar', 'quarto'])
    expect(r).not.toBeNull()
    expect(r!.quality).toBeGreaterThan(0)
  })
  it('null para título vazio ou termos vazios', () => {
    expect(rankTaskTitle(null, ['a'])).toBeNull()
    expect(rankTaskTitle('abc', [])).toBeNull()
  })
})

describe('searchTasksByWords', () => {
  const items = [
    { id: 1, title: 'Limpar o Quarto' },
    { id: 2, title: 'Varrer a Sala' },
    { id: 3, title: 'Lavar a Louça' },
  ]
  it('busca vazia → []', () => {
    expect(searchTasksByWords('', items, (i) => i.title)).toEqual([])
  })
  it('combinação de palavras em qualquer ordem', () => {
    const res = searchTasksByWords('quarto limpar', items, (i) => i.title)
    expect(res.map((i) => i.id)).toEqual([1])
  })
  it('trecho de palavra casa', () => {
    const res = searchTasksByWords('quar', items, (i) => i.title)
    expect(res.map((i) => i.id)).toContain(1)
  })
  it('respeita limit', () => {
    const res = searchTasksByWords('a', items, (i) => i.title, 1)
    expect(res.length).toBeLessThanOrEqual(1)
  })
})
