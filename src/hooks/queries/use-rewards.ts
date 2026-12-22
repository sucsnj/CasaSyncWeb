'use client'

import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  listRewards,
  type RewardsAdminBundle,
  type RewardsDependentBundle,
} from '@/actions/rewards-reads'
import { qk } from '@/lib/query/keys'
import type { Tables } from '@/types/database'

export function useRewardsAdminBundle(houseId: string) {
  return useQuery({
    queryKey: qk.rewards(houseId),
    queryFn: async () => {
      const bundle = await listRewards(houseId)
      if (bundle.role !== 'ADMIN') throw new Error('ROLE_MISMATCH')
      return bundle
    },
  })
}

export function useRewardsDependentBundle(houseId: string) {
  return useQuery({
    queryKey: qk.rewards(houseId),
    queryFn: async () => {
      const bundle = await listRewards(houseId)
      if (bundle.role !== 'DEPENDENT') throw new Error('ROLE_MISMATCH')
      return bundle
    },
  })
}

export function useInvalidateRewards() {
  const queryClient = useQueryClient()
  return (houseId: string) =>
    queryClient.invalidateQueries({ queryKey: qk.rewards(houseId) })
}

export function patchRewards(
  queryClient: ReturnType<typeof useQueryClient>,
  houseId: string,
  fn: (bundle: RewardsAdminBundle) => RewardsAdminBundle
) {
  queryClient.setQueryData<RewardsAdminBundle>(qk.rewards(houseId), (old) =>
    old ? fn(old) : undefined
  )
}

/** Realtime de `profiles.points`: patcha o saldo guardado no bundle do dependente. */
export function patchDependentRewardsPoints(
  queryClient: ReturnType<typeof useQueryClient>,
  houseId: string,
  points: number
) {
  queryClient.setQueryData<RewardsDependentBundle>(
    qk.rewards(houseId),
    (old) => (old ? { ...old, points } : old)
  )
}

/** Realtime de `reward_redemptions`: reflete aprovação/rejeição imediatamente. */
export function patchDependentRedemption(
  queryClient: ReturnType<typeof useQueryClient>,
  houseId: string,
  row: { id: string; status: 'PENDING' | 'APPROVED' | 'REJECTED'; resolved_at: string | null }
): boolean {
  let found = false
  queryClient.setQueryData<RewardsDependentBundle>(qk.rewards(houseId), (old) => {
    if (!old) return old
    const redemptions = old.redemptions.map((r) => {
      if (r.id !== row.id) return r
      found = true
      return { ...r, status: row.status, resolved_at: row.resolved_at }
    })
    return found ? { ...old, redemptions } : old
  })
  return found
}

export function removeRedemptionFromRewardsBundle(
  queryClient: ReturnType<typeof useQueryClient>,
  houseId: string,
  redemptionId: string
) {
  queryClient.setQueryData<RewardsAdminBundle | RewardsDependentBundle>(
    qk.rewards(houseId),
    (old) =>
      old
        ? { ...old, redemptions: old.redemptions.filter((r) => r.id !== redemptionId) }
        : old
  )
}

/** Realtime de `rewards`: insere/atualiza a recompensa no bundle da loja. */
export function patchRewardInRewardsBundle(
  queryClient: ReturnType<typeof useQueryClient>,
  houseId: string,
  reward: Tables<'rewards'>
): boolean {
  let found = false
  queryClient.setQueryData<RewardsAdminBundle | RewardsDependentBundle>(
    qk.rewards(houseId),
    (old) => {
      if (!old) return old
      found = old.rewards.some((item) => item.id === reward.id)
      const rewards = found
        ? old.rewards.map((item) => (item.id === reward.id ? reward : item))
        : [...old.rewards, reward]
      return { ...old, rewards } as RewardsAdminBundle
    }
  )
  return found
}
