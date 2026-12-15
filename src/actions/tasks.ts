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
import { sendPushToHouseAdmins, sendPushToUser } from './push'
import {
  registerAchievementProgress,
} from './achievements'
import { normalizeTaskTitle } from '@/utils/task-normalize'
import { checkTextLimit } from '@/utils/text-limits'
import {
  getHouseExtensionRulesSettings,
  getHouseTaskDecaySettings,
  getHouseTaskRulesSettings,
  getHouseTaskSlaSettings,
  getHouseAttachmentBudgetSettings,
  getHouseAttachmentSettings,
  getHouseTextLimitsSettings,
} from '@/utils/house-settings'
import { getTaskCurrentPoints, getTaskDecayStart } from '@/utils/task-decay'
import { getReactivationDueDate } from '@/utils/task-sla'
import { computeLoanDeduction } from '@/utils/loan'
import {
  attachmentTypeFromName,
  validateTaskAttachment,
} from '@/utils/task-attachment'
import {
  checkAttachmentBudget,
  checkAttachmentFile,
  storageObjectBytes,
} from '@/utils/attachment-usage'
import { removeStorageFile } from '@/utils/storage'
import type { ActionResult } from './types'
import type { Tables } from '@/types/database'

type Task = Tables<'tasks'>

type TaskPatch = {
  title?: string
  description?: string | null
  due_date?: string | null
  points?: number
  assigned_to?: string | null
  image_url?: string | null
  /**
   * Anexo (arquivo único). Vai junto com `image_url` — a URL do anexo é gravada
   * em `image_url`, e estas duas carregam o nome original e o MIME. Passar
   * `image_url: null` limpa os três de uma vez.
   */
  attachment_name?: string | null
  attachment_type?: string | null
  attachment_chest_item_id?: string | null
}

type CreateTaskInput = {
  title: string
  description: string | null
  dueDate: string | null
  points: number
  assignedTo: string
  imageUrl: string | null
  attachmentName?: string | null
  attachmentType?: string | null
  attachmentChestItemId?: string | null
}

/**
 * Status que contam como tarefa ATIVA para o dependente (mesmo conjunto do soft
 * block de duplicidade). `ON_HOLD` fica de fora de propósito: a tarefa em espera
 * é invisível para o dependente, então não lota a lista dele.
 */
const ACTIVE_TASK_STATUSES = ['PENDING', 'IN_PROGRESS', 'NOT_DELIVERED'] as const

/**
 * Teto de pontos por tarefa (chave `task_rules`), ou `null` quando cabe.
 * Rede de segurança contra erro de digitação: `0` = sem teto.
 */
function checkPointsCap(points: number, maxPointsPerTask: number): string | null {
  if (maxPointsPerTask <= 0) return null
  if (points > maxPointsPerTask) {
    return `Esta tarefa vale ${points} pontos, acima do teto de ${maxPointsPerTask} pontos da casa.`
  }
  return null
}

/**
 * Limite de tarefas ativas por dependente (chave `task_rules`), ou `null` quando
 * cabe. `maxActiveTasks = 0` = ilimitado (default) e não gera consulta.
 *
 * Conta `PENDING/IN_PROGRESS/NOT_DELIVERED` — o dependente não vê tarefa em
 * espera (`ON_HOLD`), então ela não lota a lista dele. Best-effort: erro de
 * leitura libera (não bloqueia trabalho legítimo por uma falha transitória).
 *
 * `excludeTaskId` ignora a própria tarefa: usado na edição, em que o alvo já
 * conta entre as ativas e não pode contar duas vezes.
 */
async function checkActiveTaskLimit(
  admin: ReturnType<typeof createAdminClient>,
  houseId: string,
  profileId: string,
  maxActiveTasks: number,
  excludeTaskId?: string
): Promise<string | null> {
  if (maxActiveTasks <= 0) return null

  let query = admin
    .from('tasks')
    .select('id', { count: 'exact', head: true })
    .eq('house_id', houseId)
    .eq('assigned_to', profileId)
    .in('status', [...ACTIVE_TASK_STATUSES])

  if (excludeTaskId) query = query.neq('id', excludeTaskId)

  const { count, error } = await query
  if (error) {
    console.error('[tasks] Falha ao contar tarefas ativas:', error)
    return null
  }

  const active = count ?? 0
  if (active >= maxActiveTasks) {
    return `Este dependente já tem ${active} tarefas ativas — o limite da casa é ${maxActiveTasks}. Conclua ou aprove uma tarefa, ou aumente o limite em Configurações.`
  }
  return null
}

/**
 * Verifica (via RLS) que o ADMIN é dono da casa ativa e que `assignee`
 * é dependente dessa mesma casa. A autorização sempre vem da sessão;
 * a escrita de fato acontece com o cliente service-role.
 */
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

/**
 * Resultado de um crédito/débito em `profiles.points`. `'not_found'` é separado
 * de `'failed'` porque as duas falhas viram mensagens diferentes na UI.
 */
type PointsAdjustResult = 'credited' | 'not_found' | 'failed'

/**
 * Ajusta o saldo do dependente somando `delta` (pode ser negativo — o saldo
 * pode ficar negativo por penalidade de "não entregue").
 *
 * **Update guardado** (`.eq('points', valor lido)`) + 1 retry relendo: sem o
 * guard, o read-modify-write perde um crédito quando duas ações mexem no mesmo
 * saldo ao mesmo tempo (apostar duas aprovações, ou aprovar tarefa e resgatar
 * recompensa). Mesmo padrão de `incrementDependentStat` em `actions/stats.ts` —
 * se o guard falha, o valor foi mudado por outra requisição entre a leitura e a
 * escrita e a tentativa é refeita sobre o valor novo.
 */
async function adjustPoints(
  admin: ReturnType<typeof createAdminClient>,
  profileId: string,
  delta: number
): Promise<PointsAdjustResult> {
  let current: number | null = null

  for (let attempt = 0; attempt < 2; attempt++) {
    if (current === null) {
      const { data: profile, error } = await admin
        .from('profiles')
        .select('points')
        .eq('id', profileId)
        .maybeSingle()

      if (error) {
        console.error('[TASKS] Falha ao ler o saldo do dependente:', error)
        return 'failed'
      }
      if (!profile) return 'not_found'
      // `points` é `int not null` (default 0); o `?? 0` é só uma rede de
      // segurança para um dado legado/null — sem ele, `null + delta` seria NaN e
      // o guard `.eq('points', …)` compararia contra NaN, nunca casando.
      current = profile.points ?? 0
    }

    const { data: updated, error } = await admin
      .from('profiles')
      .update({ points: current + delta })
      .eq('id', profileId)
      .eq('points', current) // guard: não sobrescreve um saldo mudado na hora
      .select('id')

    if (error) {
      console.error('[TASKS] Falha ao ajustar o saldo do dependente:', error)
      return 'failed'
    }
    if (updated && updated.length > 0) return 'credited'

    // Guard falhou: outra requisição mexeu no saldo. Relê e tenta de novo.
    current = null
  }

  // Contenção extrema (2 colisões seguidas): a tarefa volta ao estado
  // anterior pelo rollback do chamador — nunca fica aprovada sem crédito.
  return 'failed'
}

/**
 * Amortização do empréstimo ativo do dependente ao aprovar uma tarefa:
 * desconta `min(installment_amount, remaining_amount)` do saldo (que pode
 * ficar negativo), reduz o restante e marca `paid` ao zerar.
 */
async function amortizeActiveLoan(
  admin: ReturnType<typeof createAdminClient>,
  dependentId: string
): Promise<{ deducted: number; remaining: number; paid: boolean } | { error: string }> {
  const { data: loan } = await admin
    .from('dependent_loans')
    .select('id, remaining_amount, installment_amount')
    .eq('dependent_id', dependentId)
    .eq('status', 'active')
    .maybeSingle()
  if (!loan) return { deducted: 0, remaining: 0, paid: false }

  const remaining = Math.max(0, Math.trunc(loan.remaining_amount ?? 0))
  const installment = Math.max(1, Math.trunc(loan.installment_amount ?? 1))
  const deduction = computeLoanDeduction(remaining, installment)
  if (deduction <= 0) return { deducted: 0, remaining, paid: remaining === 0 }

  const debit = await adjustPoints(admin, dependentId, -deduction)
  if (debit !== 'credited') return { error: 'Falha ao amortizar empréstimo.' }

  const newRemaining = Math.max(0, remaining - deduction)
  // Guard de `remaining_amount`: duas aprovações simultâneas leem o mesmo
  // restante; sem o guard, as duas debitariam a parcela mas só uma reduziria o
  // restante. Também detecta quitação concorrente (linha some do filtro).
  const { data: updated, error } = await admin
    .from('dependent_loans')
    .update({
      remaining_amount: newRemaining,
      status: newRemaining === 0 ? 'paid' : 'active',
      updated_at: new Date().toISOString(),
    })
    .eq('id', loan.id)
    .eq('status', 'active')
    .eq('remaining_amount', remaining)
    .select('id')

  if (error || !updated || updated.length === 0) {
    // Best-effort: devolve o débito se o restante não gravou.
    await adjustPoints(admin, dependentId, deduction)
    return { error: 'O empréstimo mudou durante a amortização.' }
  }
  return { deducted: deduction, remaining: newRemaining, paid: newRemaining === 0 }
}

