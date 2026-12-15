'use server'

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/utils/supabase/admin'
import { getActiveAdminHouse, getSessionProfile } from '@/utils/house'
import {
  ATTACHMENT_SETTING_FIELDS,
  DEFAULT_ATTACHMENTS,
  DEFAULT_ATTACHMENT_BUDGET,
  DEFAULT_EXTENSION_RULES,
  DEFAULT_HOUSE_TIMEZONE_SETTINGS,
  DEFAULT_NOTIFICATION_MUTE,
  DEFAULT_NOTIFICATION_RETENTION,
  DEFAULT_QUICK_MESSAGE,
  DEFAULT_REWARD_PRICING,
  DEFAULT_TASK_DECAY,
  DEFAULT_TASK_RULES,
  DEFAULT_TASK_SLA,
  DEFAULT_TEXT_LIMITS,
  DEFAULT_COMUNICADO_CONFIRMATION,
  type AttachmentBudgetSettings,
  type ExtensionRulesSettings,
  type HouseSettingsKey,
  type HouseTimezoneSettings,
  type NotificationMuteSettings,
  type NotificationRetentionSettings,
  type QuickMessageSettings,
  type RewardPricingSettings,
  type TaskDecaySettings,
  type TaskRulesSettings,
  type TaskSlaSettings,
  type TextLimitsSettings,
  type AttachmentSettings,
  type ComunicadoConfirmationSettings,
} from '@/utils/settings'
import {
  ATTACHMENT_BUDGET_MAX_MB,
  ATTACHMENT_BUDGET_MIN_MB,
} from '@/utils/attachment-budget'
import { TEXT_LIMIT_MAX, TEXT_LIMIT_MIN } from '@/utils/text-limits'
import { LOAN_MIN_INTEREST_PERCENT } from '@/utils/loan'
import { getHouseRewardPricingSettings } from '@/utils/house-settings'
import { notifyUser } from '@/utils/notifications'
import { isValidTimeZone } from '@/utils/timezone'
import { MUTEABLE_CATEGORIES } from '@/types/notifications'
import { POINTS_MAX } from './types'
import type { ActionResult } from './types'
import type { Json } from '@/types/database'

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

type AdminHouse = { ok: true; houseId: string; userId: string } | { ok: false; error: string }

/**
 * ADMIN da **casa ativa** — o mesmo guard que `updateHouseSettings` já fazia,
 * extraído para que as duas actions de configuração não tenham duas cópias
 * (cópia que diverge em silêncio: a uma acaba conferindo `role`, a outra não).
 *
 * A casa vem de `getActiveAdminHouse` (cookie da casa ativa) e o alvo do
 * usuário vem da sessão — nada disso entra por parâmetro do cliente.
 */
async function assertActiveHouseAdmin(): Promise<AdminHouse> {
  const activeHouse = await getActiveAdminHouse()
  if (!activeHouse) return { ok: false, error: 'Selecione uma casa primeiro.' }

  const { user, profile } = await getSessionProfile()
  if (!user || profile?.user_role !== 'ADMIN') {
    return { ok: false, error: 'Apenas administradores podem configurar a casa.' }
  }

  const admin = createAdminClient()
  const { data: membership } = await admin
    .from('house_members')
    .select('id')
    .eq('house_id', activeHouse.id)
    .eq('profile_id', user.id)
    .eq('role', 'ADMIN')
    .maybeSingle()

  if (!membership) {
    return { ok: false, error: 'Casa não encontrada ou sem permissão.' }
  }

  return { ok: true, houseId: activeHouse.id, userId: user.id }
}

/** Upsert `(house_id, key)` do jsonb de configuração da casa. */
async function writeHouseSetting(
  houseId: string,
  userId: string,
  key: HouseSettingsKey,
  value: Json
): Promise<ActionResult> {
  const admin = createAdminClient()
  const { error } = await admin.from('house_settings').upsert(
    {
      house_id: houseId,
      key,
      value,
      updated_by: userId,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'house_id,key' }
  )

  if (error) {
    console.error('[SETTINGS] Falha ao salvar configuração:', error)
    return { ok: false, error: 'Falha ao salvar as configurações.' }
  }

  return { ok: true }
}

/**
 * Existe empréstimo ativo ou pedido de empréstimo pendente na casa? Usado ao
 * religar o toggle: com dívida em aberto, as recompensas loan continuam
 * inativas (regra de bloqueio da gestão).
 */
