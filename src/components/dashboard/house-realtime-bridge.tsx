'use client'

import { useEffect, useMemo, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { usePostgresChanges } from '@/hooks/use-postgres-changes'
import {
  createInvalidationScheduler,
  invalidationTargets,
  scopeTargets,
  type InvalidationScope,
} from '@/lib/query/realtime-invalidation'
import {
  patchDependentRewardsPoints,
  removeRedemptionFromRewardsBundle,
} from '@/hooks/queries/use-rewards'
import type { Tables } from '@/types/database'

/** `staleTime` default do query client: no flush inicial só refaz o que venceu. */
const FRESH_WINDOW_MS = 60_000

/**
 * Assinaturas Realtime no nível do SHELL (sempre montadas), uma por tabela
 * relevante ao cache da casa. Cada evento agenda a invalidação das query keys
 * afetadas com `refetchType: 'all'` — inclusive rotas fora da tela, que voltam
 * já atualizadas (sem a "piscada" de cache antigo).
 *
 * As assinaturas das telas continuam existindo por enquanto (dupla segurança);
 * a remoção delas é atividade futura no `PROJECT_STATUS.md`.
 */
export function HouseRealtimeBridge({
  houseId,
  userId,
}: {
  houseId: string
  userId: string
}) {
  const queryClient = useQueryClient()
  const scheduler = useMemo(
    () => createInvalidationScheduler(queryClient),
    [queryClient]
  )
  const scopeRef = useRef<InvalidationScope>({ houseId, userId })

  useEffect(() => {
    scopeRef.current = { houseId, userId }
  }, [houseId, userId])

  useEffect(() => {
    return () => scheduler.dispose()
  }, [scheduler])

  // Flush inicial + ao voltar a conexão: refaz em background o que já venceu,
  // cobrindo mudanças ocorridas com o app fechado ou o socket caído.
  useEffect(() => {
    const flushStale = () => {
      for (const key of scopeTargets(scopeRef.current)) {
        scheduler.schedule(key, { skipIfFreshMs: FRESH_WINDOW_MS })
      }
    }
    flushStale()
    window.addEventListener('online', flushStale)
    return () => window.removeEventListener('online', flushStale)
  }, [scheduler, houseId, userId])

  const schedule = (table: string) => {
    for (const key of invalidationTargets(table, scopeRef.current)) {
      scheduler.schedule(key)
    }
  }

  usePostgresChanges<Tables<'tasks'>>({
    table: 'tasks',
    filter: `house_id=eq.${houseId}`,
    onUpsert: () => schedule('tasks'),
    onDelete: () => schedule('tasks'),
  })

  usePostgresChanges<Tables<'chest_items'>>({
    table: 'chest_items',
    filter: `house_id=eq.${houseId}`,
    onUpsert: () => schedule('chest_items'),
    onDelete: () => schedule('chest_items'),
  })

  usePostgresChanges<Tables<'rewards'>>({
    table: 'rewards',
    filter: `house_id=eq.${houseId}`,
    onUpsert: () => schedule('rewards'),
    onDelete: () => schedule('rewards'),
  })

  usePostgresChanges<Tables<'reward_redemptions'>>({
    table: 'reward_redemptions',
    filter: `house_id=eq.${houseId}`,
    onUpsert: () => schedule('reward_redemptions'),
    onDelete: (id) => {
      removeRedemptionFromRewardsBundle(queryClient, houseId, id)
      schedule('reward_redemptions')
    },
  })

  usePostgresChanges<Tables<'reward_suggestions'>>({
    table: 'reward_suggestions',
    filter: `house_id=eq.${houseId}`,
    onUpsert: () => schedule('reward_suggestions'),
    onDelete: () => schedule('reward_suggestions'),
  })

  usePostgresChanges<Tables<'achievements'>>({
    table: 'achievements',
    filter: `house_id=eq.${houseId}`,
    onUpsert: () => schedule('achievements'),
    onDelete: () => schedule('achievements'),
  })

  usePostgresChanges<Tables<'dependent_achievements'>>({
    table: 'dependent_achievements',
    filter: `house_id=eq.${houseId}`,
    onUpsert: () => schedule('dependent_achievements'),
    onDelete: () => schedule('dependent_achievements'),
  })

  usePostgresChanges<Tables<'comunicados'>>({
    table: 'comunicados',
    filter: `house_id=eq.${houseId}`,
    onUpsert: () => schedule('comunicados'),
    onDelete: () => schedule('comunicados'),
  })

  usePostgresChanges<Tables<'house_members'>>({
    table: 'house_members',
    filter: `house_id=eq.${houseId}`,
    onUpsert: () => schedule('house_members'),
    onDelete: () => schedule('house_members'),
  })

  // Sem filtro por casa (a tabela não tem `house_id`): a policy de SELECT
  // limita o que o Realtime entrega aos membros da casa do dependente.
  usePostgresChanges<Tables<'dependent_loans'>>({
    table: 'dependent_loans',
    onUpsert: () => schedule('dependent_loans'),
    onDelete: () => schedule('dependent_loans'),
  })

  usePostgresChanges<Tables<'dependent_punishments'>>({
    table: 'dependent_punishments',
    filter: `house_id=eq.${houseId}`,
    onUpsert: () => schedule('dependent_punishments'),
    onDelete: () => schedule('dependent_punishments'),
  })

  usePostgresChanges<{ id: string; points: number }>({
    table: 'profiles',
    filter: `id=eq.${userId}`,
    event: 'UPDATE',
    onUpsert: (row) => {
      patchDependentRewardsPoints(queryClient, houseId, row.points)
      schedule('profiles')
    },
  })

  return null
}
