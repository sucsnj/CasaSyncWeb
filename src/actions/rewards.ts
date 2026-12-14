'use server'

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/utils/supabase/admin'
import {
  getActiveAdminHouse,
  getDependentHouse,
  getSessionProfile,
} from '@/utils/house'
import {
  notifyHouse,
  notifyUser,
  toPushPayload,
  type NotifyInput,
  type NotifyHouseInput,
} from '@/utils/notifications'
import {
  getHouseRewardPricingSettings,
  getHouseTextLimitsSettings,
  getHouseTimezoneSettings,
} from '@/utils/house-settings'
import { checkTextLimit } from '@/utils/text-limits'
import {
  countRewardRedemptionsSince,
  isRewardUnlimited,
  validateRewardLimit,
  type RedemptionForLimit,
} from '@/utils/reward-limits'
import {
  isLoanRewardType,
  loanTotalRepayment,
  normalizeLoanInterest,
  validateLoanRewardInput,
} from '@/utils/loan'
import { zonedDayStart, zonedMonthStart } from '@/utils/timezone'
import type { RewardPricingSettings } from '@/utils/settings'
import { sendPushToHouseAdmins, sendPushToUser } from './push'
import { registerAchievementProgress } from './achievements'
import type { ActionResult } from './types'

type CreateRewardInput = {
  title: string
  description: string | null
  pointsCost: number
  emoji: string | null
  imageUrl: string | null
  /** Limite de resgates por dia (0 = ilimitado). */
  dailyLimit?: number
  /** Limite de resgates por mês (0 = ilimitado). */
  monthlyLimit?: number
  type?: 'loan' | null
  loanAmount?: number | null
  loanInstallment?: number | null
  loanInterest?: number | null
}

export type RewardPatch = {
  title?: string
  description?: string | null
  points_cost?: number
  emoji?: string | null
  image_url?: string | null
  /** Limite de resgates por dia (0 = ilimitado). */
  daily_limit?: number
  /** Limite de resgates por mês (0 = ilimitado). */
  monthly_limit?: number
  type?: 'loan' | null
  loan_amount?: number | null
  loan_installment?: number | null
  loan_interest?: number | null
}

async function assertAdminCanManage(
  admin: ReturnType<typeof createAdminClient>,
  houseId: string
): Promise<{ ok: true; adminId: string } | { ok: false; error: string }> {
  const { user, profile } = await getSessionProfile()

  if (!user || profile?.user_role !== 'ADMIN') {
    return { ok: false, error: 'Apenas administradores podem executar esta ação.' }
  }

  const { data: membership } = await admin
    .from('house_members')
    .select('id')
    .eq('house_id', houseId)
    .eq('profile_id', user.id)
    .eq('role', 'ADMIN')
    .maybeSingle()

  if (!membership) {
    return { ok: false, error: 'Casa não encontrada ou sem permissão.' }
  }

  return { ok: true, adminId: user.id }
}

type LoanBlockState = { activeLoan: boolean; pendingLoanRequest: boolean }

async function getDependentLoanBlockState(
  admin: ReturnType<typeof createAdminClient>,
  dependentId: string,
  options?: { excludeRedemptionId?: string }
): Promise<LoanBlockState> {
  const pendingBase = admin
    .from('reward_redemptions')
    .select('id, rewards!inner(type)')
    .eq('profile_id', dependentId)
    .eq('status', 'PENDING')
    .eq('rewards.type', 'loan')
    .limit(1)
  // Na APROVAÇÃO, o próprio resgate sendo aprovado ainda está PENDING: sem
  // excluí-lo, todo pedido de empréstimo se auto-bloquearia.
  const pendingQuery = options?.excludeRedemptionId
    ? pendingBase.neq('id', options.excludeRedemptionId)
    : pendingBase

  const [{ data: activeLoan }, { data: pendingLoanReq }] = await Promise.all([
    admin
      .from('dependent_loans')
      .select('id')
      .eq('dependent_id', dependentId)
      .eq('status', 'active')
      .limit(1)
      .maybeSingle(),
    pendingQuery.maybeSingle(),
  ])
  return { activeLoan: !!activeLoan, pendingLoanRequest: !!pendingLoanReq }
}

function loanBlockedMessage(state: LoanBlockState): string | null {
  if (state.activeLoan) return 'Este dependente já possui um empréstimo ativo. Quite o empréstimo antes de gerenciar recompensas de empréstimo.'
  if (state.pendingLoanRequest) return 'Existe um pedido de empréstimo aguardando aprovação para este dependente.'
  return null
}

/**
 * Ajusta `profiles.points` somando `delta` com update guardado + retry (mesmo
 * padrão de `adjustPoints` em actions/tasks.ts). Aceita saldo negativo.
 */
async function adjustPointsGuarded(
  admin: ReturnType<typeof createAdminClient>,
  profileId: string,
  delta: number
): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const { data: profile } = await admin
      .from('profiles')
      .select('points')
      .eq('id', profileId)
      .maybeSingle()
    if (!profile) return false
    const current = profile.points ?? 0
    const { data: updated, error } = await admin
      .from('profiles')
      .update({ points: current + delta })
      .eq('id', profileId)
      .eq('points', current)
      .select('id')
    if (error) return false
    if (updated && updated.length > 0) return true
  }
  return false
}

async function hasHouseLoanBlockedDependent(
  admin: ReturnType<typeof createAdminClient>,
  houseId: string
): Promise<string | null> {
  const { data: depMembers } = await admin
    .from('house_members')
    .select('profile_id')
    .eq('house_id', houseId)
    .eq('role', 'DEPENDENT')
  for (const dep of depMembers ?? []) {
    const state = await getDependentLoanBlockState(admin, dep.profile_id)
    const msg = loanBlockedMessage(state)
    if (msg) return msg
  }
  return null
}