async function hasOpenLoanOrPendingRequest(
  admin: ReturnType<typeof createAdminClient>,
  houseId: string
): Promise<boolean> {
  const { data: dependents } = await admin
    .from('house_members')
    .select('profile_id')
    .eq('house_id', houseId)
    .eq('role', 'DEPENDENT')
  const dependentIds = (dependents ?? []).map((member) => member.profile_id)

  if (dependentIds.length > 0) {
    const { data: activeLoan } = await admin
      .from('dependent_loans')
      .select('id')
      .in('dependent_id', dependentIds)
      .eq('status', 'active')
      .limit(1)
      .maybeSingle()
    if (activeLoan) return true
  }

  const { data: pendingRequest } = await admin
    .from('reward_redemptions')
    .select('id, rewards!inner(type)')
    .eq('house_id', houseId)
    .eq('status', 'PENDING')
    .eq('rewards.type', 'loan')
    .limit(1)
    .maybeSingle()
  return !!pendingRequest
}

/**
 * Liga/desliga o empréstimo de pontos da casa.
 *
 * - Desligar: inativa todas as recompensas `loan` e rejeita os pedidos
 *   pendentes desse tipo (o empréstimo já ATIVO segue amortizando até quitar).
 * - Religar: reativa as recompensas `loan` da casa, exceto se houver dívida
 *   ativa ou pedido pendente (regra de bloqueio).
 */
async function applyLoanEnabledChange(
  houseId: string,
  adminId: string,
  enabled: boolean
): Promise<void> {
  const admin = createAdminClient()

  if (enabled) {
    const open = await hasOpenLoanOrPendingRequest(admin, houseId)
    if (open) return
    const { error: reactivateError } = await admin
      .from('rewards')
      .update({ active: true })
      .eq('house_id', houseId)
      .eq('type', 'loan')
    if (reactivateError) {
      console.error('[SETTINGS] Falha ao reativar recompensas de empréstimo:', reactivateError)
    }
    return
  }

  const { error: toggleError } = await admin
    .from('rewards')
    .update({ active: false })
    .eq('house_id', houseId)
    .eq('type', 'loan')
  if (toggleError) {
    console.error('[SETTINGS] Falha ao desativar recompensas de empréstimo:', toggleError)
  }

  const { data: pending } = await admin
    .from('reward_redemptions')
    .select('id, profile_id, rewards!inner(title, type)')
    .eq('house_id', houseId)
    .eq('status', 'PENDING')
    .eq('rewards.type', 'loan')

  const ids = (pending ?? []).map((row) => row.id)
  if (ids.length === 0) return

  await admin
    .from('reward_redemptions')
    .update({
      status: 'REJECTED',
      approved_by: adminId,
      resolved_at: new Date().toISOString(),
    })
    .in('id', ids)
    .eq('status', 'PENDING')

  for (const row of pending ?? []) {
    const title = (row as { rewards?: { title?: string } }).rewards?.title
    await notifyUser(admin, {
      houseId,
      recipientId: row.profile_id,
      actorId: adminId,
      type: 'REDEMPTION_REJECTED',
      title: 'Pedido de empréstimo rejeitado',
      body: title
        ? `Os empréstimos foram desativados pela casa. Seu pedido de "${title}" foi cancelado.`
        : 'Os empréstimos foram desativados pela casa. Seu pedido foi cancelado.',
      link: '/rewards',
    })
  }
}

/**
 * ADMIN salva a configuração de uma chave da casa ativa. A autorização é
 * derivada da sessão + membresia ADMIN (nunca do cliente) — mesmo padrão de
 * `assertAdminCanManage`. A escrita é um upsert por `(house_id, key)` com
 * `value` jsonb.
 */