/** Detecta fuso embutido no fim da string (Z ou ±HH:MM). */
const HAS_ZONE_DESIGNATOR = /(?:[zZ]|[+-]\d{2}:?\d{2})$/

/**
 * Guarda de integridade do prazo: `tasks.due_date` é `timestamptz` e uma string
 * naive de `datetime-local` (sem fuso) seria interpretada como UTC pela sessão
 * do Postgres, deslocando o prazo em ~3h para quem está em America/Recife. O
 * cliente converte para o instante UTC antes de enviar (`datetimeLocalToIso` em
 * `src/utils/datetime-local.ts`); aqui o servidor só aceita strings COM fuso —
 * uma naive que chegar é rejeitada em vez de corromper a data silenciosamente.
 */
function normalizeDueDate(
  value: string | null
): { ok: true; dueDate: string | null } | { ok: false; error: string } {
  if (!value) return { ok: true, dueDate: null }
  const hasZone = HAS_ZONE_DESIGNATOR.test(value.trim())
  const ms = new Date(value).getTime()
  if (hasZone && !Number.isNaN(ms)) {
    return { ok: true, dueDate: new Date(ms).toISOString() }
  }
  return {
    ok: false,
    error: 'Prazo inválido: envie a data/hora com o fuso do cliente.',
  }
}

export async function createTask(
  input: CreateTaskInput,
  options?: { force?: boolean }
): Promise<ActionResult<{ task: Task }>> {
  const activeHouse = await getActiveAdminHouse()
  if (!activeHouse) {
    return { ok: false, error: 'Crie ou selecione uma casa primeiro.' }
  }

  const admin = createAdminClient()
  const auth = await assertAdminCanManage(admin, activeHouse.id)
  if (!auth.ok) return auth

  const title = input.title.trim()
  if (!title) return { ok: false, error: 'Informe o título da tarefa.' }
  if (input.points < 0) return { ok: false, error: 'Pontos não podem ser negativos.' }

  // Limites da casa (chave `task_rules`): teto de pontos e de tarefas ativas.
  // `0` em qualquer um dos dois = desligado.
  const rules = await getHouseTaskRulesSettings(activeHouse.id)
  const pointsCapError = checkPointsCap(input.points, rules.maxPointsPerTask)
  if (pointsCapError) return { ok: false, error: pointsCapError }

  // Limite de caracteres da descrição (chave `text_limits`, 0 = sem limite).
  // Custo zero de round-trip: o getter entra no mesmo `getHouseSettingsMap` que o
  // `task_rules` acima já leu — `React.cache` memoiza por casa no mesmo request.
  const limits = await getHouseTextLimitsSettings(activeHouse.id)
  const descriptionError = checkTextLimit(
    'da tarefa',
    input.description,
    limits.taskDescription
  )
  if (descriptionError) return { ok: false, error: descriptionError }

  // A casa desligou os anexos em tarefa? (chave `attachments`, ADR-0026). Custo
  // zero de round-trip: o getter entra no mesmo `getHouseSettingsMap` que os
  // getters acima já leram. Só barra **anexo novo/trocado** — remover o arquivo
  // continua permitido (é a limpeza justamente depois de a casa desligar).
  if (input.attachmentChestItemId?.trim()) {
    const attachments = await getHouseAttachmentSettings(activeHouse.id)
    if (!attachments.tasksAllowed || !attachments.chestAllowed) {
      return {
        ok: false,
        error: 'A casa desativou os anexos em tarefas ou no baú. Ligue as opções em Configurações para usar um item do baú.',
      }
    }

    const { data: chestItem } = await admin
      .from('chest_items')
      .select('id')
      .eq('id', input.attachmentChestItemId)
      .eq('house_id', activeHouse.id)
      .maybeSingle()

    if (!chestItem) {
      return { ok: false, error: 'Item do baú não encontrado nesta casa.' }
    }
  } else if (input.imageUrl?.trim()) {
    const attachments = await getHouseAttachmentSettings(activeHouse.id)
    if (!attachments.tasksAllowed) {
      return {
        ok: false,
        error: 'A casa desativou os anexos em tarefas. Ligue a opção em Configurações para anexar material.',
      }
    }
  }

  // Anexo (opcional): a URL precisa ser do bucket da casa, na pasta `tasks/`, e
  // o tipo precisa estar na lista fechada — validação fail-closed, porque a URL
  // e o MIME chegam do cliente.
  const attachment =
    !input.attachmentChestItemId && input.imageUrl
      ? validateTaskAttachment(
          input.imageUrl,
          input.attachmentName,
          input.attachmentType
        )
      : null
  if (attachment) return { ok: false, error: attachment }

  if (!input.attachmentChestItemId && input.imageUrl) {
    // Teto de 5 MB por anexo + "o objeto existe no storage?" — **fail closed**
    // (ADR-0027). O `accept` e o `file.size` do browser são conveniência; quem
    // barra a gravação é a leitura do objeto, porque a URL chega do cliente.
    const sizeError = await checkAttachmentFile(
      admin,
      input.imageUrl,
      input.attachmentType
    )
    if (sizeError) return { ok: false, error: sizeError }

    // Peso da casa (`attachment_budget`): o arquivo já foi enviado pelo browser
    // (upload client-side), então **já está** na contagem — não há `pendingBytes`
    // aqui, e a troca que libera bytes é tratada no `updateTask`.
    const { maxMb } = await getHouseAttachmentBudgetSettings(activeHouse.id)
    const budgetError = await checkAttachmentBudget(admin, activeHouse.id, maxMb)
    if (budgetError) return { ok: false, error: budgetError }
  }

  const { data: assignee } = await admin
    .from('house_members')
    .select('id')
    .eq('house_id', activeHouse.id)
    .eq('profile_id', input.assignedTo)
    .eq('role', 'DEPENDENT')
    .maybeSingle()

  if (!assignee) {
    return { ok: false, error: 'O dependente selecionado não pertence a esta casa.' }
  }

  const activeLimitError = await checkActiveTaskLimit(
    admin,
    activeHouse.id,
    input.assignedTo,
    rules.maxActiveTasks
  )
  if (activeLimitError) return { ok: false, error: activeLimitError }

  // Soft block server-side (rede de segurança): impede criar uma tarefa ativa
  // com o mesmo nome (normalizado) para o mesmo pupilo, a menos que o ADMIN
  // confirme explicitamente (`force: true`). A comparação ignora caixa, acentos
  // e espaços extras — alinhada ao autocomplete da UI.
  if (!options?.force) {
    const { data: activeTasks } = await admin
      .from('tasks')
      .select('id, title')
      .eq('house_id', activeHouse.id)
      .eq('assigned_to', input.assignedTo)
      .in('status', ['PENDING', 'IN_PROGRESS', 'NOT_DELIVERED'])

    const normalized = normalizeTaskTitle(title)
    const duplicate = activeTasks?.find(
      (task) => normalizeTaskTitle(task.title) === normalized
    )

    if (duplicate) {
      return {
        ok: false,
        code: 'DUPLICATE_TASK',
        taskId: duplicate.id,
        error: 'Já existe uma tarefa ativa com esse nome para este dependente.',
      }
    }
  }

  const due = normalizeDueDate(input.dueDate)
  if (!due.ok) return due

  const { data: taskRow, error } = await admin
    .from('tasks')
    .insert({
      house_id: activeHouse.id,
      title,
      description: input.description?.trim() ? input.description.trim() : null,
      due_date: due.dueDate,
      points: input.points,
      assigned_to: input.assignedTo,
      created_by: auth.adminId,
      status: 'PENDING',
      image_url: input.attachmentChestItemId ? null : input.imageUrl,
      attachment_name: input.attachmentChestItemId
        ? null
        : input.imageUrl
          ? (input.attachmentName ?? null)
          : null,
      attachment_type: input.attachmentChestItemId
        ? null
        : input.imageUrl
          ? (input.attachmentType ??
            attachmentTypeFromName(input.attachmentName ?? '')) || null
          : null,
      attachment_chest_item_id: input.attachmentChestItemId ?? null,
      decay_started_at: new Date().toISOString(),
    })
    .select('*')
    .single()

  if (error || !taskRow) return { ok: false, error: 'Falha ao criar a tarefa.' }

  const notifInput: NotifyInput & { recipientId: string } = {
    houseId: activeHouse.id,
    recipientId: input.assignedTo,
    actorId: auth.adminId,
    type: 'TASK_CREATED',
    title: 'Nova tarefa',
    // Com anexo, avisa: é o que faz o dependente abrir o app para ver o arquivo.
    body: `Você recebeu a tarefa "${title}" (${input.points} pts).${
       input.imageUrl || input.attachmentChestItemId ? ' Há um anexo para ver.' : ''
    }`,
    link: '/tasks',
  }

  await notifyUser(admin, notifInput, { dispatchPush: false })

  try {
    await sendPushToUser(input.assignedTo, toPushPayload(notifInput))
    console.log(`[PUSH] Tarefa criada → push disparado para o dependente ${input.assignedTo}`)
  } catch (err) {
    console.error('[PUSH] Falha ao disparar push na criação de tarefa:', err)
  }

  return {
    ok: true,
    data: { task: taskRow },
    message: `Tarefa "${title}" criada.`,
  }
}

