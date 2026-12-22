'use client'

import { useMemo, useRef, useState } from 'react'
import { Coins, ChevronDown, Gift, HandCoins, Lightbulb, PartyPopper, Search } from 'lucide-react'
import { cancelRedemption, createRewardSuggestion, requestRedemption } from '@/actions/rewards'
import { usePostgresChanges } from '@/hooks/use-postgres-changes'
import { useExpandedIds } from '@/hooks/use-expanded-ids'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  useRewardsDependentBundle,
  useInvalidateRewards,
  patchDependentRewardsPoints,
  patchDependentRedemption,
  removeRedemptionFromRewardsBundle,
} from '@/hooks/queries/use-rewards'
import { useAppSession } from '@/components/session/app-session'
import { PageSkeleton } from '@/components/ui/page-skeleton'
import { QueryError } from '@/components/session/query-error'
import { shouldHoldRestoredData } from '@/lib/query/restored-data'
import type { Tables } from '@/types/database'
import { ImageUpload } from '@/components/ui/image-upload'
import { Button } from '@/components/ui/button'
import { ClearableInput } from '@/components/ui/clearable-input'
import { RichTextEditor } from '@/components/ui/rich-text-editor'
import { Input } from '@/components/ui/input'
import { CountBadge } from '@/components/ui/count-badge'
import {
  DEFAULT_TEXT_LIMITS,
} from '@/utils/settings'
import {
  countRewardRedemptionsSince,
  isRewardLimitReached,
  isRewardUnlimited,
  rewardRemainingLabel,
} from '@/utils/reward-limits'
import { Label } from '@/components/ui/label'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { zonedDayStart, zonedMonthStart } from '@/utils/timezone'
import { SortSelect } from '@/components/ui/sort-select'
import { LoanRequestBadge, LoanRewardBadge, isLoanReward } from '@/components/rewards/loan-badge'
import { sortBy } from '@/utils/sort'
import { usePersistedSort } from '@/hooks/use-persisted-sort'
import { parseRichText } from '@/components/ui/rich-text'
import { CardColumns } from '@/components/ui/card-columns'
import { EmptyState } from '@/components/ui/empty-state'
import { FormattedDateTime } from '@/components/ui/formatted-date'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  groupRedemptionsByStatus,
  getRedemptionDisplayDate,
  type RedemptionView,
} from '@/utils/redemptions'

type Reward = Tables<'rewards'>
type Redemption = Tables<'reward_redemptions'>

const EMPTY_REWARDS: Reward[] = []
const EMPTY_REDEMPTIONS: RedemptionView[] = []
const EMPTY_SUGGESTIONS: {
  id: string
  title: string
  description: string | null
  points_cost: number | null
  status: Tables<'reward_suggestions'>['status']
  created_at: string
}[] = []