export async function updateHouseSettings(
  key: HouseSettingsKey,
  patch: Record<string, unknown>
): Promise<ActionResult> {
  const guard = await assertActiveHouseAdmin()
  if (!guard.ok) return guard

  // Lido ANTES da escrita: a transição do toggle de empréstimo dispara efeitos
  // colaterais (inativar recompensas, rejeitar pedidos pendentes).
  const previousLoanEnabled =
    key === 'reward_pricing'
      ? (await getHouseRewardPricingSettings(guard.houseId)).loanEnabled
      : null

  const value = validateSettings(key, patch)
  if (!value.ok) return value

  const written = await writeHouseSetting(guard.houseId, guard.userId, key, value.value)
  if (!written.ok) return written

  if (key === 'reward_pricing' && previousLoanEnabled !== null) {
    const nextLoanEnabled = (value.value as RewardPricingSettings).loanEnabled
    if (previousLoanEnabled !== nextLoanEnabled) {
      await applyLoanEnabledChange(guard.houseId, guard.userId, nextLoanEnabled)
    }
  }

  revalidatePath('/dashboard/admin/settings')
  // As rotas `/tasks`, `/rewards`, `/achievements` e `/chest` são shells
  // estáticos no cliente — o dado vive no query cache, então as settings
  // (que antes revalidavam essas rotas) não aparecem mais aqui.
  if (key === 'quick_message') {
    revalidatePath('/dashboard/dependent')
  }
  // `notification_mute` e `notification_retention` só afetam notificações
  // futuras, então não invalidam nenhuma tela.
  if (key === 'house_timezone') {
    // O fuso muda o que está "devido" no overlay de comunicados e o dia da
    // Streak, ambos calculados no render das telas do dependente.
    revalidatePath('/dashboard/dependent')
  }

  return { ok: true, message: 'Configurações salvas.' }
}

/**
 * Valida o jsonb da chave e devolve o valor já normalizado caindo no default
 * para campos ausentes. Não confia em campos desconhecidos (partida limpa a
 * partir dos defaults).
 */
function validateSettings(
  key: HouseSettingsKey,
  patch: Record<string, unknown>
): SettingsResult {
  // `attachments` é escrita SÓ por `updateAttachmentSettings`, que exige o PIN do
  // sistema (ADR-0026). Sem este refusal explícito a action genérica cairia no
  // `validateNotificationRetention` do fim — e gravaria a chave protegida sem PIN.
  if (key === 'attachments') {
    return { ok: false, error: 'Use o card de anexos (exige o PIN do sistema).' }
  }
  if (key === 'reward_pricing') return validateRewardPricing(patch)
  if (key === 'quick_message') return validateQuickMessage(patch)
  if (key === 'task_sla') return validateTaskSla(patch)
  if (key === 'extension_rules') return validateExtensionRules(patch)
  if (key === 'task_decay') return validateTaskDecay(patch)
  if (key === 'notification_mute') return validateNotificationMute(patch)
  if (key === 'task_rules') return validateTaskRules(patch)
  if (key === 'attachment_budget') return validateAttachmentBudget(patch)
  if (key === 'house_timezone') return validateHouseTimezone(patch)
  if (key === 'text_limits') return validateTextLimits(patch)
  if (key === 'comunicado_confirmation') return validateComunicadoConfirmation(patch)
  return validateNotificationRetention(patch)
}

type SettingsResult =
  | {
    ok: true
    value:
    | RewardPricingSettings
    | QuickMessageSettings
    | TaskSlaSettings
    | ExtensionRulesSettings
    | NotificationRetentionSettings
    | NotificationMuteSettings
    | TaskDecaySettings
    | TaskRulesSettings
    | AttachmentBudgetSettings
    | HouseTimezoneSettings
  | TextLimitsSettings
  | AttachmentSettings
  | ComunicadoConfirmationSettings
  }
  | { ok: false; error: string }