export async function createReward(input: CreateRewardInput): Promise<ActionResult> {
  const activeHouse = await getActiveAdminHouse()
  if (!activeHouse) return { ok: false, error: 'Selecione uma casa primeiro.' }

  const admin = createAdminClient()
  const auth = await assertAdminCanManage(admin, activeHouse.id)
  if (!auth.ok) return auth

  const title = input.title.trim()
  if (!title) return { ok: false, error: 'Informe o título da recompensa.' }
  const isLoan = isLoanRewardType(input.type)
  if (!isLoan && input.pointsCost <= 0) {
    return { ok: false, error: 'O custo deve ser maior que zero.' }
  }

  // Limitadores de resgate (0 = ilimitado) — fail closed, antes de gravar.
  const dailyLimit = Number(input.dailyLimit ?? 0)
  const monthlyLimit = Number(input.monthlyLimit ?? 0)
  const dailyLimitError = validateRewardLimit(dailyLimit, 'diário')
  if (dailyLimitError) return { ok: false, error: dailyLimitError }
  const monthlyLimitError = validateRewardLimit(monthlyLimit, 'mensal')
  if (monthlyLimitError) return { ok: false, error: monthlyLimitError }

  const loanAmount = isLoan ? Math.trunc(Number(input.loanAmount)) : null
  const loanInstallment = isLoan ? Math.trunc(Number(input.loanInstallment)) : null
  // Juros mínimo configurado pela casa (piso absoluto de 5%): juros omitidos ou
  // abaixo do mínimo são elevados automaticamente.
  const loanSettings = isLoan ? await getHouseRewardPricingSettings(activeHouse.id) : null
  if (isLoan && !loanSettings?.loanEnabled) {
    return { ok: false, error: 'Os empréstimos estão desativados nas configurações da casa.' }
  }
  const loanMinInterestRate = loanSettings?.loanMinInterestRate ?? 0
  const loanInterest = isLoan
    ? normalizeLoanInterest(Number(loanAmount), input.loanInterest, loanMinInterestRate)
    : null
  if (isLoan) {
    const loanError = validateLoanRewardInput({
      type: 'loan',
      loanAmount,
      loanInstallment,
      loanInterest,
      interestPercent: loanMinInterestRate,
    })
    if (loanError) return { ok: false, error: loanError }
    const blocked = await hasHouseLoanBlockedDependent(admin, activeHouse.id)
    if (blocked) return { ok: false, error: blocked }
  }

  // Limite de caracteres da descrição (chave `text_limits`, 0 = sem limite).
  const limits = await getHouseTextLimitsSettings(activeHouse.id)
  const descriptionError = checkTextLimit(
    'da recompensa',
    input.description,
    limits.rewardDescription
  )
  if (descriptionError) return { ok: false, error: descriptionError }

  const { error } = await admin.from('rewards').insert({
    house_id: activeHouse.id,
    title,
    description: input.description?.trim() ? input.description.trim() : null,
    points_cost: isLoan ? 0 : input.pointsCost,
    emoji: input.emoji?.trim() ? input.emoji.trim().slice(0, 8) : null,
    image_url: input.imageUrl?.trim() ? input.imageUrl.trim() : null,
    daily_limit: dailyLimit,
    monthly_limit: monthlyLimit,
    type: isLoan ? 'loan' : null,
    loan_amount: isLoan ? loanAmount : null,
    loan_installment: isLoan ? loanInstallment : null,
    loan_interest: isLoan ? loanInterest : null,
    created_by: auth.adminId,
  })

  if (error) return { ok: false, error: 'Falha ao criar a recompensa.' }

  await notifyHouse(admin, {
    houseId: activeHouse.id,
    actorId: auth.adminId,
    side: 'DEPENDENTS',
    type: 'REWARD_CREATED',
    title: 'Nova recompensa',
    body: isLoan
      ? `"${title}" entrou na loja como empréstimo de ${loanAmount} pts (juros ${loanInterest ?? 0} pts).`
      : `"${title}" entrou na loja por ${input.pointsCost} pts.`,
    link: '/rewards',
  })

  return { ok: true, message: `Recompensa "${title}" criada.` }
}

/**
 * Lê a recompensa **com** os limitadores de resgate.
 *
 * Se as colunas `daily_limit`/`monthly_limit` ainda não existirem no banco
 * (SQL `rewards_redemption_limits.sql` pendente), o app segue **sem limite**
 * em vez de derrubar a loja: é degradação de disponibilidade, não uma barreira
 * de segurança (o teto é uma regra de uso, não uma trava de autorização).
 */
async function readRewardWithLimits(
  admin: ReturnType<typeof createAdminClient>,
  rewardId: string
): Promise<{
  id: string
  house_id: string
  title: string
  points_cost: number
  active: boolean
  daily_limit: number
  monthly_limit: number
  type: string | null
  loan_amount: number | null
  loan_installment: number | null
  loan_interest: number | null
} | null> {
  const { data, error } = await admin
    .from('rewards')
    .select('id, house_id, title, points_cost, active, daily_limit, monthly_limit, type, loan_amount, loan_installment, loan_interest')
    .eq('id', rewardId)
    .maybeSingle()

  if (!error && data) return data

  const { data: fallback } = await admin
    .from('rewards')
    .select('id, house_id, title, points_cost, active')
    .eq('id', rewardId)
    .maybeSingle()

  if (!fallback) return null
  return { ...fallback, daily_limit: 0, monthly_limit: 0, type: null, loan_amount: null, loan_installment: null, loan_interest: null }
}

/**
 * DEPENDENTE solicita o resgate. A validação de saldo acontece aqui (no
 * momento do pedido) e é revalidada de novo na aprovação — dois checagens
 * porque o saldo pode mudar entre o pedido e a aprovação.
 *
 * Os **limitadores de resgate** (`daily_limit`/`monthly_limit`, 0 = ilimitado)
 * são checados aqui: a contagem é do próprio dependente, para aquela
 * recompensa, dentro da janela (dia/mês corrente no **fuso da casa**), e
 * considera só os resgates que ocupam a vaga (pendente/aprovado) — um
 * resgate recusado pelo ADMIN não consome o limite.
 */