/** Compara dois prazos (timestamptz do banco vs valor `datetime-local`). */
function dueDateChanged(prev: string | null, next: string | null): boolean {
  if (prev === next) return false
  const prevTime = prev ? new Date(prev).getTime() : null
  const nextTime = next ? new Date(next).getTime() : null
  if (prevTime === null || nextTime === null) return prevTime !== nextTime
  return prevTime !== nextTime
}

/**
 * Salvamento automático (debounce) de edição do ADMIN.
 * Aceita apenas campos da whitelist; valida novamente a propriedade da casa.
 */
export async function updateTask(
  taskId: string,
  patch: TaskPatch
): Promise<ActionResult> {
  const activeHouse = await getActiveAdminHouse()
  if (!activeHouse) return { ok: false, error: 'Selecione uma casa primeiro.' }

  const admin = createAdminClient()
  const auth = await assertAdminCanManage(admin, activeHouse.id)
  if (!auth.ok) return auth

  const { data: task } = await admin
    .from('tasks')
    .select(
      'house_id, status, due_date, extension_requested, extension_reason, points, assigned_to, created_at, decay_started_at, image_url'
    )
    .eq('id', taskId)
    .maybeSingle()

  if (!task || task.house_id !== activeHouse.id) {
    return { ok: false, error: 'Tarefa não encontrada nesta casa.' }
  }

  // Tarefas concluídas/aprovadas são imutáveis para o ADMIN editar. Das
  // abertas, TODAS podem ser editadas: PENDING/IN_PROGRESS e ON_HOLD
  // normalmente (pausar não congela a edição — só esconde a tarefa do
  // dependente); uma "não entregue" também, mas alterar o prazo equivale a
  // aprovar um adiamento (reabre a tarefa valendo 0 pontos; a penalidade é
  // definitiva). O status nunca muda numa edição de tarefa em espera — só
  // `setTaskOnHold(false)` reativa, e ele já recalcula prazo e decaimento.
  const isNotDelivered = task.status === 'NOT_DELIVERED'
  const isEditableStatus =
    task.status === 'PENDING' ||
    task.status === 'IN_PROGRESS' ||
    isNotDelivered ||
    task.status === 'ON_HOLD'

  if (!isEditableStatus) {
    return { ok: false, error: 'Tarefa já concluída ou aprovada.' }
  }

  const updates: TaskPatch & {
    extension_requested?: boolean
    extension_reason?: string | null
    status?: 'PENDING' | 'NOT_DELIVERED'
    decay_started_at?: string
  } = {}
  if ('title' in patch) {
    const title = patch.title?.trim()
    if (!title) return { ok: false, error: 'O título não pode ser vazio.' }
    updates.title = title
  }
  if ('description' in patch) {
    const desc = patch.description?.trim()
    const limits = await getHouseTextLimitsSettings(activeHouse.id)
    const descriptionError = checkTextLimit(
      'da tarefa',
      desc,
      limits.taskDescription
    )
    if (descriptionError) return { ok: false, error: descriptionError }
    updates.description = desc ? desc : null
  }
  if ('points' in patch) {
    if (isNotDelivered) {
      return {
        ok: false,
        error: 'Os pontos de uma tarefa não entregue só mudam via adiamento.',
      }
    }
    if (patch.points === undefined || patch.points < 0) {
      return { ok: false, error: 'Pontos inválidos.' }
    }
    // Teto de pontos da casa (chave `task_rules`, 0 = sem teto).
    const rules = await getHouseTaskRulesSettings(activeHouse.id)
    const pointsCapError = checkPointsCap(patch.points, rules.maxPointsPerTask)
    if (pointsCapError) return { ok: false, error: pointsCapError }
    updates.points = patch.points
  }
  if ('due_date' in patch) {
    const due = normalizeDueDate(patch.due_date ?? null)
    if (!due.ok) return due
    const nextDue = due.dueDate
    updates.due_date = nextDue

    // Pedido de adiamento pendente + prazo alterado para um valor diferente
    // do atual => o pedido é considerado aceito automaticamente com a nova data.
    if (dueDateChanged(task.due_date, nextDue)) {
      const accepted = Boolean(task.extension_requested)
      if (accepted) {
        updates.extension_requested = false
        updates.extension_reason = null
      }

      if (isNotDelivered) {
        // Tarefa não entregue: alterar o prazo tem o mesmo efeito de um adiamento
        // aprovado — reabre a tarefa, mas a PENALIDADE É DEFINITIVA: os pontos
        // debitados NÃO voltam e a tarefa passa a valer 0 (numa aprovação futura
        // não credita nada). O status passa a ser o equivalente ao novo prazo.
        updates.points = 0
        updates.status =
          nextDue && new Date(nextDue).getTime() < Date.now()
            ? 'NOT_DELIVERED'
            : 'PENDING'
      } else if (accepted && !('points' in patch)) {
        // Mesma regra do botão "Aprovar (+N dias)": o adiamento aceito abre um
        // NOVO CICLO a partir do valor CORRENTE, sem devolver os pontos
        // originais (10 que decaiu para 7 → a nova base é 7). Um patch de
        // `points` explícito do ADMIN tem precedência — é uma edição direta da
        // base, não uma consequência do adiamento.
        const decaySettings = await getHouseTaskDecaySettings(activeHouse.id)
        updates.points = getTaskCurrentPoints(
          task.points,
          getTaskDecayStart(task.created_at, task.decay_started_at),
          task.due_date,
          decaySettings
        )
      }
    }
  }
  if ('assigned_to' in patch) {
    // '' vindo do select "Sem atribuição" é normalizado para null — a coluna
    // é uuid e Postgres rejeitaria uma string vazia.
    const nextAssignee = patch.assigned_to ? patch.assigned_to : null

    if (nextAssignee) {
      const { data: assignee } = await admin
        .from('house_members')
        .select('id')
        .eq('house_id', activeHouse.id)
        .eq('profile_id', nextAssignee)
        .eq('role', 'DEPENDENT')
        .maybeSingle()

      if (!assignee) {
        return { ok: false, error: 'O dependente selecionado não pertence a esta casa.' }
      }

      // Reatribuir também respeita o limite de tarefas ativas do destino. A
      // própria tarefa é excluída da contagem (ela já está entre as ativas do
      // alvo quando o status permite editar).
      const rules = await getHouseTaskRulesSettings(activeHouse.id)
      const activeLimitError = await checkActiveTaskLimit(
        admin,
        activeHouse.id,
        nextAssignee,
        rules.maxActiveTasks,
        taskId
      )
      if (activeLimitError) return { ok: false, error: activeLimitError }
    }
    updates.assigned_to = nextAssignee
  }
  if ('attachment_chest_item_id' in patch) {
    const nextChest = patch.attachment_chest_item_id?.trim()
      ? patch.attachment_chest_item_id.trim()
      : null

    if (nextChest) {
      const attachments = await getHouseAttachmentSettings(activeHouse.id)
      if (!attachments.tasksAllowed || !attachments.chestAllowed) {
        return {
          ok: false,
          error: 'A casa desativou os anexos em tarefas ou no baú. Ligue as opções em Configurações para usar um item do baú.',
        }
      }

      const { data: chestItem } = await admin
        .from('chest_items')
        .select('id')
        .eq('id', nextChest)
        .eq('house_id', activeHouse.id)
        .maybeSingle()

      if (!chestItem) {
        return { ok: false, error: 'Item do baú não encontrado nesta casa.' }
      }
    }

    updates.attachment_chest_item_id = nextChest
    if (nextChest) {
      updates.image_url = null
      updates.attachment_name = null
      updates.attachment_type = null
      if (task.image_url) {
        await removeStorageFile(admin, task.image_url, 'tasks', 'TASKS')
      }
    }
  }
  if ('image_url' in patch) {
    const nextUrl = patch.image_url?.trim() ? patch.image_url.trim() : null
    updates.image_url = nextUrl
    // Um anexo de arquivo (ou limpar) nunca é espelhado, exceto quando o patch
    // também fixa o item do baú.
    if (!('attachment_chest_item_id' in patch) || !patch.attachment_chest_item_id) {
      updates.attachment_chest_item_id = null
    }

    if (nextUrl && !('attachment_chest_item_id' in patch && patch.attachment_chest_item_id)) {
      // A casa desligou os anexos? (ADR-0026) — mesmo getter, custo zero de
      // round-trip. Conferido antes da validação da URL para a mensagem dizer o
      // que aconteceu, e não "URL inválida" num anexo que nem podia ser anexado.
      const attachments = await getHouseAttachmentSettings(activeHouse.id)
      if (!attachments.tasksAllowed) {
        return {
          ok: false,
          error: 'A casa desativou os anexos em tarefas. Ligue a opção em Configurações para anexar material.',
        }
      }

      // Anexo novo/trocado: nome e tipo andam sempre juntos com a URL (fail
      // closed — URL e MIME chegam do cliente).
      const error = validateTaskAttachment(
        nextUrl,
        patch.attachment_name,
        patch.attachment_type
      )
      if (error) return { ok: false, error }
      updates.attachment_name = patch.attachment_name?.trim() || null
      updates.attachment_type =
        patch.attachment_type?.trim().toLowerCase() ||
        attachmentTypeFromName(patch.attachment_name ?? '') ||
        null

      // Teto de 5 MB por anexo + existência do objeto — fail closed (ADR-0027),
      // mesmo caminho do `createTask`.
      const sizeError = await checkAttachmentFile(
        admin,
        nextUrl,
        patch.attachment_type
      )
      if (sizeError) return { ok: false, error: sizeError }

      // Peso da casa (`attachment_budget`, ADR-0027): o arquivo novo **já** está
      // no storage (upload client-side) e entra sozinho na contagem; o que a troca
      // libera é o arquivo antigo, que some logo abaixo. Sem `freedBytes`, uma
      // casa no teto não conseguiria trocar um material grande por um menor — e
      // essa é justamente a operação que o tutor precisa fazer para destravar.
      const { maxMb } = await getHouseAttachmentBudgetSettings(activeHouse.id)
      const freedBytes =
        nextUrl !== task.image_url
          ? (await storageObjectBytes(admin, task.image_url)) ?? 0
          : 0
      const budgetError = await checkAttachmentBudget(admin, activeHouse.id, maxMb, {
        freedBytes,
      })
      if (budgetError) return { ok: false, error: budgetError }

      // Trocar o arquivo não pode deixar o antigo ocupando o bucket (1 GB no
      // plano Hobby) — só quando a URL realmente mudou.
      if (nextUrl !== task.image_url) {
        await removeStorageFile(admin, task.image_url, 'tasks', 'TASKS')
      }
    } else {
      // Remover o anexo limpa os três campos de uma vez (nada de arquivo sem
      // nome, nem nome sem arquivo).
      updates.attachment_name = null
      updates.attachment_type = null
      await removeStorageFile(admin, task.image_url, 'tasks', 'TASKS')
    }
  }

  // Decaimento: o relógio reinicia a cada EDIÇÃO (o momento da edição vira o
  // novo ponto de partida).
  //
  // Antes havia uma exceção para "adiamento" (o auto-aceite do pedido pendente e
  // a reabertura de uma "não entregue"), que existia porque o adiamento NÃO
  // mudava a base — reiniciar o relógio ali só faria a tarefa voltar a valer o
  // base intocado. Isso não vale mais: no aceite a base JÁ foi trocada pelo valor
  // corrente, e na reabertura de "não entregue" ela vale 0 (com base 0 o decaimento
  // nem roda — `getTaskCurrentPoints` devolve 0 na hora). Nos dois casos
  // reiniciar é o comportamento certo, então a exceção saiu: agora toda edição
  // reinicia, sem guarda.
  updates.decay_started_at = new Date().toISOString()

  if (Object.keys(updates).length === 0) return { ok: true }

  // Guarda de transição: `.in('status', …)` aceita só os 4 status editáveis (ver
  // `isEditableStatus`) e `.eq('extension_requested', …)` é a própria checagem de
  // "não há pedido pendente". Sem o guard, a validação acima (que é uma LEITURA
  // separada) fica racing com o write: o dependente concluindo a tarefa, ou o
  // ADMIN pausando/aprovando, no meio da edição faria o `update` gravar por
  // cima de uma tarefa já concluída/aprovada — que é o que a regra proíbe. Ele
  // também protege a reaberação de `NOT_DELIVERED` (`updates.status`) de cair
  // sobre um `APPROVED`.
  const { data: updated, error } = await admin
    .from('tasks')
    .update(updates)
    .eq('id', taskId)
    .in('status', ['PENDING', 'IN_PROGRESS', 'NOT_DELIVERED', 'ON_HOLD'])
    .select('id')

  if (error) return { ok: false, error: 'Falha ao salvar a tarefa.' }
  if (!updated || updated.length === 0) {
    return {
      ok: false,
      error:
        'A tarefa mudou de estado agora há pouco (o dependente pode tê-la concluído).',
    }
  }

  return { ok: true }
}