function validateRewardPricing(patch: Record<string, unknown>): SettingsResult {
  const base = { ...DEFAULT_REWARD_PRICING }

  const enabled = patch.enabled ?? base.enabled
  if (typeof enabled !== 'boolean') {
    return { ok: false, error: 'O toggle de aumento deve ser ligado ou desligado.' }
  }
  base.enabled = enabled

  const noIncreaseMax = patch.noIncreaseMax ?? base.noIncreaseMax
  if (!isFiniteNumber(noIncreaseMax) || !Number.isInteger(noIncreaseMax) || noIncreaseMax < 0) {
    return { ok: false, error: 'O limite de recompensas que não encarecem deve ser um inteiro >= 0.' }
  }

  const midMax = patch.midMax ?? base.midMax
  if (!isFiniteNumber(midMax) || !Number.isInteger(midMax) || midMax <= noIncreaseMax) {
    return { ok: false, error: 'O limite da faixa menor (<= 200) deve ser maior que o limite de não-aumento.' }
  }

  const midRate = patch.midRate ?? base.midRate
  if (!isFiniteNumber(midRate) || midRate <= 0 || midRate > 1) {
    return { ok: false, error: 'A taxa da faixa menor deve estar entre 0 e 1 (ex.: 0.03 = 3%).' }
  }

  const highRate = patch.highRate ?? base.highRate
  if (!isFiniteNumber(highRate) || highRate <= 0 || highRate > 1) {
    return { ok: false, error: 'A taxa da faixa maior deve estar entre 0 e 1 (ex.: 0.02 = 2%).' }
  }

  const minBump = patch.minBump ?? base.minBump
  if (!isFiniteNumber(minBump) || !Number.isInteger(minBump) || minBump < 1) {
    return { ok: false, error: 'O aumento mínimo deve ser um inteiro >= 1.' }
  }

  const loanMinInterestRate = patch.loanMinInterestRate ?? base.loanMinInterestRate
  if (
    !isFiniteNumber(loanMinInterestRate) ||
    !Number.isInteger(loanMinInterestRate) ||
    loanMinInterestRate < LOAN_MIN_INTEREST_PERCENT
  ) {
    return {
      ok: false,
      error: `Os juros do empréstimo devem ser um inteiro de no mínimo ${LOAN_MIN_INTEREST_PERCENT}%.`,
    }
  }

  const loanEnabled = patch.loanEnabled ?? base.loanEnabled
  if (typeof loanEnabled !== 'boolean') {
    return { ok: false, error: 'O toggle de empréstimo deve ser ligado ou desligado.' }
  }

  base.noIncreaseMax = noIncreaseMax
  base.midMax = midMax
  base.midRate = midRate
  base.highRate = highRate
  base.minBump = minBump
  base.loanMinInterestRate = loanMinInterestRate
  base.loanEnabled = loanEnabled

  return { ok: true, value: base }
}

function validateQuickMessage(patch: Record<string, unknown>): SettingsResult {
  const base = { ...DEFAULT_QUICK_MESSAGE }

  const maxChars = patch.maxChars ?? base.maxChars
  if (!isFiniteNumber(maxChars) || !Number.isInteger(maxChars) || maxChars < 1 || maxChars > 2000) {
    return { ok: false, error: 'O limite de caracteres deve estar entre 1 e 2000.' }
  }

  const maxImageMb = patch.maxImageMb ?? base.maxImageMb
  if (!isFiniteNumber(maxImageMb) || !Number.isInteger(maxImageMb) || maxImageMb < 1 || maxImageMb > 50) {
    return { ok: false, error: 'O limite de imagem deve estar entre 1 e 50 MB.' }
  }

  const capacity = patch.capacity ?? base.capacity
  if (!isFiniteNumber(capacity) || !Number.isInteger(capacity) || capacity < 1 || capacity > 50) {
    return { ok: false, error: 'A capacidade acumulada deve estar entre 1 e 50.' }
  }

  const readRetentionDays = patch.readRetentionDays ?? base.readRetentionDays
  if (!isFiniteNumber(readRetentionDays) || !Number.isInteger(readRetentionDays) || readRetentionDays < 1 || readRetentionDays > 365) {
    return { ok: false, error: 'A retenção (dias) deve ser um inteiro entre 1 e 365.' }
  }

  base.maxChars = maxChars
  base.maxImageMb = maxImageMb
  base.capacity = capacity
  base.readRetentionDays = readRetentionDays

  return { ok: true, value: base }
}

function validateTaskSla(patch: Record<string, unknown>): SettingsResult {
  const base = { ...DEFAULT_TASK_SLA }

  const defaultDueDays = patch.defaultDueDays ?? base.defaultDueDays
  if (!isFiniteNumber(defaultDueDays) || !Number.isInteger(defaultDueDays) || defaultDueDays < 0 || defaultDueDays > 365) {
    return { ok: false, error: 'O prazo padrão deve ser um inteiro entre 0 e 365 dias.' }
  }

  const dueSoonHours = patch.dueSoonHours ?? base.dueSoonHours
  if (!isFiniteNumber(dueSoonHours) || !Number.isInteger(dueSoonHours) || dueSoonHours < 0 || dueSoonHours > 8760) {
    return { ok: false, error: 'As horas do "Prazo próximo" devem ser um inteiro entre 0 e 8760 (0 = desliga o aviso).' }
  }

  base.defaultDueDays = defaultDueDays
  base.dueSoonHours = dueSoonHours

  return { ok: true, value: base }
}