export async function requestRedemption(rewardId: string): Promise<ActionResult> {
  const { user, profile } = await getSessionProfile()
  if (!user || profile?.user_role !== 'DEPENDENT') {
    return { ok: false, error: 'Apenas dependentes podem solicitar resgates.' }
  }

  const house = await getDependentHouse(user.id)
  if (!house) return { ok: false, error: 'Você ainda não está vinculado a uma casa.' }

  const admin = createAdminClient()

  const reward = await readRewardWithLimits(admin, rewardId)

  if (!reward || reward.house_id !== house.id) {
    return { ok: false, error: 'Recompensa não encontrada na sua casa.' }
  }
  if (reward.active === false) {
    return { ok: false, error: 'Recompensa indisponível no momento.' }
  }

  const { data: dependent } = await admin
    .from('profiles')
    .select('points')
    .eq('id', user.id)
    .maybeSingle()

  const isLoan = isLoanRewardType((reward as { type?: string | null }).type)
  if (isLoan) {
    if (!reward.loan_amount || !reward.loan_installment) {
      return { ok: false, error: 'Configuração de empréstimo inválida nesta recompensa.' }
    }
    const { loanEnabled } = await getHouseRewardPricingSettings(house.id)
    if (!loanEnabled) {
      return { ok: false, error: 'Os empréstimos estão desativados nas configurações da casa.' }
    }
    const block = await getDependentLoanBlockState(admin, user.id)
    const blockMsg = loanBlockedMessage(block)
    if (blockMsg) {
      return { ok: false, error: blockMsg }
    }
  } else if (!dependent || dependent.points < reward.points_cost) {
    return { ok: false, error: 'Saldo de pontos insuficiente.' }
  }

  // Limitadores: 0 = ilimitado (sem query). A janela é a do fuso da CASA.
  const needsDaily = !isRewardUnlimited(reward.daily_limit)
  const needsMonthly = !isRewardUnlimited(reward.monthly_limit)

  let dailyUsed = 0
  let monthlyUsed = 0
  let dayStartIso: string | undefined
  let monthStartIso: string | undefined
  let sinceIso: string | undefined
  let atBoundary = false

  if (needsDaily || needsMonthly) {
    const { timezone } = await getHouseTimezoneSettings(house.id)
    const now = new Date()
    if (needsDaily) dayStartIso = zonedDayStart(timezone, now).toISOString()
    if (needsMonthly) monthStartIso = zonedMonthStart(timezone, now).toISOString()
    // A janela do mês é a mais larga e cobre a do dia — uma query só.
    sinceIso = monthStartIso ?? dayStartIso

    const { data: used } = await admin
      .from('reward_redemptions')
      .select('reward_id, status, created_at')
      .eq('house_id', house.id)
      .eq('profile_id', user.id)
      .eq('reward_id', reward.id)
      .gte('created_at', sinceIso)

    const rows = (used ?? []) as RedemptionForLimit[]
    if (dayStartIso) {
      dailyUsed = countRewardRedemptionsSince(rows, reward.id, dayStartIso)
    }
    if (monthStartIso) {
      monthlyUsed = countRewardRedemptionsSince(rows, reward.id, monthStartIso)
    }
    // Só a inserção que ocupa a ÚLTIMA vaga do limite precisa reler a contagem
    // (no caso comum não há round-trip extra).
    atBoundary =
      (needsDaily && dailyUsed === reward.daily_limit - 1) ||
      (needsMonthly && monthlyUsed === reward.monthly_limit - 1)
  }

  const dailyLimitError =
    needsDaily && dailyUsed >= reward.daily_limit
      ? `Limite diário atingido: "${reward.title}" pode ser resgatada no máximo ${reward.daily_limit}x por dia.`
      : null
  const monthlyLimitError =
    needsMonthly && monthlyUsed >= reward.monthly_limit
      ? `Limite mensal atingido: "${reward.title}" pode ser resgatada no máximo ${reward.monthly_limit}x por mês.`
      : null
  if (dailyLimitError) return { ok: false, error: dailyLimitError }
  if (monthlyLimitError) return { ok: false, error: monthlyLimitError }

  const { data: inserted, error } = await admin
    .from('reward_redemptions')
    .insert({
      house_id: house.id,
      reward_id: reward.id,
      profile_id: user.id,
      points_cost: reward.points_cost,
      status: 'PENDING',
      // Snapshot dos termos do empréstimo: edição da recompensa ou mudança do
      // juros mínimo depois do pedido não alteram a aprovação. Só entra em
      // loan (resgates comuns funcionam mesmo sem a migration aplicada).
      ...(isLoan
        ? {
            loan_amount: reward.loan_amount,
            loan_installment: reward.loan_installment,
            loan_interest: reward.loan_interest,
          }
        : {}),
    })
    .select('id')
    .single()

  if (error || !inserted) {
    return { ok: false, error: 'Falha ao solicitar o resgate.' }
  }

  // Fecha a corrida: dois pedidos simultâneos podem passar a contagem ao mesmo
  // tempo. Quando a inserção ocupa a última vaga, a contagem é relida e, se
  // estourou o limite, o pedido é desfeito (a corrida perde para quem chegou
  // primeiro) — fail closed, sem passar do teto.
  if (atBoundary && sinceIso) {
    const { data: after } = await admin
      .from('reward_redemptions')
      .select('reward_id, status, created_at')
      .eq('house_id', house.id)
      .eq('profile_id', user.id)
      .eq('reward_id', reward.id)
      .gte('created_at', sinceIso)

    const rows = (after ?? []) as RedemptionForLimit[]
    const dailyAfter = dayStartIso
      ? countRewardRedemptionsSince(rows, reward.id, dayStartIso)
      : 0
    const monthlyAfter = monthStartIso
      ? countRewardRedemptionsSince(rows, reward.id, monthStartIso)
      : 0

    const overDaily = needsDaily && dailyAfter > reward.daily_limit
    const overMonthly = needsMonthly && monthlyAfter > reward.monthly_limit

    if (overDaily || overMonthly) {
      await admin.from('reward_redemptions').delete().eq('id', inserted.id)
      return {
        ok: false,
        error: overDaily
          ? `Limite diário atingido: "${reward.title}" pode ser resgatada no máximo ${reward.daily_limit}x por dia.`
          : `Limite mensal atingido: "${reward.title}" pode ser resgatada no máximo ${reward.monthly_limit}x por mês.`,
      }
    }
  }

  const notifInput: NotifyHouseInput = {
    houseId: house.id,
    actorId: user.id,
    side: 'ADMINS',
    excludeUserId: user.id,
    type: 'REDEMPTION_REQUESTED',
    title: isLoan ? 'Novo pedido de empréstimo' : 'Novo resgate',
    body: isLoan
      ? `${profile?.full_name ?? 'O dependente'} pediu o empréstimo "${reward.title}" (${(reward as { loan_amount?: number | null }).loan_amount ?? 0} pts).`
      : `${profile?.full_name ?? 'O dependente'} resgatou "${reward.title}" (${reward.points_cost} pts).`,
    link: '/rewards',
  }

  await notifyHouse(admin, notifInput, { dispatchPush: false })

  try {
    await sendPushToHouseAdmins(house.id, toPushPayload(notifInput), user.id)
    console.log(`[PUSH] Resgate solicitado → push disparado para os ADMINs da casa ${house.id}`)
  } catch (err) {
    console.error('[PUSH] Falha ao disparar push na solicitação de resgate:', err)
  }

  return { ok: true, message: `Resgate de "${reward.title}" solicitado.` }
}