/**
 * Limite de tarefas ativas nas transições que **devolvem** a tarefa ao
 * dependente (`COMPLETED`/`APPROVED`/`ON_HOLD` → `PENDING`).
 *
 * Essas três também aumentam a contagem de ativas, então precisam da mesma
 * guarda do `createTask` — sem elas, restaurar uma tarefaApproved burla o limite
 * da casa. A tarefa em si não entra na contagem (esses três status estão fora de
 * `ACTIVE_TASK_STATUSES`), por isso não precisa de `excludeTaskId`.
 *
 * `null` quando a tarefa não tem dependente (sem atribuição não há lista para
 * lotar) ou quando o limite está desligado (`0`).
 */
async function checkReopenTaskLimit(
  admin: ReturnType<typeof createAdminClient>,
  houseId: string,
  assignedTo: string | null
): Promise<string | null> {
  if (!assignedTo) return null
  const rules = await getHouseTaskRulesSettings(houseId)
  return checkActiveTaskLimit(admin, houseId, assignedTo, rules.maxActiveTasks)
}

/**
 * DEPENDENTE marca a própria tarefa como concluída.
 * Guards: a tarefa deve estar PENDING/IN_PROGRESS e atribuída ao usuário.
 */
export async function completeTask(taskId: string): Promise<ActionResult> {
  const { user, profile } = await getSessionProfile()
  if (!user) return { ok: false, error: 'Autenticação necessária.' }

  const house = await getDependentHouse(user.id)
  if (!house) return { ok: false, error: 'Você ainda não está vinculado a uma casa.' }

  const admin = createAdminClient()

  const { data: task } = await admin
    .from('tasks')
    .select('house_id, assigned_to, status, title')
    .eq('id', taskId)
    .maybeSingle()

  if (!task || task.house_id !== house.id) {
    return { ok: false, error: 'Tarefa não encontrada na sua casa.' }
  }
  if (task.assigned_to !== user.id) {
    return { ok: false, error: 'Esta tarefa não está atribuída a você.' }
  }
  if (task.status === 'NOT_DELIVERED') {
    return {
      ok: false,
      error: 'Tarefa marcada como não entregue. Peça mais tempo ao administrador.',
    }
  }
  if (task.status !== 'PENDING' && task.status !== 'IN_PROGRESS') {
    return { ok: false, error: 'Tarefa já finalizada.' }
  }

  // Guarda de transição: `.in('status', ['PENDING','IN_PROGRESS'])`. Sem ela,
  // a checagem acima (que é uma LEITURA separada) fica racing com o write: se o
  // ADMIN aprovar entre as duas, esta chamada gravaria `COMPLETED` por cima do
  // `APPROVED` e a tarefa voltaria a "aguardando aprovação" depois de já ter
  // sido creditada. Com o guard, **o primeiro clique vence** e o segundo é
  // recusado — o mesmo padrão das demais transições (`approveTask`,
  // `rejectCompletedTask`, `markTaskNotDelivered`, `setTaskOnHold`,
  // `restoreTask`).
  const { data: completed, error } = await admin
    .from('tasks')
    .update({
      status: 'COMPLETED',
      completed_by: user.id,
      completed_at: new Date().toISOString(),
    })
    .eq('id', taskId)
    .in('status', ['PENDING', 'IN_PROGRESS'])
    .select('id')

  if (error) return { ok: false, error: 'Falha ao concluir a tarefa.' }
  if (!completed || completed.length === 0) {
    return {
      ok: false,
      error:
        'Esta tarefa mudou de estado agora há pouco (o administrador pode tê-la aprovado).',
    }
  }

  const notifInput: NotifyHouseInput = {
    houseId: house.id,
    actorId: user.id,
    side: 'ADMINS',
    excludeUserId: user.id,
    type: 'TASK_COMPLETED',
    title: 'Tarefa concluída',
    body: `${profile?.full_name ?? 'O dependente'} concluiu "${task.title}". Aguardando aprovação.`,
    link: '/tasks',
  }

  await notifyHouse(admin, notifInput, { dispatchPush: false })

  try {
    await sendPushToHouseAdmins(house.id, toPushPayload(notifInput), user.id)
    console.log(`[PUSH] Tarefa concluída → push disparado para os ADMINs da casa ${house.id}`)
  } catch (err) {
    console.error('[PUSH] Falha ao disparar push na conclusão de tarefa:', err)
  }

  return { ok: true }
}

/**
 * ADMIN aprova a tarefa concluída. Aqui acontece a creditação de pontos:
 * o valor da tarefa é somado a `profiles.points` do dependente.
 *
 * Ensino (teach): a transação é modelada como "guarded transitions":
 *   1. COMPLETED -> APPROVED só se o status atual ainda for COMPLETED
 *      (evita crédito duplicado em cliques concorrentes).
 *   2. A creditação é feita com o cliente service-role (não há policy RLS
 *      que permita ao ADMIN editar `profiles.points` de terceiros, e é isso
 *      que queremos: o balanço só muda por este caminho de negócio).
 *   3. Se a creditação falhar, revertemos a tarefa para COMPLETED.
 */