function validateExtensionRules(patch: Record<string, unknown>): SettingsResult {
  const raw = patch.dayOptions ?? DEFAULT_EXTENSION_RULES.dayOptions

  if (
    !Array.isArray(raw) ||
    raw.length < 1 ||
    raw.length > 5 ||
    raw.some(
      (d) => !isFiniteNumber(d) || !Number.isInteger(d) || (d as number) < 1 || (d as number) > 90
    )
  ) {
    return { ok: false, error: 'Informe de 1 a 5 opções de dias (inteiros entre 1 e 90).' }
  }

  const dayOptions = [...new Set(raw as number[])].sort((a, b) => a - b)
  if (dayOptions.length !== (raw as number[]).length) {
    return { ok: false, error: 'As opções de dias devem ser todas diferentes entre si.' }
  }

  const maxExtensions =
    patch.maxExtensions ?? DEFAULT_EXTENSION_RULES.maxExtensions
  if (
    !isFiniteNumber(maxExtensions) ||
    !Number.isInteger(maxExtensions) ||
    maxExtensions < 0 ||
    maxExtensions > 99
  ) {
    return {
      ok: false,
      error: 'O máximo de adiamentos deve ser um inteiro de 0 (ilimitado) até 99.',
    }
  }

  return { ok: true, value: { dayOptions, maxExtensions } }
}

function validateNotificationRetention(patch: Record<string, unknown>): SettingsResult {
  const base = { ...DEFAULT_NOTIFICATION_RETENTION }

  const readRetentionDays = patch.readRetentionDays ?? base.readRetentionDays
  if (!isFiniteNumber(readRetentionDays) || !Number.isInteger(readRetentionDays) || readRetentionDays < 1 || readRetentionDays > 365) {
    return { ok: false, error: 'A retenção deve ser um inteiro entre 1 e 365 dias.' }
  }

  base.readRetentionDays = readRetentionDays

  return { ok: true, value: base }
}

function validateTaskDecay(patch: Record<string, unknown>): SettingsResult {
  const base = { ...DEFAULT_TASK_DECAY }

  const enabled = patch.enabled ?? base.enabled
  if (typeof enabled !== 'boolean') {
    return { ok: false, error: 'O toggle de decaimento deve ser ligado ou desligado.' }
  }
  base.enabled = enabled

  const periodHours = patch.periodHours ?? base.periodHours
  if (!isFiniteNumber(periodHours) || !Number.isInteger(periodHours) || periodHours < 1 || periodHours > 8760) {
    return { ok: false, error: 'O período deve ser um inteiro entre 1 e 8760 horas (1 ano).' }
  }

  const pointsPerPeriod = patch.pointsPerPeriod ?? base.pointsPerPeriod
  if (!isFiniteNumber(pointsPerPeriod) || !Number.isInteger(pointsPerPeriod) || pointsPerPeriod < 1 || pointsPerPeriod > 1000) {
    return { ok: false, error: 'Os pontos por período devem ser um inteiro entre 1 e 1000.' }
  }

  base.periodHours = periodHours
  base.pointsPerPeriod = pointsPerPeriod

  return { ok: true, value: base }
}

/**
 * Categorias silenciadas. Só as chaves de `MUTEABLE_CATEGORIES` são aceitas —
 * partir dos defaults garante que nenhum campo extra submittedo pelo cliente
 * entre no jsonb (`QUICK_MESSAGE`/`PENALTY` não têm toggle por decisão de produto).
 */
function validateNotificationMute(patch: Record<string, unknown>): SettingsResult {
  const base = { ...DEFAULT_NOTIFICATION_MUTE }

  for (const category of MUTEABLE_CATEGORIES) {
    const value = patch[category] ?? base[category]
    if (typeof value !== 'boolean') {
      return { ok: false, error: `A opção de silenciar "${category}" deve ser ligada ou desligada.` }
    }
    base[category] = value
  }

  return { ok: true, value: base }
}