/**
 * Novo custo de uma recompensa após um resgate aprovado, conforme a
 * configuração da casa (ver `RewardPricingSettings`):
 * - custo <= `noIncreaseMax` → **não encarece**;
 * - custo <= `midMax` → `midRate`; acima → `highRate`;
 * - quando encarece, o aumento mínimo é de `minBump` pontos.
 * Chamada só quando `settings.enabled`; retorna `null` se não mudar.
 */
function nextRewardCost(
  currentCost: number,
  settings: RewardPricingSettings
): number | null {
  if (currentCost <= settings.noIncreaseMax) return null
  const rate = currentCost <= settings.midMax ? settings.midRate : settings.highRate
  const bumped = Math.round(currentCost * (1 + rate))
  return Math.max(bumped, currentCost + settings.minBump)
}

/**
 * ADMIN aprova o resgate e DEBITA os pontos do dependente.
 * A escrita condicional usa `.eq('status','PENDING')` + `.gte('points', cost)`
 * para que requisições concorrentes não gastem o mesmo saldo duas vezes.
 */
export async function approveRedemption(redemptionId: string): Promise<ActionResult> {
  const activeHouse = await getActiveAdminHouse()
  if (!activeHouse) return { ok: false, error: 'Selecione uma casa primeiro.' }

  const admin = createAdminClient()
  const auth = await assertAdminCanManage(admin, activeHouse.id)
  if (!auth.ok) return auth

  // Tenta a leitura com o snapshot do empréstimo; antes da migration aplicada
  // a coluna não existe e cai no fallback (resgates comuns seguem funcionando).
  const { data: redemptionFull, error: redemptionError } = await admin
    .from('reward_redemptions')
    .select('house_id, status, profile_id, points_cost, reward_id, loan_amount, loan_installment, loan_interest')
    .eq('id', redemptionId)
    .maybeSingle()

  let redemption: {
    house_id: string
    status: string
    profile_id: string
    points_cost: number
    reward_id: string
    loan_amount: number | null
    loan_installment: number | null
    loan_interest: number | null
  } | null = redemptionFull
  if (redemptionError) {
    const { data: fallback } = await admin
      .from('reward_redemptions')
      .select('house_id, status, profile_id, points_cost, reward_id')
      .eq('id', redemptionId)
      .maybeSingle()
    redemption = fallback
      ? { ...fallback, loan_amount: null, loan_installment: null, loan_interest: null }
      : null
  }

  if (!redemption || redemption.house_id !== activeHouse.id) {
    return { ok: false, error: 'Resgate não encontrado nesta casa.' }
  }
  if (redemption.status !== 'PENDING') {
    return { ok: false, error: 'Este resgate já foi resolvido.' }
  }

  const { data: dependent } = await admin
    .from('profiles')
    .select('points')
    .eq('id', redemption.profile_id)
    .maybeSingle()

  const { data: rewardForLoan } = await admin
    .from('rewards')
    .select('id, points_cost, type, loan_amount, loan_installment, loan_interest, title, active')
    .eq('id', redemption.reward_id)
    .maybeSingle()

  const isLoan = isLoanRewardType(rewardForLoan?.type)
  if (!isLoan && (!dependent || dependent.points < redemption.points_cost)) {
    return { ok: false, error: 'Saldo insuficiente. Rejeite ou reavalie o pedido.' }
  }
  // Termos CONGELADOS no pedido (`loan_*` do resgate); fallback para pedidos
  // antigos sem snapshot. Edição da recompensa/juros mínimo depois do pedido não
  // muda o que será aprovado.
  const loanTerms = isLoan
    ? {
        amount: Math.trunc(Number(redemption.loan_amount ?? rewardForLoan?.loan_amount)),
        installment: Math.trunc(
          Number(redemption.loan_installment ?? rewardForLoan?.loan_installment)
        ),
        interest: Math.max(
          0,
          Math.trunc(Number(redemption.loan_interest ?? rewardForLoan?.loan_interest ?? 0))
        ),
      }
    : null
  if (isLoan) {
    const { loanEnabled } = await getHouseRewardPricingSettings(activeHouse.id)
    if (!loanEnabled) {
      return { ok: false, error: 'Os empréstimos estão desativados nas configurações da casa.' }
    }
    const block = await getDependentLoanBlockState(admin, redemption.profile_id, {
      excludeRedemptionId: redemptionId,
    })
    const blockMsg = loanBlockedMessage(block)
    if (blockMsg) return { ok: false, error: blockMsg }
    if (
      !loanTerms ||
      !Number.isInteger(loanTerms.amount) ||
      loanTerms.amount < 1 ||
      !Number.isInteger(loanTerms.installment) ||
      loanTerms.installment < 1 ||
      loanTerms.installment > loanTerms.amount + loanTerms.interest
    ) {
      return { ok: false, error: 'Configuração de empréstimo inválida nesta recompensa.' }
    }
  }

  const { data: resolved, error: redeemError } = await admin
    .from('reward_redemptions')
    .update({
      status: 'APPROVED',
      approved_by: auth.adminId,
      resolved_at: new Date().toISOString(),
    })
    .eq('id', redemptionId)
    .eq('status', 'PENDING')
    .select('id')

  if (redeemError || !resolved || resolved.length === 0) {
    return { ok: false, error: 'Resgate já resolvido por outra solicitação.' }
  }

  if (isLoan && rewardForLoan && loanTerms) {
    const { amount: loanAmount, installment, interest } = loanTerms
    const totalDebt = loanTotalRepayment(loanAmount, interest)
    const credited = await adjustPointsGuarded(admin, redemption.profile_id, loanAmount)
    if (!credited) {
      await admin
        .from('reward_redemptions')
        .update({ status: 'PENDING', approved_by: null, resolved_at: null })
        .eq('id', redemptionId)
      return { ok: false, error: 'Falha ao creditar o empréstimo. Resgate revertido.' }
    }

    // `initial_amount`/`remaining_amount` guardam a DÍVIDA TOTAL (valor + juros):
    // o dependente recebe `loan_amount`, mas paga o total com as parcelas.
    const { error: loanError } = await admin.from('dependent_loans').insert({
      dependent_id: redemption.profile_id,
      reward_id: rewardForLoan.id,
      initial_amount: totalDebt,
      remaining_amount: totalDebt,
      installment_amount: installment,
      status: 'active',
    })
    if (loanError) {
      // rollback best-effort
      await adjustPointsGuarded(admin, redemption.profile_id, -loanAmount)
      await admin.from('reward_redemptions').update({ status: 'PENDING', approved_by: null, resolved_at: null }).eq('id', redemptionId)
      return { ok: false, error: 'Falha ao criar o empréstimo ativo. Resgate revertido.' }
    }

    await admin
      .from('rewards')
      .update({ active: false })
      .eq('house_id', activeHouse.id)
      .eq('type', 'loan')

    const notifInput: NotifyInput & { recipientId: string } = {
      houseId: activeHouse.id,
      recipientId: redemption.profile_id,
      actorId: auth.adminId,
      type: 'REDEMPTION_APPROVED',
      title: 'Empréstimo aprovado',
      body: `Seu empréstimo "${rewardForLoan.title}" foi aprovado. Você recebeu +${loanAmount} pts${interest > 0 ? ` e vai pagar ${totalDebt} pts no total (juros de ${interest} pts)` : ''}. Parcela: ${installment} pts por tarefa aprovada.`,
      link: '/rewards',
    }
    await notifyUser(admin, notifInput, { dispatchPush: false })
    try {
      await sendPushToUser(redemption.profile_id, toPushPayload(notifInput))
    } catch (err) {
      console.error('[PUSH] Falha ao disparar push na aprovação de empréstimo:', err)
    }
    revalidatePath('/dashboard/dependent')
    return { ok: true, message: 'Empréstimo aprovado, saldo creditado e recompensa desativada.' }
  }

  const { data: debited, error: debitError } = await admin
    .from('profiles')
    .update({ points: (dependent?.points ?? 0) - redemption.points_cost })
    .eq('id', redemption.profile_id)
    .gte('points', redemption.points_cost)
    .select('id')

  if (debitError || !debited || debited.length === 0) {
    await admin
      .from('reward_redemptions')
      .update({ status: 'PENDING', approved_by: null, resolved_at: null })
      .eq('id', redemptionId)
    return { ok: false, error: 'Falha ao debitar pontos. Resgate revertido.' }
  }

  // Recompensa encarece a cada resgate aprovado SE o ADMIN da casa tiver o
  // aumento automático ligado (configuração por casa em `house_settings`). Lê o
  // custo atual da recompensa (não o snapshot do resgate). O `.eq('points_cost', ...)`
  // impede que duas aprovações concorrentes sobrescrevam o aumento uma da outra.
  const rewardSettings = await getHouseRewardPricingSettings(activeHouse.id)
  const { data: reward } = await admin
    .from('rewards')
    .select('id, points_cost')
    .eq('id', redemption.reward_id)
    .maybeSingle()

  let newCost: number | null = null
  if (reward && rewardSettings.enabled) {
    newCost = nextRewardCost(reward.points_cost, rewardSettings)
  }

  if (reward && newCost !== null && newCost !== reward.points_cost) {
    const { data: bumped, error: bumpError } = await admin
      .from('rewards')
      .update({ points_cost: newCost })
      .eq('id', redemption.reward_id)
      .eq('points_cost', reward.points_cost)
      .select('id')

    if (bumpError || !bumped || bumped.length === 0) {
      // Aprovação encalhou antes de encarecer a recompensa: devolve o débito e
      // reabre o resgate para reprocessar (mesmo padrão de rollback do débito).
      await admin
        .from('reward_redemptions')
        .update({ status: 'PENDING', approved_by: null, resolved_at: null })
        .eq('id', redemptionId)
      await admin
        .from('profiles')
        .update({ points: dependent?.points ?? 0 })
        .eq('id', redemption.profile_id)
      return {
        ok: false,
        error: 'Falha ao aplicar o aumento de custo. Resgate revertido.',
      }
    }
  }

  const notifInput: NotifyInput & { recipientId: string } = {
    houseId: activeHouse.id,
    recipientId: redemption.profile_id,
    actorId: auth.adminId,
    type: 'REDEMPTION_APPROVED',
    title: 'Resgate aprovado',
    body: newCost
      ? `Seu resgate foi aprovado. −${redemption.points_cost} pts. A recompensa agora custa ${newCost} pts.`
      : `Seu resgate foi aprovado. −${redemption.points_cost} pts.`,
    link: '/rewards',
  }

  await notifyUser(admin, notifInput, { dispatchPush: false })

  try {
    await sendPushToUser(redemption.profile_id, toPushPayload(notifInput))
    console.log(`[PUSH] Resgate aprovado → push disparado para o dependente ${redemption.profile_id}`)
  } catch (err) {
    console.error('[PUSH] Falha ao disparar push na aprovação de resgate:', err)
  }

  // Conquistas: um resgate aprovado conta em REWARDS_CLAIMED (best-effort).
  await registerAchievementProgress(
    activeHouse.id,
    redemption.profile_id,
    'REWARDS_CLAIMED',
    1,
    auth.adminId
  )

  revalidatePath('/dashboard/dependent')

  return { ok: true, message: 'Resgate aprovado e pontos debitados.' }
}

