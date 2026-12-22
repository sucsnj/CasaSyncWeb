import type { QueryClient, QueryKey } from '@tanstack/react-query'
import { qk } from '@/lib/query/keys'

/**
 * Ponte entre eventos do Realtime e o cache do TanStack Query.
 *
 * Regra central: assinaturas vivem no SHELL (sempre montadas), e cada evento
 * invalida as query keys afetadas com `refetchType: 'all'` — assim até query
 * INATIVA (rota fora da tela) é refeita em background, e voltar para a rota já
 * encontra o cache atualizado (sem a "piscada" de dado antigo).
 *
 * Invalidação (em vez de patch) é o default porque é autoritativa: o evento
 * traz a linha, mas a tela lê um bundle montado no servidor. Patch só onde o
 * helper já existe (`profiles.points`, remoção de resgate).
 */

export type InvalidationScope = {
  houseId: string | null
  userId: string | null
}

/** Todas as chaves de cache que dependem do escopo (flush inicial/online). */
export function scopeTargets(scope: InvalidationScope): QueryKey[] {
  const targets: QueryKey[] = []
  if (scope.houseId) {
    targets.push(
      qk.tasks(scope.houseId),
      qk.rewards(scope.houseId),
      qk.chest(scope.houseId),
      qk.achievements(scope.houseId),
      qk.comunicadosBundle(scope.houseId),
      qk.settingsBundle(scope.houseId)
    )
  }
  if (scope.userId) {
    targets.push(qk.shell(scope.userId), qk.housesBundle(scope.userId))
  }
  return targets
}

/**
 * Query keys afetadas por um evento de uma tabela. A mesma tabela pode
 * alimentar mais de um bundle (ex.: `chest_items` aparece no baú e no bundle
 * de tarefas admin).
 */
export function invalidationTargets(
  table: string,
  scope: InvalidationScope
): QueryKey[] {
  const { houseId, userId } = scope

  switch (table) {
    case 'tasks':
      return houseId ? [qk.tasks(houseId)] : []
    case 'chest_items':
      return houseId ? [qk.tasks(houseId), qk.chest(houseId)] : []
    case 'rewards':
    case 'reward_redemptions':
    case 'reward_suggestions':
      return houseId ? [qk.rewards(houseId)] : []
    case 'achievements':
    case 'dependent_achievements':
      return houseId ? [qk.achievements(houseId)] : []
    case 'comunicados':
      return houseId && userId
        ? [qk.comunicadosBundle(houseId), qk.shell(userId)]
        : houseId
          ? [qk.comunicadosBundle(houseId)]
          : []
    case 'house_members':
      return userId ? [qk.housesBundle(userId), qk.shell(userId)] : []
    case 'dependent_loans':
      return houseId && userId
        ? [qk.shell(userId), qk.rewards(houseId)]
        : userId
          ? [qk.shell(userId)]
          : []
    case 'dependent_punishments':
      return userId ? [qk.housesBundle(userId), qk.shell(userId)] : []
    case 'profiles':
      return userId ? [qk.shell(userId)] : []
    default:
      return []
  }
}

type SchedulerOptions = {
  /** Janela de agrupamento de eventos seguidos para a mesma chave. */
  debounceMs?: number
  /** Intervalo mínimo entre dois refetches da MESMA chave. */
  cooldownMs?: number
}

type PendingEntry = {
  key: QueryKey
  timer: ReturnType<typeof setTimeout>
  /** Só refaz se o cache estiver mais velho que isso (flush inicial/online). */
  skipIfFreshMs: number
}

export type InvalidationScheduler = {
  schedule: (key: QueryKey, options?: { skipIfFreshMs?: number }) => void
  dispose: () => void
}

/**
 * Agenda invalidações por chave com debounce (rajada de eventos = 1 refetch) e
 * cooldown (impede refetch em loop da mesma chave). Nunca lança: falha de
 * refetch mantém o dado anterior no cache.
 */
export function createInvalidationScheduler(
  queryClient: QueryClient,
  options: SchedulerOptions = {}
): InvalidationScheduler {
  const debounceMs = options.debounceMs ?? 400
  const cooldownMs = options.cooldownMs ?? 1000
  const pending = new Map<string, PendingEntry>()
  const lastRunAt = new Map<string, number>()

  function flush(id: string) {
    const entry = pending.get(id)
    if (!entry) return
    pending.delete(id)

    const now = Date.now()
    const wait = cooldownMs - (now - (lastRunAt.get(id) ?? 0))
    if (wait > 0) {
      // Dentro do cooldown: reagenda para o fim da janela em vez de descartar.
      const timer = setTimeout(() => flush(id), wait)
      pending.set(id, { ...entry, timer })
      return
    }

    if (entry.skipIfFreshMs > 0) {
      const state = queryClient.getQueryState(entry.key)
      if (!state?.dataUpdatedAt || now - state.dataUpdatedAt < entry.skipIfFreshMs) {
        return
      }
    }

    lastRunAt.set(id, now)
    void queryClient.invalidateQueries(
      { queryKey: entry.key, refetchType: 'all' },
      // Não cancela um fetch em andamento (evita refazer trabalho à toa).
      { cancelRefetch: false }
    )
  }

  return {
    schedule(key, scheduleOptions) {
      const id = JSON.stringify(key)
      const existing = pending.get(id)
      if (existing) clearTimeout(existing.timer)
      const timer = setTimeout(() => flush(id), debounceMs)
      pending.set(id, {
        key,
        timer,
        skipIfFreshMs: scheduleOptions?.skipIfFreshMs ?? 0,
      })
    },
    dispose() {
      for (const entry of pending.values()) clearTimeout(entry.timer)
      pending.clear()
      lastRunAt.clear()
    },
  }
}
