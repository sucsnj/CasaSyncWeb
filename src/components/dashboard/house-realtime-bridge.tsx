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
  deleteChestItemFromBundle,
  deleteTaskFromBundle,
  upsertChestItemInBundle,
  upsertTaskInBundle,
} from '@/hooks/queries/use-tasks'
import {
  patchDependentRedemption,
  patchDependentRewardsPoints,
  patchRewardInRewardsBundle,
  removeRedemptionFromRewardsBundle,
} from '@/hooks/queries/use-rewards'
import type { Tables } from '@/types/database'

/**
 * Assinaturas Realtime no nível do SHELL (sempre montadas), uma por tabela
 * relevante ao cache da casa.
 *
 * **Patch primeiro, invalidação depois:** o handler aplica a linha do evento
 * direto no bundle (quando há helper de patch) para a UI responder na hora, e
 * agenda a invalidação com `refetchType: 'all'` como reconciliação em
 * background (inclusive para rotas fora da tela, que voltam já atualizadas).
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

  // Flush inicial + ao voltar a conexão: revalida em background TODAS as chaves
  // do escopo (sem janela de frescor). Ao abrir o app, um cache gravado há
  // poucos segundos ainda pode estar atrasado em relação ao servidor, e é
  // justamente essa revalidação que o gate de renderização espera.
  useEffect(() => {
    const flush = () => {
      for (const key of scopeTargets(scopeRef.current)) {
        scheduler.schedule(key)
      }
    }
    flush()
    window.addEventListener('online', flush)
    return () => window.removeEventListener('online', flush)
  }, [scheduler, houseId, userId])

  const schedule = (table: string) => {
    for (const key of invalidationTargets(table, scopeRef.current)) {
      scheduler.schedule(key)
    }
  }

  usePostgresChanges<Tables<'tasks'>>({
    table: 'tasks',
    filter: `house_id=eq.${houseId}`,
    onUpsert: (task) => {
      upsertTaskInBundle(queryClient, houseId, task)
      schedule('tasks')
    },
    onDelete: (id) => {
      deleteTaskFromBundle(queryClient, houseId, id)
      schedule('tasks')
    },
  })

  usePostgresChanges<Tables<'chest_items'>>({
    table: 'chest_items',
    filter: `house_id=eq.${houseId}`,
    onUpsert: (row) => {
      upsertChestItemInBundle(queryClient, houseId, row)
      schedule('chest_items')
    },
    onDelete: (id) => {
      deleteChestItemFromBundle(queryClient, houseId, id)
      schedule('chest_items')
    },
  })

  usePostgresChanges<Tables<'rewards'>>({
    table: 'rewards',
    filter: `house_id=eq.${houseId}`,
    onUpsert: (row) => {
      patchRewardInRewardsBundle(queryClient, houseId, row)
      schedule('rewards')
    },
    onDelete: () => schedule('rewards'),
  })

  usePostgresChanges<Tables<'reward_redemptions'>>({
    table: 'reward_redemptions',
    filter: `house_id=eq.${houseId}`,
    onUpsert: (row) => {
      patchDependentRedemption(queryClient, houseId, row)
      schedule('reward_redemptions')
    },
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