export async function rejectRedemption(redemptionId: string): Promise<ActionResult> {
  const activeHouse = await getActiveAdminHouse()
  if (!activeHouse) return { ok: false, error: 'Selecione uma casa primeiro.' }

  const admin = createAdminClient()
  const auth = await assertAdminCanManage(admin, activeHouse.id)
  if (!auth.ok) return auth

  const { data: redemption } = await admin
    .from('reward_redemptions')
    .select('house_id, status, profile_id')
    .eq('id', redemptionId)
    .maybeSingle()

  if (!redemption || redemption.house_id !== activeHouse.id) {
    return { ok: false, error: 'Resgate não encontrado nesta casa.' }
  }
  if (redemption.status !== 'PENDING') {
    return { ok: false, error: 'Este resgate já foi resolvido.' }
  }

  const { error } = await admin
    .from('reward_redemptions')
    .update({
      status: 'REJECTED',
      approved_by: auth.adminId,
      resolved_at: new Date().toISOString(),
    })
    .eq('id', redemptionId)
    .eq('status', 'PENDING')

  if (error) return { ok: false, error: 'Falha ao rejeitar o resgate.' }

  const notifInput: NotifyInput & { recipientId: string } = {
    houseId: activeHouse.id,
    recipientId: redemption.profile_id,
    actorId: auth.adminId,
    type: 'REDEMPTION_REJECTED',
    title: 'Resgate recusado',
    body: 'Seu resgate foi recusado.',
    link: '/rewards',
  }

  await notifyUser(admin, notifInput, { dispatchPush: false })

  try {
    await sendPushToUser(redemption.profile_id, toPushPayload(notifInput))
    console.log(`[PUSH] Resgate recusado → push disparado para o dependente ${redemption.profile_id}`)
  } catch (err) {
    console.error('[PUSH] Falha ao disparar push na rejeição de resgate:', err)
  }

  return { ok: true, message: 'Resgate rejeitado.' }
}