export function RewardsDependent({
  houseId,
}: {
  houseId: string
}) {
  const { userId: myId } = useAppSession()
  const {
    data,
    isPending: bundlePending,
    refetch,
    dataUpdatedAt,
    isFetching,
    isPaused,
  } = useRewardsDependentBundle(houseId)
  const rewards = data?.rewards ?? EMPTY_REWARDS
  const redemptions = data?.redemptions ?? EMPTY_REDEMPTIONS
  const suggestions = data?.suggestions ?? EMPTY_SUGGESTIONS
  const points = data?.points ?? 0
  const activeLoan = data?.activeLoan ?? null
  // Fuso da casa vindo do bundle; dia/mês calculados no cliente (ao vivo).
  const timezone = data?.timezone
  const dayStartIso = timezone
    ? zonedDayStart(timezone, new Date()).toISOString()
    : undefined
  const monthStartIso = timezone
    ? zonedMonthStart(timezone, new Date()).toISOString()
    : undefined
  const limits = data?.textLimits ?? DEFAULT_TEXT_LIMITS
  const queryClient = useQueryClient()
  const invalidateRewards = useInvalidateRewards()
  const [cancellingId, setCancellingId] = useState<string | null>(null)
  // Mutation por item: a requisição de resgate é uma mutação do item, com
  // estado de pending por recompensa via `mutation.variables`.
  const redeemingRef = useRef(false)
  const redeemMutation = useMutation({
    mutationFn: async (rewardId: string) => {
      const result = await requestRedemption(rewardId)
      if (!result.ok) {
        throw new Error(result.error)
      }
      return result
    },
    onSuccess: (_data, rewardId) => {
      toast.success('Resgate solicitado! Aguardando aprovação.', {
        id: `redeem-request-${rewardId}`,
      })
      // O INSERT chega também via Realtime; a invalidação é a rede de segurança.
      void invalidateRewards(houseId)
    },
    onError: (error, rewardId) => {
      setError(error.message)
      toast.error(error.message, { id: `redeem-request-error-${rewardId}` })
    },
    onSettled: () => {
      redeemingRef.current = false
    },
  })
  const pendingId = redeemMutation.isPending ? redeemMutation.variables : null
  const [error, setError] = useState<string | null>(null)
  const [showSuggestionModal, setShowSuggestionModal] = useState(false)
  const [suggestionImageUrl, setSuggestionImageUrl] = useState<string | null>(
    null
  )
  const [search, setSearch] = useState('')
  const [sort, setSort] = usePersistedSort('sort:rewards-dependent', 'title:asc')

  const { isExpanded, isHydrated, toggle } = useExpandedIds({
    storageKey: `casasync:expanded:rewards:${houseId}`,
  })
  const rewardById = useMemo(
    () => new Map(rewards.map((reward) => [reward.id, reward])),
    [rewards]
  )
  const filteredRewards = useMemo(() => {
    const term = search.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    if (!term) return rewards
    return rewards.filter(
      (reward) =>
        reward.title.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(term) ||
        (reward.description ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(term)
    )
  }, [rewards, search])

  const sortedRewards = useMemo(() => {
    const [key, direction] = sort.split(':')
    const getter = (reward: (typeof rewards)[number]) => {
      switch (key) {
        case 'points':
          return reward.points_cost
        case 'created':
          return reward.created_at
        default:
          return reward.title
      }
    }
    return sortBy(filteredRewards, getter, direction === 'desc' ? 'desc' : 'asc')
  }, [filteredRewards, sort])

  // Saldo ao vivo e listas: Realtime invalida o bundle/patcha o cache — a
  // tela atualiza sem piscar e sem refresh.
  usePostgresChanges<{ id: string; points: number }>({
    table: 'profiles',
    filter: `id=eq.${myId}`,
    event: 'UPDATE',
    onUpsert: (row) => {
      patchDependentRewardsPoints(queryClient, houseId, row.points)
      // O restante do empréstimo muda junto com o saldo (amortização/quitação):
      // invalida para atualizar `activeLoan` sem depender da publication da
      // tabela `dependent_loans`.
      void invalidateRewards(houseId)
    },
  })

  // Uso dos limitadores de resgate: quantos resgates o dependente já fez desta
  // recompensa dentro da janela (dia/mês). Só entra em conta quem **ocupa** a
  // vaga (pendente/aprovado) — o recusado não consome o limite.
  const usageByReward = useMemo(() => {
    const map = new Map<string, { daily: number; monthly: number }>()
    if (!dayStartIso || !monthStartIso) return map
    for (const reward of rewards) {
      if (
        isRewardUnlimited(reward.daily_limit) &&
        isRewardUnlimited(reward.monthly_limit)
      ) {
        continue
      }
      map.set(reward.id, {
        daily: countRewardRedemptionsSince(redemptions, reward.id, dayStartIso),
        monthly: countRewardRedemptionsSince(
          redemptions,
          reward.id,
          monthStartIso
        ),
      })
    }
    return map
  }, [rewards, redemptions, dayStartIso, monthStartIso])

  usePostgresChanges<Tables<'reward_redemptions'>>({
    table: 'reward_redemptions',
    filter: `house_id=eq.${houseId}`,
    onUpsert: (row) => {
      if (row.profile_id !== myId) return
      const patched = patchDependentRedemption(queryClient, houseId, {
        id: row.id,
        status: row.status,
        resolved_at: row.resolved_at ?? null,
      })
      // Se não estava no cache (ou para reconciliar saldo/contagens), refaz o bundle.
      if (!patched || row.status !== 'PENDING') void invalidateRewards(houseId)
    },
    onDelete: (id) => {
      removeRedemptionFromRewardsBundle(queryClient, houseId, id)
      void invalidateRewards(houseId)
    },
  })

  usePostgresChanges<Tables<'rewards'>>({
    table: 'rewards',
    filter: `house_id=eq.${houseId}`,
    onUpsert: () => void invalidateRewards(houseId),
    onDelete: () => void invalidateRewards(houseId),
  })

  usePostgresChanges<Tables<'reward_suggestions'>>({
    table: 'reward_suggestions',
    filter: `house_id=eq.${houseId}`,
    onUpsert: (row) => {
      if (row.profile_id === myId) void invalidateRewards(houseId)
    },
    onDelete: () => void invalidateRewards(houseId),
  })

  function handleSuggest(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    setError(null)
    const formData = new FormData(form)

    void (async () => {
      try {
        const result = await createRewardSuggestion({
          title: String(formData.get('title') ?? ''),
          description: String(formData.get('description') ?? ''),
          pointsCost: Number(formData.get('points_cost')) || null,
          imageUrl: String(formData.get('image_url') ?? '') || null,
        })
        if (!result.ok) {
          setError(result.error)
          toast.error(result.error)
          return
        }
        toast.success('Sugestão enviada para aprovação!')
        form.reset()
        setShowSuggestionModal(false)
        setSuggestionImageUrl(null)
        void invalidateRewards(houseId)
      } catch {
        const msg = 'Falha de conexão. Tente novamente.'
        setError(msg)
        toast.error(msg)
      }
    })()
  }

  function handleRedeem(reward: Reward) {
    if (redeemingRef.current || redeemMutation.isPending) return
    redeemingRef.current = true
    setError(null)
    redeemMutation.mutate(reward.id)
  }

  const cancellingRef = useRef<string | null>(null)

  async function handleCancelRedemption(redemption: (typeof pendingRedemptions)[number]) {
    if (cancellingRef.current) return
    cancellingRef.current = redemption.id
    setError(null)
    setCancellingId(redemption.id)
    removeRedemptionFromRewardsBundle(queryClient, houseId, redemption.id)
    try {
      const result = await cancelRedemption(redemption.id)
      if (!result.ok) {
        setError(result.error)
        toast.error(result.error, { id: `redeem-cancel-error-${redemption.id}` })
        void invalidateRewards(houseId)
        return
      }
      toast.success('Resgate cancelado.', { id: `redeem-cancel-${redemption.id}` })
      void invalidateRewards(houseId)
    } catch {
      const msg = 'Falha de conexão. Tente novamente.'
      setError(msg)
      toast.error(msg, { id: `redeem-cancel-error-${redemption.id}` })
      void invalidateRewards(houseId)
    } finally {
      cancellingRef.current = null
      setCancellingId(null)
    }
  }

  const myRedemptions = redemptions
  const pendingRedemptions = myRedemptions.filter(
    (redemption) => redemption.status === 'PENDING'
  )

  const groupedRedemptions = useMemo(
    () => groupRedemptionsByStatus(myRedemptions),
    [myRedemptions]
  )

  // 1ª visita sem cache: skeleton. Com cache persistido de OUTRA sessão, segura
  // até a revalidação chegar (evita a "piscada"); offline mostra o cache.
  if (
    (bundlePending && !data) ||
    shouldHoldRestoredData({ dataUpdatedAt, isFetching, isPaused })
  ) {
    return <PageSkeleton cards={3} />
  }
  if (!data) return <QueryError onRetry={() => void refetch()} />

  return (
    <div className="flex flex-col gap-6">
      <Card className="border-0 bg-gradient-to-r from-amber-500 via-yellow-500 to-amber-600 text-white shadow-lg shadow-amber-500/20">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-white/90">
            <Coins className="size-5" />
            Seu saldo
          </CardTitle>
          <CardDescription className="text-white/85">
            Pontos acumulados com tarefas aprovadas.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <p className="font-heading text-4xl font-bold tracking-tight text-white">
            {points} pts
          </p>
          {activeLoan ? (
            <p className="mt-1 flex flex-wrap items-center gap-1.5 text-sm font-medium text-white/90">
              <HandCoins className="size-4" />
              Empréstimo ativo: {activeLoan.remaining_amount} pts restantes
              <span className="rounded-full bg-white/20 px-2 py-0.5 text-xs">
                {activeLoan.installment_amount} pts por tarefa aprovada
              </span>
            </p>
          ) : null}
        </CardContent>
      </Card>

      {error ? (
        <p
          className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive"
          role="alert"
        >
          {error}
        </p>
      ) : null}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
          <ClearableInput
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onClear={() => setSearch('')}
            placeholder="Buscar recompensa..."
            aria-label="Buscar recompensa"
            className="pl-10"
          />
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setError(null)
            setShowSuggestionModal((value) => !value)
          }}
        >
          <Lightbulb className="size-3.5" />
          {showSuggestionModal ? 'Fechar sugestão' : 'Sugerir recompensa'}
        </Button>
      </div>

      <Card className="gap-4">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Gift className="size-4 text-blue-600" />
            Loja de recompensas
            <CountBadge count={rewards.length} />
            <div className="ml-auto flex flex-wrap items-center justify-between gap-2">
              <SortSelect
                value={sort}
                onChange={setSort}
                options={[
                  { value: 'title:asc', label: 'Título (A-Z)' },
                  { value: 'title:desc', label: 'Título (Z-A)' },
                  { value: 'points:asc', label: 'Pontos (menor)' },
                  { value: 'points:desc', label: 'Pontos (maior)' },
                  { value: 'created:desc', label: 'Mais recentes' },
                  { value: 'created:asc', label: 'Mais antigas' },
                ]}
              />
            </div>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">

          {showSuggestionModal ? (
            <Card className="border-dashed shadow-none">
              <CardContent className="flex flex-col gap-3 py-4">
                <form onSubmit={handleSuggest} className="grid gap-3">
                  <div className="grid gap-2">
                    <Label htmlFor="suggestion-title">Recompensa</Label>
                    <ClearableInput
                      id="suggestion-title"
                      name="title"
                      required
                      placeholder="Ex.: um passeio no parque"
                      defaultValue=""
                    />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="suggestion-cost">Quanto acha justo (pts)?</Label>
                    <Input
                      id="suggestion-cost"
                      name="points_cost"
                      type="number"
                      min={1}
                      step={1}
                      placeholder="Opcional"
                    />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="suggestion-description">Detalhes</Label>
                    <RichTextEditor
                      id="suggestion-description"
                      name="description"
                      rows={2}
                      limit={limits.rewardDescription}
                      placeholder="Opcional"
                      className="h-auto w-full min-w-0 rounded-xl border border-input bg-white px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm"
                    />
                  </div>
                  <div className="flex flex-col gap-2">
                    <Label>Foto (opcional)</Label>
                    <ImageUpload
                      folder="suggestions"
                      ownerId={houseId}
                      value={suggestionImageUrl}
                      onChange={setSuggestionImageUrl}
                    />
                    <input type="hidden" name="image_url" value={suggestionImageUrl ?? ''} />
                  </div>
                  <Button type="submit" className="w-full sm:w-fit">
                    Enviar sugestão
                  </Button>
                </form>
              </CardContent>
            </Card>
          ) : null}

          {rewards.length === 0 ? (
            <EmptyState
              icon={Gift}
              accent="bg-amber-100 text-amber-600"
              title="Loja vazia por enquanto"
              message="O administrador está preparando novidades para você. 🛍️"
            />
          ) : sortedRewards.length === 0 ? (
            <p
              className="rounded-xl bg-slate-100 px-3 py-6 text-center text-sm text-slate-500"
              role="status"
            >
              Nenhuma recompensa encontrada para &quot;{search.trim()}&quot;.
            </p>
          ) : (
            <CardColumns className="gap-x-3 sm:columns-2 xl:columns-3 [&>*]:mb-3">
              {sortedRewards.map((reward) => {
                const inactive = !reward.active
                const usage = usageByReward.get(reward.id)
                const dailyReached = isRewardLimitReached(
                  usage?.daily ?? 0,
                  reward.daily_limit
                )
                const monthlyReached = isRewardLimitReached(
                  usage?.monthly ?? 0,
                  reward.monthly_limit
                )
                const limitReached = dailyReached || monthlyReached
                const limitDetails: string[] = []
                if (!isRewardUnlimited(reward.daily_limit)) {
                  limitDetails.push(
                    rewardRemainingLabel('dia', usage?.daily ?? 0, reward.daily_limit)
                  )
                }
                if (!isRewardUnlimited(reward.monthly_limit)) {
                  limitDetails.push(
                    rewardRemainingLabel('mês', usage?.monthly ?? 0, reward.monthly_limit)
                  )
                }
                const disabled =
                  inactive ||
                  pendingId === reward.id ||
                  points < reward.points_cost ||
                  limitReached
                return (
                  <Card
                    key={reward.id}
                    data-inactive={inactive}
                    className={cn(inactive && 'border-slate-300 bg-slate-50')}
                  >
                    <CardContent className="flex flex-col gap-2 py-3">
                      {reward.image_url ? (
                        <img
                          src={reward.image_url}
                          alt=""
                          className={cn(
                            'h-32 w-full rounded-xl border border-slate-200 object-cover',
                            inactive && 'opacity-50 grayscale'
                          )}
                        />
                      ) : null}
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => toggle(reward.id)}
                          aria-expanded={isExpanded(reward.id)}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        >
                          <p className={cn('font-semibold text-slate-800', inactive && 'text-slate-500')}>
                            {reward.emoji ? `${reward.emoji} ` : ''}
                            {reward.title}
                          </p>
                          <ChevronDown
                            className={cn(
                              'size-4 shrink-0 text-slate-400',
                              isHydrated && 'transition-transform duration-200',
                              isExpanded(reward.id) && 'rotate-180'
                            )}
                          />
                        </button>
                        {isLoanReward(reward) ? (
                          <LoanRewardBadge amount={reward.loan_amount} />
                        ) : (
                          <span className="shrink-0 rounded-full bg-amber-100 px-2.5 py-1 text-sm font-semibold text-amber-700">
                            {reward.points_cost} pts
                          </span>
                        )}
                      </div>
                      {isExpanded(reward.id) ? (
                        <>
                          {reward.description ? (
                            <p className="whitespace-pre-wrap text-sm text-slate-500">
                              {parseRichText(reward.description)}
                            </p>
                          ) : null}
                          {isLoanReward(reward) ? (
                            <div className="flex flex-col gap-0.5 text-xs text-slate-500">
                              <span>
                                Você recebe {reward.loan_amount ?? 0} pts e paga{' '}
                                {(reward.loan_amount ?? 0) + (reward.loan_interest ?? 0)} pts no total
                                {reward.loan_interest
                                  ? ` (juros de ${reward.loan_interest} pts)`
                                  : ''}
                                .
                              </span>
                              <span>
                                Parcela de {reward.loan_installment ?? 0} pts por tarefa aprovada.
                              </span>
                            </div>
                          ) : null}
                          {limitDetails.length > 0 ? (
                            <div className="flex flex-col gap-0.5 text-xs text-slate-500">
                              {limitDetails.map((detail) => (
                                <span key={detail}>{detail}</span>
                              ))}
                            </div>
                          ) : null}
                        </>
                      ) : null}
                      <div className="mt-1 flex items-center justify-between gap-2">
                        {inactive ? (
                          <span className="text-xs font-medium text-slate-500">Indisponível</span>
                        ) : isLoanReward(reward) ? (
                          <span className="text-xs font-medium text-emerald-600">
                            Empréstimo sujeito a aprovação
                          </span>
                        ) : dailyReached ? (
                          <span className="text-xs font-medium text-amber-600">Limite diário atingido</span>
                        ) : monthlyReached ? (
                          <span className="text-xs font-medium text-amber-600">Limite mensal atingido</span>
                        ) : points < reward.points_cost ? (
                          <span className="text-xs font-medium text-rose-600">Saldo insuficiente</span>
                        ) : (
                          <span className="text-xs text-slate-400">Saldo suficiente</span>
                        )}
                        <Button size="sm" onClick={() => handleRedeem(reward)} disabled={disabled} className="shrink-0">
                          {inactive
                            ? 'Indisponível'
                            : pendingId === reward.id
                              ? 'Resgatando...'
                              : limitReached
                                ? 'Limite atingido'
                                : isLoanReward(reward)
                                  ? 'Pedir empréstimo'
                                  : 'Resgatar'}
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                )
              })}
            </CardColumns>
          )}
        </CardContent>
      </Card>

      {suggestions.length > 0 ? (
        <section className="grid gap-3 xl:grid-cols-2 xl:items-start">
          <h2 className="flex items-center gap-2 font-heading text-base font-semibold text-slate-800 xl:col-span-2">
            <Lightbulb className="size-4 text-violet-500" />
            Suas sugestões
            <CountBadge count={suggestions.length} />
          </h2>
          {suggestions.map((suggestion) => (
            <Card
              key={suggestion.id}
              data-status={suggestion.status}
              className={cnStatusBorderSuggestion(suggestion.status)}
            >
              <CardContent className="flex items-center justify-between gap-2 py-3">
                <div>
                  <p className="text-sm font-semibold text-slate-800">
                    {suggestion.title}
                  </p>
                  {suggestion.points_cost !== null &&
                    suggestion.points_cost !== undefined ? (
                    <p className="text-xs text-slate-500">
                      {suggestion.points_cost} pts sugeridos
                    </p>
                  ) : null}
                </div>
                <span
                  data-status={suggestion.status}
                  className="shrink-0 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium capitalize text-slate-500 data-[status=PENDING]:bg-amber-100 data-[status=PENDING]:text-amber-700 data-[status=APPROVED]:bg-emerald-50 data-[status=APPROVED]:text-emerald-700 data-[status=REJECTED]:bg-rose-100 data-[status=REJECTED]:text-rose-600"
                >
                  {suggestion.status === 'PENDING'
                    ? 'Aguardando aprovação'
                    : suggestion.status === 'APPROVED'
                      ? 'Aprovada 🎉'
                      : 'Rejeitada'}
                </span>
              </CardContent>
            </Card>
          ))}
        </section>
      ) : null}

      <section className="grid gap-3 xl:grid-cols-2 xl:items-start">
        <h2 className="flex items-center gap-2 font-heading text-base font-semibold text-slate-800 xl:col-span-2">
          <PartyPopper className="size-4 text-amber-500" />
          Resgates esperando aprovação
          <CountBadge count={pendingRedemptions.length} />
        </h2>

        {pendingRedemptions.length === 0 ? (
          <EmptyState
            icon={PartyPopper}
            accent="bg-amber-100 text-amber-600"
            title="Nenhum resgate aguardando"
            message="Quando você pedir um resgate, ele aparece aqui até a aprovação."
          />
        ) : (
          pendingRedemptions.map((redemption) => {
            const reward = rewardById.get(redemption.reward_id)
            return (
              <Card
                key={redemption.id}
                data-status={redemption.status}
                className={cnStatusBorder(redemption.status)}
              >
                <CardContent className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-800">
                      {redemption.rewardTitle}
                    </p>
                    {reward?.description ? (
                      <p className="mt-1 whitespace-pre-wrap text-xs text-slate-500">
                        {parseRichText(reward.description)}
                      </p>
                    ) : null}
                    <p className="text-xs text-slate-500">
                      {isLoanReward(reward) ? (
                        <LoanRequestBadge amount={reward?.loan_amount} />
                      ) : (
                        <>{reward?.points_cost ?? redemption.points_cost} pts</>
                      )}{' '}
                      · <FormattedDateTime iso={getRedemptionDisplayDate(redemption)} />
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span
                      data-status={redemption.status}
                      className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-700"
                    >
                      Aguardando aprovação
                    </span>
                    <Button
                      className="bg-red-100 text-red-700"
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void handleCancelRedemption(redemption)}
                      disabled={cancellingId === redemption.id}
                    >
                      {cancellingId === redemption.id ? 'Cancelando...' : 'Desistir'}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )
          })
        )}
      </section>

      <section className="grid gap-3 xl:grid-cols-2 xl:items-start">
        <h2 className="flex items-center gap-2 font-heading text-base font-semibold text-slate-800 xl:col-span-2">
          <PartyPopper className="size-4 text-amber-500" />
          Seus resgates
          <CountBadge count={myRedemptions.length} />
        </h2>

        {myRedemptions.length === 0 ? (
          <EmptyState
            icon={PartyPopper}
            accent="bg-violet-100 text-violet-600"
            title="Nenhum resgate solicitado ainda"
            message="Ao trocar seus pontos, o pedido aparece aqui. 🎁"
          />
        ) : (
          groupedRedemptions.map((redemption) => (
            <Card
              key={redemption.id}
              data-status={redemption.status}
              className={cnStatusBorder(redemption.status)}
            >
              <CardContent className="flex items-center justify-between gap-2 py-3">
                <div>
                  <p className="text-sm font-semibold text-slate-800">
                    {redemption.rewardTitle}
                  </p>
                  <p className="text-xs text-slate-500">
                    {(() => {
                      const reward = rewardById.get(redemption.reward_id)
                      return isLoanReward(reward) ? (
                        <LoanRequestBadge amount={reward?.loan_amount} />
                      ) : (
                        <>{reward?.points_cost ?? redemption.points_cost} pts</>
                      )
                    })()}{' '}
                    · <FormattedDateTime iso={getRedemptionDisplayDate(redemption)} />
                  </p>
                </div>
                <span
                  data-status={redemption.status}
                  className="shrink-0 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium capitalize text-slate-500 data-[status=PENDING]:bg-amber-100 data-[status=PENDING]:text-amber-700 data-[status=APPROVED]:bg-emerald-50 data-[status=APPROVED]:text-emerald-700 data-[status=REJECTED]:bg-rose-100 data-[status=REJECTED]:text-rose-600"
                >
                  {redemption.status === 'PENDING'
                    ? 'Aguardando aprovação'
                    : redemption.status === 'APPROVED'
                      ? 'Aprovado'
                      : 'Rejeitado'}
                  {redemption.totalCount > 1 && (
                    <span className="px-2.5 py-1 text-xs font-semibold">
                      {redemption.totalCount}x
                    </span>
                  )}
                </span>
              </CardContent>
            </Card>
          ))
        )}
      </section>
    </div>
  )
}

function cnStatusBorder(status: Redemption['status']) {
  return status === 'APPROVED'
    ? 'border-l-4 border-l-emerald-500'
    : status === 'REJECTED'
      ? 'border-l-4 border-l-rose-400'
      : 'border-l-4 border-l-amber-400'
}

function cnStatusBorderSuggestion(status: Tables<'reward_suggestions'>['status']) {
  return status === 'APPROVED'
    ? 'border-l-4 border-l-emerald-500'
    : status === 'REJECTED'
      ? 'border-l-4 border-l-rose-400'
      : 'border-l-4 border-l-amber-400'
}