export async function approveTask(taskId: string): Promise<ActionResult> {
  const activeHouse = await getActiveAdminHouse()
  if (!activeHouse) return { ok: false, error: 'Selecione uma casa primeiro.' }

  const admin = createAdminClient()
  const auth = await assertAdminCanManage(admin, activeHouse.id)
  if (!auth.ok) return auth

  const { data: task } = await admin
    .from('tasks')
    .select('house_id, status, points, assigned_to, title, created_at, due_date, decay_started_at')
    .eq('id', taskId)
    .maybeSingle()

  if (!task || task.house_id !== activeHouse.id) {
    return { ok: false, error: 'Tarefa não encontrada nesta casa.' }
  }
  if (task.status !== 'COMPLETED') {
    return { ok: false, error: 'Somente tarefas concluídas podem ser aprovadas.' }
  }
  if (!task.assigned_to) {
    return { ok: false, error: 'Tarefa sem dependente atribuído.' }
  }

  // Decaimento: credita o VALOR CORRENTE da tarefa (base − perdas até agora,
  // janela capada no prazo), não o valor-base gravado em `tasks.points`.
  const decaySettings = await getHouseTaskDecaySettings(activeHouse.id)
  const currentPoints = getTaskCurrentPoints(
    task.points,
    getTaskDecayStart(task.created_at, task.decay_started_at),
    task.due_date,
    decaySettings
  )

  const { data: awarded, error: taskError } = await admin
    .from('tasks')
    .update({ status: 'APPROVED' })
    .eq('id', taskId)
    .eq('status', 'COMPLETED') // guard: impede crédito duplicado
    .select('id')

  if (taskError || !awarded || awarded.length === 0) {
    return { ok: false, error: 'A tarefa já foi aprovada por outra pessoa.' }
  }

  // Crédito com update guardado (`adjustPoints`) — o read-modify-write inline
  // perdia um crédito quando duas aprovações (ou uma aprovação e um resgate)
  // mexessem no mesmo saldo ao mesmo tempo.
  const credit = await adjustPoints(admin, task.assigned_to, currentPoints)
  if (credit !== 'credited') {
    // Rollback: devolve a tarefa ao estado anterior para não perder o histórico.
    // `.eq('status','APPROVED')` para o rollback não sobrescrever o que outro
    // ADMIN mexeu na janela entre a transição e esta tentativa de crédito (ex.:
    // um `restoreTask` paralelo já devolveu a tarefa para `PENDING`).
    await admin
      .from('tasks')
      .update({ status: 'COMPLETED' })
      .eq('id', taskId)
      .eq('status', 'APPROVED')
    return {
      ok: false,
      error:
        credit === 'not_found'
          ? 'Dependente não encontrado. Crédito revertido.'
          : 'Falha ao creditar pontos. Tarefa revertida.',
    }
  }

  const amort = await amortizeActiveLoan(admin, task.assigned_to)
  if ('error' in amort) {
    await adjustPoints(admin, task.assigned_to, -currentPoints)
    await admin
      .from('tasks')
      .update({ status: 'COMPLETED' })
      .eq('id', taskId)
      .eq('status', 'APPROVED')
    return { ok: false, error: `${amort.error} Tarefa revertida.` }
  }

  await notifyUser(admin, {
    houseId: activeHouse.id,
    recipientId: task.assigned_to,
    actorId: auth.adminId,
    type: 'TASK_APPROVED',
    title: 'Tarefa aprovada',
    body:
      amort.deducted > 0
        ? `"${task.title}" foi aprovada. +${currentPoints} pts (−${amort.deducted} pts amortização = +${currentPoints - amort.deducted} pts líquidos).`
        : `"${task.title}" foi aprovada. +${currentPoints} pts.`,
    link: '/tasks',
  })

  // Conquistas: a aprovação conta como 1 tarefa concluída e como N pontos
  // ganhos (best-effort — uma falha aqui não reverte a aprovação).
  await registerAchievementProgress(activeHouse.id, task.assigned_to, 'TASKS_APPROVED', 1, auth.adminId)
  await registerAchievementProgress(activeHouse.id, task.assigned_to, 'EARNED_POINTS', currentPoints, auth.adminId)

  revalidatePath('/dashboard/dependent')

  return {
    ok: true,
    message:
      amort.deducted > 0
        ? `Tarefa aprovada: +${currentPoints} pts (−${amort.deducted} pts amortização = +${currentPoints - amort.deducted} pts líquidos).`
        : `Tarefa aprovada: ${currentPoints} ponto(s) creditado(s).`,
  }
}

/**
 * ADMIN desaprova a conclusão do dependente: devolve a tarefa de COMPLETED
 * para PENDING e limpa `completed_by`/`completed_at` (o dependente pode
 * refazer e marcar novamente). Transição guardada para não reabrir uma tarefa
 * que já tenha sido aprovada/creditada em outra aba.
 */
export async function rejectCompletedTask(taskId: string): Promise<ActionResult> {
  const activeHouse = await getActiveAdminHouse()
  if (!activeHouse) return { ok: false, error: 'Selecione uma casa primeiro.' }

  const admin = createAdminClient()
  const auth = await assertAdminCanManage(admin, activeHouse.id)
  if (!auth.ok) return auth

  const { data: task } = await admin
    .from('tasks')
    .select('house_id, status, title, assigned_to')
    .eq('id', taskId)
    .maybeSingle()

  if (!task || task.house_id !== activeHouse.id) {
    return { ok: false, error: 'Tarefa não encontrada nesta casa.' }
  }
  if (task.status !== 'COMPLETED') {
    return { ok: false, error: 'Somente tarefas concluídas podem ser desaprovadas.' }
  }

  // Devolver a tarefa reabre a lista ativa do dependente (chave `task_rules`).
  const limitError = await checkReopenTaskLimit(
    admin,
    activeHouse.id,
    task.assigned_to
  )
  if (limitError) return { ok: false, error: limitError }

  const { data: reopened, error } = await admin
    .from('tasks')
    .update({ status: 'PENDING', completed_by: null, completed_at: null })
    .eq('id', taskId)
    .eq('status', 'COMPLETED') // guard: não reabre tarefa já aprovada
    .select('id')

  if (error || !reopened || reopened.length === 0) {
    return { ok: false, error: 'A tarefa já foi aprovada por outra pessoa.' }
  }

  if (task.assigned_to) {
    await notifyUser(admin, {
      houseId: activeHouse.id,
      recipientId: task.assigned_to,
      actorId: auth.adminId,
      type: 'TASK_REJECTED',
      title: 'Tarefa devolvida',
      body: `"${task.title}" foi devolvida para você refazer.`,
      link: '/tasks',
    })

    // Conquistas: uma conclusão reprovada conta na métrica TASKS_REJECTED
    // (best-effort — uma falha aqui não reverte a devolução).
    await registerAchievementProgress(
      activeHouse.id,
      task.assigned_to,
      'TASKS_REJECTED',
      1,
      auth.adminId
    )
  }

  revalidatePath('/dashboard/dependent')

  return { ok: true, message: 'Tarefa devolvida ao dependente.' }
}

/**
 * ADMIN marca uma tarefa atrasada como "não entregue": debita do dependente os
 * pontos que a tarefa valeria (o saldo pode ficar negativo) e muda o status
 * para NOT_DELIVERED. A penalidade é **definitiva**: um adiamento aprovado (ou a
 * edição do prazo) reabre a tarefa com 0 pontos, mas não devolve o débito.
 */
export async function markTaskNotDelivered(taskId: string): Promise<ActionResult> {
  const activeHouse = await getActiveAdminHouse()
  if (!activeHouse) return { ok: false, error: 'Selecione uma casa primeiro.' }

  const admin = createAdminClient()
  const auth = await assertAdminCanManage(admin, activeHouse.id)
  if (!auth.ok) return auth

  const { data: task } = await admin
    .from('tasks')
    .select(
      'house_id, status, points, assigned_to, due_date, title, created_at, decay_started_at'
    )
    .eq('id', taskId)
    .maybeSingle()

  if (!task || task.house_id !== activeHouse.id) {
    return { ok: false, error: 'Tarefa não encontrada nesta casa.' }
  }
  if (task.status !== 'PENDING' && task.status !== 'IN_PROGRESS') {
    return { ok: false, error: 'Somente tarefas abertas podem ser marcadas como não entregues.' }
  }
  if (!task.due_date || new Date(task.due_date).getTime() >= Date.now()) {
    return { ok: false, error: 'Só tarefas atrasadas podem ser marcadas como não entregues.' }
  }
  if (!task.assigned_to) {
    return { ok: false, error: 'Tarefa sem dependente atribuído.' }
  }

  // Decaimento: a janela está capada no prazo (tarefa atrasada), então o valor
  // corrente já é o "valor de vencimento" — estável. O débito usa esse valor.
  const decaySettings = await getHouseTaskDecaySettings(activeHouse.id)
  const currentPoints = getTaskCurrentPoints(
    task.points,
    getTaskDecayStart(task.created_at, task.decay_started_at),
    task.due_date,
    decaySettings
  )

  const previousStatus = task.status

  // Guard: a transição PENDING/IN_PROGRESS -> NOT_DELIVERED acontece uma única
  // vez; um clique concorrente não debita os pontos duas vezes.
  const { data: marked, error: statusError } = await admin
    .from('tasks')
    .update({ status: 'NOT_DELIVERED' })
    .eq('id', taskId)
    .in('status', ['PENDING', 'IN_PROGRESS'])
    .select('id')

  if (statusError || !marked || marked.length === 0) {
    return { ok: false, error: 'A tarefa já foi finalizada por outra pessoa.' }
  }

  const debited = await adjustPoints(admin, task.assigned_to, -currentPoints)
  if (debited !== 'credited') {
    // Rollback só se a tarefa ainda for a `NOT_DELIVERED` que esta chamada
    // gravou — se outro ADMIN já a mudou na janela do débito, o rollback não
    // sobrescreve o estado dele.
    await admin
      .from('tasks')
      .update({ status: previousStatus })
      .eq('id', taskId)
      .eq('status', 'NOT_DELIVERED')
    return { ok: false, error: 'Falha ao debitar os pontos. Ação revertida.' }
  }

  await notifyUser(admin, {
    houseId: activeHouse.id,
    recipientId: task.assigned_to,
    actorId: auth.adminId,
    type: 'TASK_NOT_DELIVERED',
    title: 'Tarefa não entregue',
    body: `"${task.title}" foi marcada como não entregue (−${currentPoints} pts). Peça mais tempo para reabrir.`,
    link: '/tasks',
  })

  revalidatePath('/dashboard/dependent')

  return {
    ok: true,
    message: `Tarefa marcada como não entregue (−${currentPoints} pts).`,
  }
}