/** DEPENDENTE cancela o próprio resgate enquanto estiver pendente. */
export async function cancelRedemption(redemptionId: string): Promise<ActionResult> {
  const { user, profile } = await getSessionProfile()
  if (!user || profile?.user_role !== 'DEPENDENT') {
    return { ok: false, error: 'Apenas dependentes podem cancelar resgates.' }
  }

  const house = await getDependentHouse(user.id)
  if (!house) return { ok: false, error: 'Você ainda não está vinculado a uma casa.' }

  const admin = createAdminClient()
  const { data: redemption } = await admin
    .from('reward_redemptions')
    .select('id, house_id, profile_id, status, reward_id, points_cost')
    .eq('id', redemptionId)
    .maybeSingle()

  if (!redemption || redemption.house_id !== house.id || redemption.profile_id !== user.id) {
    return { ok: false, error: 'Resgate não encontrado.' }
  }
  if (redemption.status !== 'PENDING') {
    return { ok: false, error: 'Este resgate já foi resolvido.' }
  }

  const { data: reward } = await admin
    .from('rewards')
    .select('title')
    .eq('id', redemption.reward_id)
    .maybeSingle()

  const { data: deleted, error } = await admin
    .from('reward_redemptions')
    .delete()
    .eq('id', redemptionId)
    .eq('profile_id', user.id)
    .eq('status', 'PENDING')
    .select('id')

  if (error || !deleted || deleted.length === 0) {
    return { ok: false, error: 'Falha ao cancelar o resgate.' }
  }

  const rewardTitle = reward?.title ?? 'uma recompensa'
  const notifInput: NotifyHouseInput = {
    houseId: house.id,
    actorId: user.id,
    side: 'ADMINS',
    excludeUserId: user.id,
    type: 'REDEMPTION_CANCELLED',
    title: 'Resgate cancelado',
    body: `${profile?.full_name ?? 'O dependente'} cancelou o resgate de "${rewardTitle}".`,
    link: '/rewards',
  }

  await notifyHouse(admin, notifInput, { dispatchPush: false })

  try {
    await sendPushToHouseAdmins(house.id, toPushPayload(notifInput), user.id)
    console.log(`[PUSH] Resgate cancelado → push disparado para os ADMINs da casa ${house.id}`)
  } catch (err) {
    console.error('[PUSH] Falha ao disparar push no cancelamento de resgate:', err)
  }

  revalidatePath('/dashboard/dependent')
  return { ok: true, message: 'Resgate cancelado.' }
}

/** ADMIN edita uma recompensa da casa ativa (sem excluir). */
export async function updateReward(
  rewardId: string,
  patch: RewardPatch
): Promise<ActionResult> {
  const activeHouse = await getActiveAdminHouse()
  if (!activeHouse) return { ok: false, error: 'Selecione uma casa primeiro.' }

  const admin = createAdminClient()
  const auth = await assertAdminCanManage(admin, activeHouse.id)
  if (!auth.ok) return auth

  const { data: reward } = await admin
    .from('rewards')
    .select('house_id, type, loan_amount, loan_installment, loan_interest, points_cost')
    .eq('id', rewardId)
    .maybeSingle()

  if (!reward || reward.house_id !== activeHouse.id) {
    return { ok: false, error: 'Recompensa não encontrada nesta casa.' }
  }

  const nextType = ('type' in patch ? patch.type : reward.type) ?? null
  const isLoan = isLoanRewardType(nextType)
  const typeChanging = 'type' in patch && (patch.type ?? null) !== (reward.type ?? null)
  if (isLoan) {
    const blocked = await hasHouseLoanBlockedDependent(admin, activeHouse.id)
    if (blocked) return { ok: false, error: blocked }
  }
  if (typeChanging) {
    // Um resgate pendente foi criado sob as regras do tipo antigo (ex.: loan com
    // points_cost 0). Trocar o tipo agora aprovaria o pedido com as regras
    // erradas (recompensa grátis), então bloqueia até resolver o resgate.
    const { data: pendingRedemption } = await admin
      .from('reward_redemptions')
      .select('id')
      .eq('reward_id', rewardId)
      .eq('status', 'PENDING')
      .limit(1)
      .maybeSingle()
    if (pendingRedemption) {
      return {
        ok: false,
        error: 'Não é possível alterar o tipo da recompensa enquanto houver resgates pendentes.',
      }
    }
  }

  const updates: RewardPatch = {}
  if ('title' in patch) {
    const title = patch.title?.trim()
    if (!title) return { ok: false, error: 'Informe o título da recompensa.' }
    updates.title = title
  }
  if ('description' in patch) {
    const limits = await getHouseTextLimitsSettings(activeHouse.id)
    const descriptionError = checkTextLimit(
      'da recompensa',
      patch.description,
      limits.rewardDescription
    )
    if (descriptionError) return { ok: false, error: descriptionError }
    updates.description = patch.description?.trim() || null
  }
  if ('points_cost' in patch || 'type' in patch) {
    const cost = isLoan ? 0 : Number(patch.points_cost ?? reward.points_cost)
    if (!isLoan && (!Number.isFinite(cost) || cost <= 0)) {
      return { ok: false, error: 'O custo deve ser maior que zero.' }
    }
    updates.points_cost = isLoan ? 0 : cost
  }
  if ('emoji' in patch) {
    updates.emoji = patch.emoji?.trim().slice(0, 8) || null
  }
  if ('image_url' in patch) {
    updates.image_url = patch.image_url?.trim() || null
  }
  if ('daily_limit' in patch) {
    const limit = Number(patch.daily_limit ?? 0)
    const limitError = validateRewardLimit(limit, 'diário')
    if (limitError) return { ok: false, error: limitError }
    updates.daily_limit = limit
  }
  if ('monthly_limit' in patch) {
    const limit = Number(patch.monthly_limit ?? 0)
    const limitError = validateRewardLimit(limit, 'mensal')
    if (limitError) return { ok: false, error: limitError }
    updates.monthly_limit = limit
  }
  if (
    'type' in patch ||
    'loan_amount' in patch ||
    'loan_installment' in patch ||
    'loan_interest' in patch
  ) {
    if (
      !isLoan &&
      ((patch.loan_amount ?? null) !== null ||
        (patch.loan_installment ?? null) !== null ||
        (patch.loan_interest ?? null) !== null)
    ) {
      return {
        ok: false,
        error: 'Uma recompensa comum não pode ter valor, parcela ou juros de empréstimo.',
      }
    }
    const loanAmount = isLoan ? Math.trunc(Number(patch.loan_amount ?? reward.loan_amount)) : null
    const loanInstallment = isLoan ? Math.trunc(Number(patch.loan_installment ?? reward.loan_installment)) : null
    const loanSettings = isLoan ? await getHouseRewardPricingSettings(activeHouse.id) : null
    if (isLoan && !loanSettings?.loanEnabled) {
      return { ok: false, error: 'Os empréstimos estão desativados nas configurações da casa.' }
    }
    const loanMinInterestRate = loanSettings?.loanMinInterestRate ?? 0
    // Juros mínimo configurado pela casa (piso 5%): elevado automaticamente.
    const loanInterest = isLoan
      ? normalizeLoanInterest(
          Number(loanAmount),
          patch.loan_interest ?? reward.loan_interest,
          loanMinInterestRate
        )
      : null
    if (isLoan) {
      const loanError = validateLoanRewardInput({
        type: 'loan',
        loanAmount,
        loanInstallment,
        loanInterest,
        interestPercent: loanMinInterestRate,
      })
      if (loanError) return { ok: false, error: loanError }
    }
    updates.type = isLoan ? 'loan' : null
    updates.loan_amount = isLoan ? loanAmount : null
    updates.loan_installment = isLoan ? loanInstallment : null
    updates.loan_interest = isLoan ? loanInterest : null
  }

  if (Object.keys(updates).length === 0) return { ok: true }

  const { error } = await admin
    .from('rewards')
    .update(updates)
    .eq('id', rewardId)
    .eq('house_id', activeHouse.id)

  if (error) return { ok: false, error: 'Falha ao atualizar a recompensa.' }

  return { ok: true, message: 'Recompensa atualizada.' }
}

