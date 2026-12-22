import { describe, it, expect } from 'vitest'
import { shouldHoldRestoredData } from '@/lib/query/restored-data'

const session = 1_000_000

describe('shouldHoldRestoredData', () => {
  it('segura cache de sessão anterior enquanto revalida online', () => {
    expect(
      shouldHoldRestoredData({ dataUpdatedAt: session - 1, isFetching: true }, session)
    ).toBe(true)
  })

  it('libera quando o dado já foi atualizado nesta sessão', () => {
    expect(
      shouldHoldRestoredData({ dataUpdatedAt: session + 10, isFetching: true }, session)
    ).toBe(false)
  })

  it('libera offline (fetch pausado) e sem fetch em andamento', () => {
    expect(
      shouldHoldRestoredData(
        { dataUpdatedAt: session - 1, isFetching: true, isPaused: true },
        session
      )
    ).toBe(false)
    expect(
      shouldHoldRestoredData({ dataUpdatedAt: session - 1, isFetching: false }, session)
    ).toBe(false)
  })

  it('libera quando não há cache', () => {
    expect(shouldHoldRestoredData({ dataUpdatedAt: 0, isFetching: true }, session)).toBe(
      false
    )
  })
})