/**
 * ADMIN pausa ("coloca em espera") ou reativa uma tarefa.
 *
 * Colocar em espera (`onHold: true`): só tarefas abertas (PENDING/IN_PROGRESS)
 * ou não entregues (NOT_DELIVERED) aceitam a pausa. A tarefa fica INVISÍVEL
 * para o dependente (não sai em nenhuma lista e as guards de `completeTask`/
 * `requestTaskExtension` já exigem PENDING/IN_PROGRESS), o pedido de adiamento
 * pendente é descartado e, se a tarefa era "não entregue", ela entra valendo 0
 * pontos: a penalidade é definitiva, então nenhum fluxo futuro devolve o débito.
 *
 * Reativar (`onHold: false`): volta sempre para PENDING, com prazo novo
 * (padrão da casa) e o relógio do decaimento reiniciado — mesmo padrão do
 * `restoreTask`. Os pontos atuais são preservados (0 quando veio de "não
 * entregue"), sem mexer no saldo do dependente.
 */
export async function setTaskOnHold(
  taskId: string,
  onHold: boolean
): Promise<ActionResult<{ task: Task }>> {
  const activeHouse = await getActiveAdminHouse()
  if (!activeHouse) return { ok: false, error: 'Selecione uma casa primeiro.' }

  const admin = createAdminClient()
  const auth = await assertAdminCanManage(admin, activeHouse.id)
  if (!auth.ok) return auth

  const { data: task } = await admin
    .from('tasks')
    .select('house_id, status, assigned_to, title, points, created_at, decay_started_at, due_date')
    .eq('id', taskId)
    .maybeSingle()

  if (!task || task.house_id !== activeHouse.id) {
    return { ok: false, error: 'Tarefa não encontrada nesta casa.' }
  }

  if (onHold) {
    if (
      task.status !== 'PENDING' &&
      task.status !== 'IN_PROGRESS' &&
      task.status !== 'NOT_DELIVERED' &&
      task.status !== 'APPROVED'
    ) {
      return {
        ok: false,
        error: 'Somente tarefas abertas, não entregues ou aprovadas podem ficar em espera.',
      }
    }

    // Decaimento pausado: congela o valor CORRENTE na base ao entrar em espera
    // (a reativação reinicia o relógio, então ele só volta a contar pendente).
    // "Não entregue" já vale 0 (penalidade definitiva) e aprovada é histórico.
    let frozenPoints: number | undefined
    if (task.status === 'NOT_DELIVERED') {
      frozenPoints = 0
    } else if (task.status !== 'APPROVED') {
      const decaySettings = await getHouseTaskDecaySettings(activeHouse.id)
      frozenPoints = getTaskCurrentPoints(
        task.points,
        getTaskDecayStart(task.created_at, task.decay_started_at),
        task.due_date,
        decaySettings
      )
    }

    const { data: held, error } = await admin
      .from('tasks')
      .update({
        status: 'ON_HOLD',
        // Pedido de adiamento não faz sentido com a tarefa pausada — o
        // dependente pede de novo quando ela voltar.
        extension_requested: false,
        extension_reason: null,
        ...(frozenPoints !== undefined ? { points: frozenPoints } : {}),
        decay_started_at: new Date().toISOString(),
      })
      .eq('id', taskId)
      // guard: outra pessoa pode ter aprovado/concluído no meio do clique.
      .in('status', ['PENDING', 'IN_PROGRESS', 'NOT_DELIVERED', 'APPROVED'])
      .select('*')
      .single()

    if (error) {
      // O guard que falha devolve 0 linhas (sem erro); um erro aqui é de verdade
      // — o caso comum é o enum sem `ON_HOLD` (22P02), que exige rodar
      // `docs/sql/task_on_hold.sql` no Supabase.
      console.error('[setTaskOnHold] falha ao gravar o status ON_HOLD:', error)
      if (error.code === '22P02') {
        return {
          ok: false,
          error:
            'O banco ainda não tem o status "em espera". Rode docs/sql/task_on_hold.sql no Supabase.',
        }
      }
      return { ok: false, error: 'Não foi possível colocar a tarefa em espera.' }
    }

    if (!held) {
      return { ok: false, error: 'A tarefa mudou de estado por outra pessoa.' }
    }

    if (task.assigned_to) {
      await notifyUser(admin, {
        houseId: activeHouse.id,
        recipientId: task.assigned_to,
        actorId: auth.adminId,
        type: 'TASK_ON_HOLD',
        title: 'Tarefa em espera',
        body: `"${task.title}" foi colocada em espera pelo tutor e volta para a sua lista quando for reativada.`,
        link: '/tasks',
      })
    }

    revalidatePath('/dashboard/dependent')

    return {
      ok: true,
      data: { task: held },
      message: 'Tarefa colocada em espera (invisível para o dependente).',
    }
  }

  if (task.status !== 'ON_HOLD') {
    return { ok: false, error: 'Esta tarefa não está em espera.' }
  }

  // Reativar devolve a tarefa à lista ativa do dependente (chave `task_rules`).
  const limitError = await checkReopenTaskLimit(
    admin,
    activeHouse.id,
    task.assigned_to
  )
  if (limitError) return { ok: false, error: limitError }

  // Prazo de reativação: preserva o prazo atual se ele foi editado durante a
  // espera e ainda é futuro/válido; senão derivado das settings (agora + N dias).
  const slaSettings = await getHouseTaskSlaSettings(activeHouse.id)
  const { dueDate: nextDue, preserved } = getReactivationDueDate(
    task.due_date,
    slaSettings.defaultDueDays
  )

  const { data: released, error } = await admin
    .from('tasks')
    .update({
      status: 'PENDING',
      due_date: nextDue,
      extension_requested: false,
      extension_reason: null,
      // Novo ciclo: o decaimento reinicia (mesmo padrão do restauro).
      decay_started_at: new Date().toISOString(),
    })
    .eq('id', taskId)
    .eq('status', 'ON_HOLD') // guard: impede reativar duas vezes
    .select('*')
    .single()

  if (error) {
    console.error('[setTaskOnHold] falha ao reativar a tarefa:', error)
    if (error.code === '22P02') {
      return {
        ok: false,
        error:
          'O banco ainda não tem o status "em espera". Rode docs/sql/task_on_hold.sql no Supabase.',
      }
    }
    return { ok: false, error: 'Não foi possível reativar a tarefa.' }
  }

  if (!released) {
    return { ok: false, error: 'A tarefa já foi reativada por outra pessoa.' }
  }

  if (task.assigned_to) {
    await notifyUser(admin, {
      houseId: activeHouse.id,
      recipientId: task.assigned_to,
      actorId: auth.adminId,
      type: 'TASK_RESTORED',
      title: 'Tarefa reativada',
      body: preserved
        ? `"${task.title}" voltou para a sua lista mantendo o prazo definido pelo tutor.`
        : `"${task.title}" voltou para a sua lista com novo prazo.`,
      link: '/tasks',
    })
  }

  revalidatePath('/dashboard/dependent')

  return {
    ok: true,
    data: { task: released },
    message: preserved
      ? 'Tarefa reativada: prazo mantido.'
      : `Tarefa reativada: prazo reiniciado para +${slaSettings.defaultDueDays} dia(s).`,
  }
}

/**
 * ADMIN restaura uma tarefa aprovada para reaproveitá-la sem criar uma nova:
 * a tarefa volta para PENDING com o decaimento pausado (relógio reinicia no
 * restauro). O prazo definido no restauro é preservado se for futuro/válido
 * (senão mantém o prazo atual se ainda for futuro, ou calcula agora + padrão),
 * e os pontos válidos (formulário ou atuais) são mantidos.
 */