/** Teto de pontos por tarefa e limite de tarefas ativas (`0` = desligado). */
function validateTaskRules(patch: Record<string, unknown>): SettingsResult {
  const base = { ...DEFAULT_TASK_RULES }

  const maxPointsPerTask = patch.maxPointsPerTask ?? base.maxPointsPerTask
  if (
    !isFiniteNumber(maxPointsPerTask) ||
    !Number.isInteger(maxPointsPerTask) ||
    maxPointsPerTask < 0 ||
    maxPointsPerTask > POINTS_MAX
  ) {
    return { ok: false, error: 'O teto de pontos por tarefa deve ser um inteiro de 0 (sem teto) até 1.000.000.' }
  }

  const maxActiveTasks = patch.maxActiveTasks ?? base.maxActiveTasks
  if (
    !isFiniteNumber(maxActiveTasks) ||
    !Number.isInteger(maxActiveTasks) ||
    maxActiveTasks < 0 ||
    maxActiveTasks > 999
  ) {
    return { ok: false, error: 'O limite de tarefas ativas deve ser um inteiro de 0 (sem limite) até 999.' }
  }

  base.maxPointsPerTask = maxPointsPerTask
  base.maxActiveTasks = maxActiveTasks

  return { ok: true, value: base }
}

/**
 * Orçamento de anexos da casa, em **MB** (`0` = sem teto).
 *
 * Inteiro de 0 a {@link ATTACHMENT_BUDGET_MAX_MB} (1 GB = o bucket inteiro):
 * acima disso o número deixa de descrever o problema, e fracionário não faz
 * sentido para o que se está medindo — megabytes de arquivo, não precisão
 * científica. Campo a mais enviado pelo cliente não entra no jsonb (a base é o
 * default, como nas outras chaves).
 */
function validateAttachmentBudget(patch: Record<string, unknown>): SettingsResult {
  const base = { ...DEFAULT_ATTACHMENT_BUDGET }

  const maxMb = patch.maxMb ?? base.maxMb
  if (
    !isFiniteNumber(maxMb) ||
    !Number.isInteger(maxMb) ||
    maxMb < ATTACHMENT_BUDGET_MIN_MB ||
    maxMb > ATTACHMENT_BUDGET_MAX_MB
  ) {
    return {
      ok: false,
      error: `O limite de anexos deve ser um inteiro de ${ATTACHMENT_BUDGET_MIN_MB} (sem limite) até ${ATTACHMENT_BUDGET_MAX_MB} MB.`,
    }
  }

  base.maxMb = maxMb

  return { ok: true, value: base }
}

/**
 * Fuso horário da casa (nome IANA). O guard é o próprio `Intl`: um nome que o
 * runtime não reconhece lança no construtor, então valor inválido nunca entra no
 * banco. Não é uma lista fechada — a lista da UI é só conveniência.
 */
function validateHouseTimezone(patch: Record<string, unknown>): SettingsResult {
  const base = { ...DEFAULT_HOUSE_TIMEZONE_SETTINGS }

  const timezone = patch.timezone ?? base.timezone
  if (!isValidTimeZone(timezone)) {
    return { ok: false, error: 'Fuso horário inválido.' }
  }

  base.timezone = timezone

  return { ok: true, value: base }
}

/**
 * Limite de caracteres das descrições. Inteiro de `TEXT_LIMIT_MIN` (0 = sem
 * limite) a `TEXT_LIMIT_MAX`; os três campos saem do default quando omitidos, e
 * um campo a mais enviado pelo cliente **não entra** no jsonb (a base é o
 * default, como nas outras chaves).
 */
function validateTextLimits(patch: Record<string, unknown>): SettingsResult {
  const base = { ...DEFAULT_TEXT_LIMITS }

  const campos: Array<keyof TextLimitsSettings> = [
    'taskDescription',
    'rewardDescription',
    'achievementDescription',
  ]

  for (const campo of campos) {
    const value = patch[campo] ?? base[campo]
    if (
      !isFiniteNumber(value) ||
      !Number.isInteger(value) ||
      value < TEXT_LIMIT_MIN ||
      value > TEXT_LIMIT_MAX
    ) {
      return {
        ok: false,
        error: `Cada limite deve ser um inteiro de ${TEXT_LIMIT_MIN} (sem limite) até ${TEXT_LIMIT_MAX}.`,
      }
    }
    base[campo] = value
  }

  return { ok: true, value: base }
}