/**
 * ADMIN desativa/reativa uma recompensa da casa ativa. A recompensa nunca é
 * excluída — apenas fica "indisponível" para os dependentes até ser reativada.
 */
export async function setRewardActive(
  rewardId: string,
  active: boolean
): Promise<ActionResult> {
  const activeHouse = await getActiveAdminHouse()
  if (!activeHouse) return { ok: false, error: 'Selecione uma casa primeiro.' }

  const admin = createAdminClient()
  const auth = await assertAdminCanManage(admin, activeHouse.id)
  if (!auth.ok) return auth

  const { data: reward } = await admin
    .from('rewards')
    .select('id, house_id, title, type')
    .eq('id', rewardId)
    .maybeSingle()

  if (!reward || reward.house_id !== activeHouse.id) {
    return { ok: false, error: 'Recompensa não encontrada nesta casa.' }
  }

  if (active && isLoanRewardType(reward.type)) {
    const { loanEnabled } = await getHouseRewardPricingSettings(activeHouse.id)
    if (!loanEnabled) {
      return { ok: false, error: 'Os empréstimos estão desativados nas configurações da casa.' }
    }
    const blocked = await hasHouseLoanBlockedDependent(admin, activeHouse.id)
    if (blocked) return { ok: false, error: blocked }
  }

  const { error } = await admin
    .from('rewards')
    .update({ active })
    .eq('id', rewardId)
    .eq('house_id', activeHouse.id)

  if (error) return { ok: false, error: 'Falha ao atualizar a recompensa.' }

  return {
    ok: true,
    message: active
      ? `Recompensa "${reward.title}" reativada.`
      : `Recompensa "${reward.title}" desativada.`,
  }
}

type CreateSuggestionInput = {
  title: string
  description: string | null
  pointsCost: number | null
  imageUrl: string | null
}

/** DEPENDENTE sugere uma recompensa — o ADMIN aprova/cria ou rejeita. */
export async function createRewardSuggestion(
  input: CreateSuggestionInput
): Promise<ActionResult> {
  const { user, profile } = await getSessionProfile()
  if (!user || profile?.user_role !== 'DEPENDENT') {
    return { ok: false, error: 'Apenas dependentes podem sugerir recompensas.' }
  }

  const house = await getDependentHouse(user.id)
  if (!house) return { ok: false, error: 'Você ainda não está vinculado a uma casa.' }

  const title = input.title.trim()
  if (!title) return { ok: false, error: 'Informe o nome da recompensa.' }
  if (input.pointsCost !== null && input.pointsCost <= 0) {
    return { ok: false, error: 'O custo deve ser maior que zero.' }
  }

  // A sugestão vira recompensa na aprovação (`description` é copiado), então o
  // mesmo limite vale aqui — e o campo do DEPENDENTE precisa mostrar o contador
  // junto, senão o recado chega só como erro do servidor.
  const limits = await getHouseTextLimitsSettings(house.id)
  const descriptionError = checkTextLimit(
    'da recompensa',
    input.description,
    limits.rewardDescription
  )
  if (descriptionError) return { ok: false, error: descriptionError }

  const admin = createAdminClient()
  const { error } = await admin.from('reward_suggestions').insert({
    house_id: house.id,
    profile_id: user.id,
    title,
    description: input.description?.trim() ? input.description.trim() : null,
    points_cost: input.pointsCost,
    image_url: input.imageUrl?.trim() ? input.imageUrl.trim() : null,
    status: 'PENDING',
  })

  if (error) return { ok: false, error: 'Falha ao enviar a sugestão.' }

  await notifyHouse(admin, {
    houseId: house.id,
    actorId: user.id,
    side: 'ADMINS',
    excludeUserId: user.id,
    type: 'SUGGESTION_CREATED',
    title: 'Nova sugestão',
    body: `${profile?.full_name ?? 'O dependente'} sugeriu a recompensa "${title}".`,
    link: '/rewards',
  })

  return { ok: true, message: 'Sugestão enviada para aprovação.' }
}