export async function restoreTask(
  taskId: string,
  patch?: { due_date?: string | null; points?: number }
): Promise<ActionResult<{ task: Task }>> {
  const activeHouse = await getActiveAdminHouse()
  if (!activeHouse) return { ok: false, error: 'Selecione uma casa primeiro.' }

  const admin = createAdminClient()
  const auth = await assertAdminCanManage(admin, activeHouse.id)
  if (!auth.ok) return auth

  const { data: task } = await admin
    .from('tasks')
    .select('house_id, status, title, assigned_to, due_date, points')
    .eq('id', taskId)
    .maybeSingle()

  if (!task || task.house_id !== activeHouse.id) {
    return { ok: false, error: 'Tarefa não encontrada nesta casa.' }
  }
  if (task.status !== 'APPROVED') {
    return { ok: false, error: 'Somente tarefas aprovadas podem ser restauradas.' }
  }

  // Restaurar também aumenta a lista ativa do dependente (chave `task_rules`).
  const limitError = await checkReopenTaskLimit(
    admin,
    activeHouse.id,
    task.assigned_to
  )
  if (limitError) return { ok: false, error: limitError }

  // Prazo: o definido no restauro (formulário) vence se futuro/válido; depois o
  // prazo atual se ainda for futuro; senão agora + padrão da casa.
  const slaSettings = await getHouseTaskSlaSettings(activeHouse.id)
  let dueCandidate = task.due_date
  if (patch && 'due_date' in patch) {
    const normalized = normalizeDueDate(patch.due_date ?? null)
    if (!normalized.ok) return normalized
    dueCandidate = normalized.dueDate
  }
  const { dueDate: nextDue, preserved } = getReactivationDueDate(
    dueCandidate,
    slaSettings.defaultDueDays
  )

  // Pontos: usa o do formulário quando válido; senão mantém o atual se válido.
  const rules = await getHouseTaskRulesSettings(activeHouse.id)
  const pointsCandidate = patch?.points ?? task.points
  const nextPoints =
    Number.isInteger(pointsCandidate) && pointsCandidate >= 0 ? pointsCandidate : 0
  const pointsCapError = checkPointsCap(nextPoints, rules.maxPointsPerTask)
  if (pointsCapError) return { ok: false, error: pointsCapError }

  const { data: restored, error } = await admin
    .from('tasks')
    .update({
      status: 'PENDING',
      due_date: nextDue,
      points: nextPoints,
      completed_by: null,
      completed_at: null,
      extension_requested: false,
      extension_reason: null,
      // O relógio do decaimento reinicia no restauro (fica pausado até a
      // tarefa voltar a estar pendente).
      decay_started_at: new Date().toISOString(),
    })
    .eq('id', taskId)
    .eq('status', 'APPROVED') // guard: impede restaurar duas vezes
    .select('*')
    .single()

  if (error || !restored) {
    return { ok: false, error: 'A tarefa já foi restaurada por outra pessoa.' }
  }

  if (task.assigned_to) {
    await notifyUser(admin, {
      houseId: activeHouse.id,
      recipientId: task.assigned_to,
      actorId: auth.adminId,
      type: 'TASK_RESTORED',
      title: 'Tarefa reaberta',
      body: preserved
        ? `"${task.title}" foi restaurada mantendo o prazo definido pelo tutor.`
        : `"${task.title}" foi restaurada com novo prazo.`,
      link: '/tasks',
    })
  }

  revalidatePath('/dashboard/dependent')

  return {
    ok: true,
    data: { task: restored },
    message: preserved
      ? 'Tarefa restaurada: prazo mantido.'
      : `Tarefa restaurada: prazo reiniciado para +${slaSettings.defaultDueDays} dia(s).`,
  }
}

/**
 * ADMIN conclui e aprova a tarefa em um único passo, creditando os pontos
 * mesmo que o prazo ainda não tenha vencido. Transição guardada
 * (PENDING/IN_PROGRESS -> APPROVED) impede crédito duplicado em cliques
 * concorrentes; falha na creditação reverte a tarefa ao estado anterior.
 */
export async function adminCompleteTask(taskId: string): Promise<ActionResult> {
  const activeHouse = await getActiveAdminHouse()
  if (!activeHouse) return { ok: false, error: 'Selecione uma casa primeiro.' }

  const admin = createAdminClient()
  const auth = await assertAdminCanManage(admin, activeHouse.id)
  if (!auth.ok) return auth

  const { data: task } = await admin
    .from('tasks')
    .select('house_id, status, points, assigned_to, title, created_at, due_date, decay_started_at')
    .eq('id', taskId)
    .maybeSingle()

  if (!task || task.house_id !== activeHouse.id) {
    return { ok: false, error: 'Tarefa não encontrada nesta casa.' }
  }
  if (task.status !== 'PENDING' && task.status !== 'IN_PROGRESS') {
    return { ok: false, error: 'Somente tarefas abertas podem ser concluídas.' }
  }
  if (!task.assigned_to) {
    return { ok: false, error: 'Tarefa sem dependente atribuído.' }
  }

  // Decaimento: credita o VALOR CORRENTE da tarefa (janela capada no prazo).
  const decaySettings = await getHouseTaskDecaySettings(activeHouse.id)
  const currentPoints = getTaskCurrentPoints(
    task.points,
    getTaskDecayStart(task.created_at, task.decay_started_at),
    task.due_date,
    decaySettings
  )

  const { data: awarded, error: taskError } = await admin
    .from('tasks')
    .update({
      status: 'APPROVED',
      completed_by: auth.adminId,
      completed_at: new Date().toISOString(),
    })
    .eq('id', taskId)
    .in('status', ['PENDING', 'IN_PROGRESS']) // guard: impede crédito duplicado
    .select('id')

  if (taskError || !awarded || awarded.length === 0) {
    return { ok: false, error: 'A tarefa já foi finalizada.' }
  }

  // Crédito com update guardado (`adjustPoints`) — mesmo caminho do
  // `approveTask`, então as duas aprovações compartilham a defesa contra
  // saldo mudado na hora.
  const credit = await adjustPoints(admin, task.assigned_to, currentPoints)
  if (credit !== 'credited') {
    // Rollback: devolve a tarefa ao estado anterior.
    await admin
      .from('tasks')
      .update({
        status: task.status,
        completed_by: null,
        completed_at: null,
      })
      .eq('id', taskId)
      .eq('status', 'APPROVED') // rollback não sobrescreve estado de outro ADMIN
    return {
      ok: false,
      error:
        credit === 'not_found'
          ? 'Dependente não encontrado. Crédito revertido.'
          : 'Falha ao creditar pontos. Tarefa revertida.',
    }
  }

  const amort = await amortizeActiveLoan(admin, task.assigned_to)
  if ('error' in amort) {
    await adjustPoints(admin, task.assigned_to, -currentPoints)
    await admin
      .from('tasks')
      .update({ status: task.status, completed_by: null, completed_at: null })
      .eq('id', taskId)
      .eq('status', 'APPROVED')
    return { ok: false, error: `${amort.error} Tarefa revertida.` }
  }

  await notifyUser(admin, {
    houseId: activeHouse.id,
    recipientId: task.assigned_to,
    actorId: auth.adminId,
    type: 'TASK_APPROVED',
    title: 'Tarefa concluída',
    body:
      amort.deducted > 0
        ? `"${task.title}" foi concluída pelo administrador. +${currentPoints} pts (−${amort.deducted} pts amortização = +${currentPoints - amort.deducted} pts líquidos).`
        : `"${task.title}" foi concluída pelo administrador. +${currentPoints} pts.`,
    link: '/tasks',
  })

  // Conquistas: 1 tarefa concluída + pontos ganhos (best-effort).
  await registerAchievementProgress(activeHouse.id, task.assigned_to, 'TASKS_APPROVED', 1, auth.adminId)
  await registerAchievementProgress(activeHouse.id, task.assigned_to, 'EARNED_POINTS', currentPoints, auth.adminId)

  revalidatePath('/dashboard/dependent')

  return {
    ok: true,
    message:
      amort.deducted > 0
        ? `Tarefa concluída: +${currentPoints} pts (−${amort.deducted} pts amortização = +${currentPoints - amort.deducted} pts líquidos).`
        : `Tarefa concluída: ${currentPoints} ponto(s) creditado(s).`,
  }
}

/**
 * DEPENDENTE pede mais tempo para uma tarefa aberta.
 * Marca `extension_requested = true` + `extension_reason` para o ADMIN resolver.
 */