/**
 * Anexos da casa (ADR-0026). Só booleanos, e só os três campos da whitelist —
 * a base é o default, então campo extra enviado pelo cliente não entra no jsonb.
 *
 * Um valor fora de `boolean` é recusado com mensagem explícita (em vez de gravar e
 * mostrar erro depois) porque o efeito é de segurança: um jsonb com o shape
 * errado cairia no default **ligado** na leitura, ou seja, a casa acreditaria ter
 * desligado o anexo e o app continuaria liberando.
 */
function validateComunicadoConfirmation(patch: Record<string, unknown>): SettingsResult {
  const base = { ...DEFAULT_COMUNICADO_CONFIRMATION }
  const mode = patch.mode ?? base.mode
  if (mode !== 'none' && mode !== 'words' && mode !== 'answers') {
    return { ok: false, error: 'Modo de confirmação inválido.' }
  }
  base.mode = mode as ComunicadoConfirmationSettings['mode']
  return { ok: true, value: base }
}

function validateAttachments(patch: Record<string, unknown>): SettingsResult {
  const base = { ...DEFAULT_ATTACHMENTS }

  for (const campo of ATTACHMENT_SETTING_FIELDS) {
    const value = patch[campo] ?? base[campo]
    if (typeof value !== 'boolean') {
      return { ok: false, error: `A opção "${campo}" deve ser ligada ou desligada.` }
    }
    base[campo] = value
  }

  return { ok: true, value: base }
}

/**
 * ADMIN salva as opções de anexo da casa ativa — **exige o PIN do sistema**
 * (`MASTER_PIN`), o mesmo que valida o cadastro de ADMIN.
 *
 * Por que uma action separada em vez de só mais uma chave no
 * `updateHouseSettings`: `attachments` liga/desliga material e a tela de aviso,
 * então é configuração de segurança — não deve dividir caminho com "aumento de
 * preço da recompensa" ou "prazo padrão". Juntas, o PIN do sistema viraria um
 * argumento de uma action que muda 11 outras configurações, e bastaria um `if` novo
 * que não conferisse o PIN para abrir a porta. Aqui o **único** caminho de escrita
 * da chave já é a barreira (`updateHouseSettings` recusa a chave explicitamente).
 *
 * `MASTER_PIN` é comparado de forma **exata** (como em `registerAdmin`) e falha
 * fechada quando a env não está configurada — nunca "sem PIN, segue o save". O
 * PIN nunca vai ao estado React (ADR-0003): entra por `FormData` no submit e é
 * descartado. A action não deixa exceção vazar (o Next sobreporia o overlay de dev
 * com os argumentos da requisição).
 */
export async function updateAttachmentSettings(
  patch: Record<string, unknown>,
  masterPin: string
): Promise<ActionResult> {
  try {
    if (!process.env.MASTER_PIN) {
      console.error('[SETTINGS] MASTER_PIN não configurado — anexos não podem ser alterados.')
      return { ok: false, error: 'Configuração do servidor indisponível.' }
    }

    const guard = await assertActiveHouseAdmin()
    if (!guard.ok) return guard

    if (masterPin !== process.env.MASTER_PIN) {
      // Log sem o PIN: tentativa com credencial errada é o sinal que o dono do
      // app quer ver no log da Vercel.
      console.warn(
        `[SETTINGS] PIN do sistema inválido ao tentar alterar os anexos da casa ${guard.houseId} (usuário ${guard.userId}).`
      )
      return { ok: false, error: 'PIN do sistema inválido.' }
    }

    const value = validateAttachments(patch)
    if (!value.ok) return value

    const written = await writeHouseSetting(
      guard.houseId,
      guard.userId,
      'attachments',
      value.value
    )
    if (!written.ok) return written

    revalidatePath('/dashboard/admin/settings')
    // O aviso vive em `/open-attachment` e o bloqueio de leitura nas rotas `/api/...`
    // do anexo. A tela é lida no request, mas invalidar mantém o mesmo
    // comportamento das demais configurações da casa.
    revalidatePath('/open-attachment')
    revalidatePath('/dashboard/dependent')

    return { ok: true, message: 'Configurações de anexos salvas.' }
  } catch (err) {
    // Action de credencial: nunca deixa a exceção vazar (ADR-0003).
    console.error('[SETTINGS] Erro ao salvar configuração de anexos:', err)
    return { ok: false, error: 'Falha ao salvar as configurações de anexos.' }
  }
}