/**
 * ADMIN aprova (cria a recompensa real e marca a sugestão como APPROVED) ou
 * rejeita. Escrita condicional `.eq('status','PENDING')` + rollback impedem
 * que uma sugestão vire duas recompensas em requisições concorrentes.
 */
export async function resolveRewardSuggestion(
  suggestionId: string,
  approve: boolean
): Promise<ActionResult> {
  const activeHouse = await getActiveAdminHouse()
  if (!activeHouse) return { ok: false, error: 'Selecione uma casa primeiro.' }

  const admin = createAdminClient()
  const auth = await assertAdminCanManage(admin, activeHouse.id)
  if (!auth.ok) return auth

  const { data: suggestion } = await admin
    .from('reward_suggestions')
    .select('id, house_id, profile_id, title, description, points_cost, image_url, status')
    .eq('id', suggestionId)
    .maybeSingle()

  if (!suggestion || suggestion.house_id !== activeHouse.id) {
    return { ok: false, error: 'Sugestão não encontrada nesta casa.' }
  }
  if (suggestion.status !== 'PENDING') {
    return { ok: false, error: 'Esta sugestão já foi resolvida.' }
  }

  const { data: resolved, error: statusError } = await admin
    .from('reward_suggestions')
    .update({ status: approve ? 'APPROVED' : 'REJECTED' })
    .eq('id', suggestionId)
    .eq('status', 'PENDING')
    .select('id')

  if (statusError || !resolved || resolved.length === 0) {
    return { ok: false, error: 'Sugestão já resolvida por outra solicitação.' }
  }

  if (approve) {
    const { error: rewardError } = await admin.from('rewards').insert({
      house_id: activeHouse.id,
      title: suggestion.title,
      description: suggestion.description,
      points_cost: suggestion.points_cost ?? 5,
      image_url: suggestion.image_url,
      created_by: auth.adminId,
    })

    if (rewardError) {
      await admin
        .from('reward_suggestions')
        .update({ status: 'PENDING' })
        .eq('id', suggestionId)
      return { ok: false, error: 'Falha ao criar a recompensa. Sugestão revertida.' }
    }
  }

  await notifyUser(admin, {
    houseId: activeHouse.id,
    recipientId: suggestion.profile_id,
    actorId: auth.adminId,
    type: approve ? 'SUGGESTION_APPROVED' : 'SUGGESTION_REJECTED',
    title: approve ? 'Sugestão aprovada' : 'Sugestão rejeitada',
    body: `Sua sugestão "${suggestion.title}" foi ${approve ? 'aprovada' : 'rejeitada'}.`,
    link: '/rewards',
  })

  // Conquistas: uma sugestão aprovada pelo ADMIN conta em
  // CUSTOM_REWARDS_APPROVED para o dependente autor (best-effort).
  if (approve) {
    await registerAchievementProgress(
      activeHouse.id,
      suggestion.profile_id,
      'CUSTOM_REWARDS_APPROVED',
      1,
      auth.adminId
    )
  }

  return { ok: true, message: approve ? 'Sugestão aprovada e recompensa criada.' : 'Sugestão rejeitada.' }
}

/**
 * ADMIN quita manualmente o empréstimo ativo de um dependente: desconta todo o
 * `remaining_amount` de uma vez (o saldo pode ficar negativo) e marca o
 * empréstimo como `paid`, liberando a gestão das recompensas de empréstimo.
 */
export async function quitDependentLoan(dependentId: string): Promise<ActionResult> {
  const activeHouse = await getActiveAdminHouse()
  if (!activeHouse) return { ok: false, error: 'Selecione uma casa primeiro.' }

  const admin = createAdminClient()
  const auth = await assertAdminCanManage(admin, activeHouse.id)
  if (!auth.ok) return auth

  // O dependente precisa pertencer à casa ativa.
  const { data: member } = await admin
    .from('house_members')
    .select('profile_id')
    .eq('house_id', activeHouse.id)
    .eq('profile_id', dependentId)
    .eq('role', 'DEPENDENT')
    .maybeSingle()
  if (!member) return { ok: false, error: 'Dependente não encontrado nesta casa.' }

  const { data: loan } = await admin
    .from('dependent_loans')
    .select('id, remaining_amount, status')
    .eq('dependent_id', dependentId)
    .eq('status', 'active')
    .maybeSingle()
  if (!loan) return { ok: false, error: 'Este dependente não possui empréstimo ativo.' }

  const remaining = Math.max(0, Math.trunc(loan.remaining_amount ?? 0))

  if (remaining > 0) {
    const debited = await adjustPointsGuarded(admin, dependentId, -remaining)
    if (!debited) return { ok: false, error: 'Falha ao descontar o saldo para quitação.' }
  }

  const { data: settled, error } = await admin
    .from('dependent_loans')
    .update({ remaining_amount: 0, status: 'paid', updated_at: new Date().toISOString() })
    .eq('id', loan.id)
    .eq('status', 'active')
    .eq('remaining_amount', remaining)
    .select('id')

  if (error || !settled || settled.length === 0) {
    if (remaining > 0) {
      // Best-effort: devolve o débito se a quitação não gravou.
      await adjustPointsGuarded(admin, dependentId, remaining)
    }
    return { ok: false, error: 'O empréstimo mudou durante a quitação. Tente novamente.' }
  }

  const notifInput: NotifyInput & { recipientId: string } = {
    houseId: activeHouse.id,
    recipientId: dependentId,
    actorId: auth.adminId,
    type: 'REDEMPTION_APPROVED',
    title: 'Empréstimo quitado',
    body:
      remaining > 0
        ? `Seu empréstimo foi quitado pelo administrador. −${remaining} pts.`
        : 'Seu empréstimo foi quitado pelo administrador.',
    link: '/rewards',
  }
  await notifyUser(admin, notifInput, { dispatchPush: false })
  try {
    await sendPushToUser(dependentId, toPushPayload(notifInput))
  } catch (err) {
    console.error('[PUSH] Falha ao disparar push na quitação de empréstimo:', err)
  }

  revalidatePath('/dashboard/admin/houses')
  revalidatePath('/dashboard/dependent')
  return {
    ok: true,
    message: remaining > 0 ? `Empréstimo quitado. −${remaining} pts.` : 'Empréstimo quitado.',
  }
}