export async function requestTaskExtension(
  taskId: string,
  reason: string
): Promise<ActionResult> {
  const { user, profile } = await getSessionProfile()
  if (!user || profile?.user_role !== 'DEPENDENT') {
    return { ok: false, error: 'Apenas dependentes podem pedir adiamento.' }
  }

  const house = await getDependentHouse(user.id)
  if (!house) return { ok: false, error: 'Você ainda não está vinculado a uma casa.' }

  const justification = reason.trim()
  if (!justification) {
    return { ok: false, error: 'Informe o motivo do pedido.' }
  }
  if (justification.length > 500) {
    return { ok: false, error: 'Justificativa muito longa (máximo 500 caracteres).' }
  }

  const admin = createAdminClient()

  const { data: task } = await admin
    .from('tasks')
    .select('house_id, assigned_to, status, extension_requested, extension_count, title')
    .eq('id', taskId)
    .maybeSingle()

  if (!task || task.house_id !== house.id) {
    return { ok: false, error: 'Tarefa não encontrada na sua casa.' }
  }
  if (task.assigned_to !== user.id) {
    return { ok: false, error: 'Esta tarefa não está atribuída a você.' }
  }
  if (
    task.status !== 'PENDING' &&
    task.status !== 'IN_PROGRESS' &&
    task.status !== 'NOT_DELIVERED'
  ) {
    return { ok: false, error: 'Tarefa já finalizada.' }
  }
  if (task.extension_requested) {
    return { ok: false, error: 'Já existe um pedido de adiamento para esta tarefa.' }
  }

  // Limite de adiamentos por tarefa (chave `extension_rules`, 0 = ilimitado). O
  // contador é somado na APROVAÇÃO, então um pedido recusado não gasta orçamento.
  const extensionSettings = await getHouseExtensionRulesSettings(house.id)
  const { maxExtensions } = extensionSettings
  if (maxExtensions > 0 && task.extension_count >= maxExtensions) {
    return {
      ok: false,
      error: `Esta tarefa já teve ${task.extension_count} adiamento(s) e o limite da casa é ${maxExtensions}.`,
    }
  }

  // Guarda de transição: `.in('status', …)` são os 3 status em que o pedido é
  // válido e `.eq('extension_requested', false)` é a checagem de "não há pedido
  // pendente". Sem o guard, a validação acima (LEITURA separada) fica racing com
  // o write: se o ADMIN pausar, aprovar ou concluir a tarefa no mesmo instante, o
  // pedido era gravado numa tarefa que não deveria mais ter um — a pausa descarta
  // o pedido pendente de propósito (ADR-0018). Também impede pedido duplicado.
  const { data: requested, error } = await admin
    .from('tasks')
    .update({ extension_requested: true, extension_reason: justification })
    .eq('id', taskId)
    .in('status', ['PENDING', 'IN_PROGRESS', 'NOT_DELIVERED'])
    .eq('extension_requested', false)
    .select('id')

  if (error) return { ok: false, error: 'Falha ao registrar o pedido.' }
  if (!requested || requested.length === 0) {
    return {
      ok: false,
      error: 'A tarefa mudou de estado agora há pouco. Atualize a tela e tente de novo.',
    }
  }

  await notifyHouse(admin, {
    houseId: house.id,
    actorId: user.id,
    side: 'ADMINS',
    excludeUserId: user.id,
    type: 'EXTENSION_REQUESTED',
    title: 'Pedido de adiamento',
    body: `${profile?.full_name ?? 'O dependente'} pediu mais tempo para "${task.title}".`,
    link: '/tasks',
  })

  return { ok: true, message: 'Pedido de adiamento enviado.' }
}

/**
 * ADMIN aprova (usa o prazo atual, ou hoje, e soma `days` dias ao prazo) ou
 * rejeita o pedido de adiamento — em ambos os casos a flag é limpa.
 *
 * Se a tarefa estiver marcada como "não entregue", aprovar o adiamento reabre
 * a tarefa com 0 pontos (ela volta a valer 0 e segue conforme o novo prazo),
 * mas **não** devolve ao dependente os pontos já debitados: a penalidade é
 * definitiva (ADR-0007, emenda 2026).
 */
export async function resolveTaskExtension(
  taskId: string,
  approve: boolean,
  days = 3
): Promise<ActionResult<{ task: Task }>> {
  const activeHouse = await getActiveAdminHouse()
  if (!activeHouse) return { ok: false, error: 'Selecione uma casa primeiro.' }

  const admin = createAdminClient()
  const auth = await assertAdminCanManage(admin, activeHouse.id)
  if (!auth.ok) return auth

  const { data: task } = await admin
    .from('tasks')
    .select(
      'house_id, status, due_date, extension_requested, extension_reason, extension_count, assigned_to, title, points, created_at, decay_started_at'
    )
    .eq('id', taskId)
    .maybeSingle()

  if (!task || task.house_id !== activeHouse.id) {
    return { ok: false, error: 'Tarefa não encontrada nesta casa.' }
  }
  if (!task.extension_requested) {
    return { ok: false, error: 'Esta tarefa não tem um pedido de adiamento pendente.' }
  }

  // Dias validados contra as opções configuradas da casa (fail-closed: o cliente
  // renderiza os botões a partir de `dayOptions`, e o servidor não aceita valor
  // fora deles).
  const extensionSettings = await getHouseExtensionRulesSettings(activeHouse.id)
  if (approve && (days < 1 || !extensionSettings.dayOptions.includes(days))) {
    return { ok: false, error: 'Dias de adiamento fora das opções permitidas.' }
  }

  const isNotDelivered = task.status === 'NOT_DELIVERED'

  const updates: {
    extension_requested: boolean
    extension_reason: null
    extension_count?: number
    due_date?: string
    points?: number
    decay_started_at?: string
    status?: 'PENDING' | 'NOT_DELIVERED'
  } = {
    extension_requested: false,
    extension_reason: null,
  }

  if (approve) {
    const currentDue = task.due_date ? new Date(task.due_date) : new Date()
    const base = currentDue.getTime() > Date.now() ? currentDue : new Date()
    const nextDue = new Date(base.getTime() + days * 24 * 60 * 60 * 1000)
    updates.due_date = nextDue.toISOString()

    // Contador de adiamentos desta tarefa (chave `extension_rules.maxExtensions`).
    // Só a aprovação soma: recusar não estica prazo, e editar o prazo direto no
    // card também não — são decisões do ADMIN, não adiamentos.
    updates.extension_count = task.extension_count + 1

    if (isNotDelivered) {
      // Reabertura de uma tarefa "não entregue": os pontos debitados NÃO voltam
      // (penalidade definitiva, ADR-0007/0018) e a tarefa passa a valer 0.
      updates.points = 0
      updates.status =
        nextDue.getTime() < Date.now() ? 'NOT_DELIVERED' : 'PENDING'
    } else {
      // ADIAMENTO ACEITO = NOVO CICLO DE DECAIMENTO A PARTIR DO VALOR ATUAL.
      // Os pontos originais NUNCA voltam: o que a tarefa valia no instante do
      // aceite (10 que já decaiu para 7 → 7) vira a nova base, e o relógio
      // reinicia para decair de novo durante o prazo estendido (7 → 6 → 5…).
      //
      // O valor é calculado com o PRAZO ANTIGO, que é o que capava a janela: usar
      // o novo somaria períodos que ainda não aconteceram. E sem trocar a base
      // junto, o decaimento contaria duas vezes sobre o mesmo tempo.
      const decaySettings = await getHouseTaskDecaySettings(activeHouse.id)
      updates.points = getTaskCurrentPoints(
        task.points,
        getTaskDecayStart(task.created_at, task.decay_started_at),
        task.due_date,
        decaySettings
      )
      updates.decay_started_at = new Date().toISOString()
    }
  }

  // Guarda de transição: `.eq('extension_requested', true)` garante que só o
  // primeiro clique resolve o pedido. Sem ela, dois cliques rápidos em
  // "Aprovar (+N dias)" lêm o pedido pendente e aplicam o adiamento DUAS vezes
  // (o que também somaria o contador duas vezes).
  // `.select('*')` (e não só `'id'`) devolve a linha já gravada: o `due_date`
  // novo é calculado AQUI, no servidor, e é isso que o card mostra. Sem a
  // releitura, o client teria de refazer o cálculo (base = prazo futuro, senão
  // agora) e o prazo só apareceria novo depois do F5.
  const { data: resolved, error } = await admin
    .from('tasks')
    .update(updates)
    .eq('id', taskId)
    .eq('extension_requested', true)
    .select('*')

  if (error) return { ok: false, error: 'Falha ao resolver o pedido.' }
  if (!resolved || resolved.length === 0) {
    return {
      ok: false,
      error: 'Este pedido de adiamento já foi resolvido por outra pessoa.',
    }
  }
  const resolvedTask = resolved[0]

  if (task.assigned_to) {
    await notifyUser(admin, {
      houseId: activeHouse.id,
      recipientId: task.assigned_to,
      actorId: auth.adminId,
      type: approve ? 'EXTENSION_APPROVED' : 'EXTENSION_REJECTED',
      title: approve ? 'Adiamento aprovado' : 'Adiamento recusado',
      body: approve
        ? `"${task.title}" ganhou +${days} dias.${isNotDelivered ? ' A tarefa foi reaberta valendo 0 pontos.' : ''}`
        : `Seu pedido de adiamento para "${task.title}" foi recusado.`,
      link: '/tasks',
    })
  }

  if (approve && isNotDelivered) {
    revalidatePath('/dashboard/dependent')
  }

  if (!approve) {
    return {
      ok: true,
      data: { task: resolvedTask },
      message: 'Pedido de adiamento rejeitado.',
    }
  }

  return {
    ok: true,
    data: { task: resolvedTask },
    message: isNotDelivered
      ? `Adiamento aprovado (+${days} dias). Tarefa reaberta valendo 0 pontos.`
      : `Adiamento aprovado (+${days} dias).`,
  }
}