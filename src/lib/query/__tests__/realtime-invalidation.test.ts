import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import {
  createInvalidationScheduler,
  invalidationTargets,
  scopeTargets,
} from '@/lib/query/realtime-invalidation'
import { qk } from '@/lib/query/keys'

const scope = { houseId: 'h1', userId: 'u1' }

describe('invalidationTargets', () => {
  it('mapeia tabelas do tenant para os bundles certos', () => {
    expect(invalidationTargets('tasks', scope)).toEqual([qk.tasks('h1')])
    expect(invalidationTargets('chest_items', scope)).toEqual([
      qk.tasks('h1'),
      qk.chest('h1'),
    ])
    expect(invalidationTargets('rewards', scope)).toEqual([qk.rewards('h1')])
    expect(invalidationTargets('reward_redemptions', scope)).toEqual([
      qk.rewards('h1'),
    ])
    expect(invalidationTargets('achievements', scope)).toEqual([
      qk.achievements('h1'),
    ])
    expect(invalidationTargets('house_members', scope)).toEqual([
      qk.housesBundle('u1'),
      qk.shell('u1'),
    ])
    expect(invalidationTargets('dependent_loans', scope)).toEqual([
      qk.shell('u1'),
      qk.rewards('h1'),
    ])
  })

  it('tabela desconhecida ou escopo vazio não gera alvo', () => {
    expect(invalidationTargets('tabela_inexistente', scope)).toEqual([])
    expect(invalidationTargets('tasks', { houseId: null, userId: null })).toEqual(
      []
    )
  })

  it('scopeTargets cobre as chaves do escopo', () => {
    const targets = scopeTargets(scope)
    expect(targets).toContainEqual(qk.tasks('h1'))
    expect(targets).toContainEqual(qk.rewards('h1'))
    expect(targets).toContainEqual(qk.shell('u1'))
    expect(targets).toContainEqual(qk.housesBundle('u1'))
    expect(scopeTargets({ houseId: null, userId: null })).toEqual([])
  })
})

describe('createInvalidationScheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('agrupa rajadas em um único refetch com refetchType all', () => {
    const client = new QueryClient()
    const spy = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined)
    const scheduler = createInvalidationScheduler(client, {
      debounceMs: 400,
      cooldownMs: 1000,
    })

    scheduler.schedule(qk.tasks('h1'))
    vi.advanceTimersByTime(100)
    scheduler.schedule(qk.tasks('h1'))
    vi.advanceTimersByTime(399)
    expect(spy).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy).toHaveBeenCalledWith(
      { queryKey: qk.tasks('h1'), refetchType: 'all' },
      { cancelRefetch: false }
    )
    scheduler.dispose()
  })

  it('respeita o cooldown por chave', () => {
    const client = new QueryClient()
    const spy = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined)
    const scheduler = createInvalidationScheduler(client, {
      debounceMs: 10,
      cooldownMs: 1000,
    })

    scheduler.schedule(qk.tasks('h1'))
    vi.advanceTimersByTime(10)
    expect(spy).toHaveBeenCalledTimes(1)

    // Dentro do cooldown: o evento é reagendado, não descartado.
    scheduler.schedule(qk.tasks('h1'))
    vi.advanceTimersByTime(10)
    expect(spy).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1000)
    expect(spy).toHaveBeenCalledTimes(2)
    scheduler.dispose()
  })

  it('chaves diferentes não compartilham cooldown', () => {
    const client = new QueryClient()
    const spy = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined)
    const scheduler = createInvalidationScheduler(client, {
      debounceMs: 10,
      cooldownMs: 1000,
    })

    scheduler.schedule(qk.tasks('h1'))
    scheduler.schedule(qk.rewards('h1'))
    vi.advanceTimersByTime(10)
    expect(spy).toHaveBeenCalledTimes(2)
    scheduler.dispose()
  })

  it('skipIfFreshMs não refaz cache recente (flush inicial)', () => {
    const client = new QueryClient()
    client.setQueryData(qk.tasks('h1'), { tasks: [] })
    const spy = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined)
    const scheduler = createInvalidationScheduler(client, {
      debounceMs: 10,
      cooldownMs: 0,
    })

    scheduler.schedule(qk.tasks('h1'), { skipIfFreshMs: 60_000 })
    vi.advanceTimersByTime(10)
    expect(spy).not.toHaveBeenCalled()
    scheduler.dispose()
  })

  it('dispose cancela timers pendentes', () => {
    const client = new QueryClient()
    const spy = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined)
    const scheduler = createInvalidationScheduler(client, {
      debounceMs: 100,
      cooldownMs: 0,
    })

    scheduler.schedule(qk.tasks('h1'))
    scheduler.dispose()
    vi.advanceTimersByTime(500)
    expect(spy).not.toHaveBeenCalled()
  })
})
