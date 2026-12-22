'use client'

import { useMemo, useState, useTransition } from 'react'
import {
  adminCompleteTask,
  approveTask,
  createTask,
  markTaskNotDelivered,
  rejectCompletedTask,
  resolveTaskExtension,
  restoreTask,
  setTaskOnHold,
  updateTask,
} from '@/actions/tasks'
import { useQueryClient } from '@tanstack/react-query'
import {
  useTasksBundle,
  useInvalidateTasks,
  patchTasks,
  upsertTaskInBundle,
  deleteTaskFromBundle,
  upsertChestItemInBundle,
  deleteChestItemFromBundle,
} from '@/hooks/queries/use-tasks'

import { usePostgresChanges } from '@/hooks/use-postgres-changes'
import { useOptimisticAction } from '@/hooks/use-optimistic-action'
import { usePersistedSort } from '@/hooks/use-persisted-sort'
import { SortSelect } from '@/components/ui/sort-select'
import { PageSkeleton } from '@/components/ui/page-skeleton'
import { QueryError } from '@/components/session/query-error'
import { shouldHoldRestoredData } from '@/lib/query/restored-data'
import { sortBy } from '@/utils/sort'
import { useKeyAction } from '@/hooks/use-key-action'
import { useExpandedIds } from '@/hooks/use-expanded-ids'
import { getTaskSlaStatus } from '@/utils/task-sla'
import { getTaskCurrentPoints, getTaskDecayStart } from '@/utils/task-decay'
import {
  DEFAULT_TASK_DECAY,
  DEFAULT_TEXT_LIMITS,
} from '@/utils/settings'
import { normalizeTaskTitle, searchTasksByWords } from '@/utils/task-normalize'
import {
  datetimeLocalToIso,
  isoToDateTimeLocalValue,
  modifyDateTimeLocal,
  nowDateTimeLocalValue,
} from '@/utils/datetime-local'
import type { Tables } from '@/types/database'
import { DebouncedField } from './debounced-field'
import { TaskAttachmentInput } from './task-attachment-input'
import { TaskAttachmentView } from './task-attachment-view'
import { Button } from '@/components/ui/button'
import { RichTextEditor } from '@/components/ui/rich-text-editor'
import { ClearableInput } from '@/components/ui/clearable-input'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from 'sonner'
import {
  ChevronDown,
  CircleCheckBig,
  CalendarClock,
  ClipboardList,
  Clock3,
  ListTodo,
  Lock,
  PauseCircle,
  PlayCircle,
  X,
} from 'lucide-react'
import { CardColumns } from '@/components/ui/card-columns'
import { EmptyState } from '@/components/ui/empty-state'
import { FormattedDateTime } from '@/components/ui/formatted-date'
import { cn } from '@/lib/utils'
import { CountBadge } from '@/components/ui/count-badge'
import { taskAttachmentView } from '@/utils/task-attachment-view'
import type { AttachmentSelection } from '@/components/chest/chest-types'
import type { ChestItemView } from '@/components/chest/chest-types'
import { parseRichText } from '@/components/ui/rich-text'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  POINTS_PILL_CLASS,
  taskAccentByStatus,
  taskChipByStatus,
  taskExtensionChip,
  taskSlaBadge,
  taskSlaCardClass,
} from './task-styles'

type Task = Tables<'tasks'>

const EMPTY_TASKS: Task[] = []
const EMPTY_CHEST_MAP: Record<string, ChestItemView> = {}
const EMPTY_ASSIGNEES: { id: string; full_name: string }[] = []

export function TasksAdmin({
  houseId,
}: {
  houseId: string
}) {
  // Fonte da verdade: o query cache (persistido em IndexedDB). Realtime
  // patcha direto no cache — sem piscar a tela.
  const {
    data,
    isPending: bundlePending,
    refetch,
    dataUpdatedAt,
    isFetching,
    isPaused,
  } = useTasksBundle(houseId)
  const tasks = data?.tasks ?? EMPTY_TASKS
  const chestItemsMap = data?.chestItems ?? EMPTY_CHEST_MAP
  const assignees = data?.assignees ?? EMPTY_ASSIGNEES
  const defaultDueDays = data?.settings.defaultDueDays ?? 1
  const extensionDayOptions = data?.settings.extensionDayOptions ?? [1, 3]
  const maxExtensions = data?.settings.maxExtensions ?? 0
  const decay = data?.settings.taskDecay ?? DEFAULT_TASK_DECAY
  const limits = data?.settings.textLimits ?? DEFAULT_TEXT_LIMITS
  const attachmentsOn = data?.settings.attachmentsAllowed ?? true
  const dueSoonHours = data?.settings.dueSoonHours ?? 4
  const queryClient = useQueryClient()
  const invalidateTasks = useInvalidateTasks()
  // Casas com um único dependente: ele é sempre pré-selecionado na criação.
  const defaultAssignee = assignees.length === 1 ? assignees[0].id : ''
  const [sortPending, setSortPending] = usePersistedSort('sort:tasks-admin:pending', 'created:desc')
  const [sortApproved, setSortApproved] = usePersistedSort('sort:tasks-admin:approved', 'created:desc')
  const [pending, startTransition] = useTransition()
  const [showTaskForm, setShowTaskForm] = useState(false)

  useKeyAction('Escape', () => setShowTaskForm(false), { enabled: showTaskForm })
  const [formError, setFormError] = useState<string | null>(null)
  // Anexo do form de criação (imagem, vídeo, PDF ou página HTML — arquivo
  // único). A URL vai em `image_url`; nome e tipo andam junto na action.
  const [taskAttachment, setTaskAttachment] = useState<AttachmentSelection>({
    url: null,
    name: null,
    type: null,
    chestItemId: null,
  })
  const [dueDate, setDueDate] = useState(() =>
    modifyDateTimeLocal(nowDateTimeLocalValue(), defaultDueDays)
  )
  // Campos do form de criação (controlados p/ autocomplete + soft block).
  const [title, setTitle] = useState('')
  const [assignedTo, setAssignedTo] = useState(defaultAssignee)
  const [points, setPoints] = useState('5')
  const [description, setDescription] = useState('')
  // Tarefa do catálogo escolhida no autocomplete (modo "reutilizar").
  const [reuseTask, setReuseTask] = useState<Task | null>(null)
  // Confirmação explícita para criar duplicata ativa do mesmo pupilo.
  const [confirmDuplicate, setConfirmDuplicate] = useState(false)
  const [suggestionsOpen, setSuggestionsOpen] = useState(false)
  // Cards colapsáveis (só ADMIN): por padrão todas as tarefas vêm recolhidas.
  const { expandedIds, isHydrated, toggle: toggleExpanded } = useExpandedIds({
    storageKey: `casasync:expanded:tasks-admin:${houseId}`,
  })

  // Estado para rastrear status de salvamento de cada card.
  const [savingStatuses, setSavingStatuses] = useState<Record<string, 'idle' | 'saving' | 'saved'>>({});

  // Pending/otimista por item compartilhado com recompensas. `pending` continua
  // existindo para os 3 botões do FORMULÁRIO de criação (escopo único).
  const { isPending, markServer, runOptimistic } =
    useOptimisticAction()

  type TransitionResult =
    | { ok: true; message?: string }
    | { ok: false; error: string }

  /**
   * Executa uma transição de status com **feedback imediato**:
   * 1. trava o botão da tarefa (id no Set) → label "…" + `disabled`;
   * 2. aplica o OTIMISTA **antes** do `await` → o card muda de seção no mesmo
   *    quadro, sem esperar o servidor;
   * 3. aguarda a action;
   * 4. em erro, reverte — mas só o que ainda for o valor do otimista (ver
   *    `useOptimisticAction`), preservando dado novo do Realtime;
   * 5. destrava no `finally`.
   *
   * Unifica os 7 handlers de transição (aprovar, concluir e creditar, desaprovar,
   * não entregue, pausa/reativação, restaurar, resolver adiamento) — o ponto de
   * elas é idêntico; o que muda é o otimista e a action.
   */
  async function runTaskTransition(
    task: Task,
    buildOptimistic: () => Task,
    run: () => Promise<TransitionResult>,
    options?: {
      successToast?: 'success' | 'warning' | 'info'
      fallbackMessage?: string
    }
  ) {
    // A factory é avaliada AQUI (no clique), nunca durante o render: o otimista
    // de pausa/restauração calcula um prazo novo com `Date.now()`, o que a regra
    // de pureza do React proíbe em tempo de render.
    await runOptimistic({
      current: task,
      optimistic: buildOptimistic(),
      apply: (item) => upsertTaskInBundle(queryClient, houseId, item),
      action: run,
      onSuccess: (result) => {
        const message = result.message ?? options?.fallbackMessage ?? ''
        if (options?.successToast === 'warning') toast.warning(message)
        else if (options?.successToast === 'info') toast.info(message)
        else toast.success(message)
        void invalidateTasks(houseId)
      },
      onError: (message) => {
        // NÃO mexe em `formError`: o erro da transição sai pelo toast, perto do card.
        toast.error(message)
      },
      onNetworkError: () => {
        void invalidateTasks(houseId)
        toast.error('Falha de conexão. Tente novamente.')
      },
    })
  }

  // Sincronização em tempo real: quando o dependente conclui uma tarefa
  // (UPDATE), o payload chega aqui instantaneamente e a lista do ADMIN é
  // atualizada sem refresh manual. O inverso também vale.
  usePostgresChanges<Task>({
    table: 'tasks',
    filter: `house_id=eq.${houseId}`,
    onUpsert: (task) => {
      // Chegou linha REAL do servidor: o card não está mais num valor que só o
      // otimista produziu, então sai do registro de otimistas.
      markServer(task.id)
      upsertTaskInBundle(queryClient, houseId, task)
    },
    onDelete: (taskId) => deleteTaskFromBundle(queryClient, houseId, taskId),
  })

  usePostgresChanges<ChestItemView>({
    table: 'chest_items',
    filter: `house_id=eq.${houseId}`,
    onUpsert: (row) => upsertChestItemInBundle(queryClient, houseId, row),
    onDelete: (id) => deleteChestItemFromBundle(queryClient, houseId, id),
  })

  const assigneeName = (id: string | null) =>
    assignees.find((assignee) => assignee.id === id)?.full_name ?? 'Sem nome'

  const pendingPredicate = (task: Task) =>
    task.status === 'PENDING' ||
    task.status === 'IN_PROGRESS' ||
    task.status === 'NOT_DELIVERED'

  const pendingTasks = useMemo(() => {
    const [key, direction] = sortPending.split(':')
    const getter = (task: Task) => {
      switch (key) {
        case 'title':
          return task.title
        case 'points':
          return task.points
        case 'due':
          return task.due_date
        case 'created':
        default:
          return task.created_at
      }
    }
    return sortBy(
      tasks.filter(pendingPredicate),
      getter,
      direction === 'desc' ? 'desc' : 'asc'
    )
  }, [tasks, sortPending])

  const completedTasks = tasks.filter((task) => task.status === 'COMPLETED')
  const approvedTasks = useMemo(() => {
    const [key, direction] = sortApproved.split(':')
    const getter = (task: Task) => {
      switch (key) {
        case 'title':
          return task.title
        case 'points':
          return task.points
        case 'due':
          return task.due_date
        case 'created':
        default:
          return task.created_at
      }
    }
    return sortBy(
      tasks.filter((task) => task.status === 'APPROVED'),
      getter,
      direction === 'desc' ? 'desc' : 'asc'
    )
  }, [tasks, sortApproved])
  // "Em espera" (ON_HOLD): pausada pelo ADMIN, invisível para o dependente.
  const heldTasks = tasks.filter((task) => task.status === 'ON_HOLD')

  // Autocomplete "Você quis dizer...": combinação de palavras do catálogo todo
  // da casa, independente da ordem, aceitando trechos (inclusive de 1
  // caractere: "q" → "quarto") — até 3 sugestões, melhor combinação primeiro
  // (ver `searchTasksByWords`). Roda em memória (o catálogo já está no estado) —
  // uma consulta ao banco por tecla só adicionaria latência.
  const suggestions = useMemo(
    () =>
      suggestionsOpen
        ? searchTasksByWords(title, tasks, (task) => task.title, 3)
        : [],
    [suggestionsOpen, title, tasks]
  )

  // Soft block por pupilo: tarefa ATIVA (PENDING/IN_PROGRESS/NOT_DELIVERED) com
  // o MESMO título normalizado para o MESMO assigned_to. Ignora a própria tarefa
  // em modo "Reativar". Fora de um gesto de confirmação explícita.
  const normalizedTitle = normalizeTaskTitle(title)
  const ACTIVE_STATUSES: Task['status'][] = [
    'PENDING',
    'IN_PROGRESS',
    'NOT_DELIVERED',
  ]
  const duplicateActive = normalizedTitle
    ? (tasks.find(
      (task) =>
        task.id !== reuseTask?.id &&
        task.assigned_to === assignedTo &&
        ACTIVE_STATUSES.includes(task.status) &&
        task.title &&
        normalizeTaskTitle(task.title) === normalizedTitle
    ) ?? null)
    : null

  function resetForm() {
    setTitle('')
    setDescription('')
    setPoints('5')
    setAssignedTo(defaultAssignee)
    setDueDate(modifyDateTimeLocal(nowDateTimeLocalValue(), defaultDueDays))
    setTaskAttachment({ url: null, name: null, type: null, chestItemId: null })
    setReuseTask(null)
    setConfirmDuplicate(false)
    setSuggestionsOpen(false)
    // Erro do form pertence ao form: some junto com ele (aqui ou no próximo
    // submit), em vez de depender de alguma ação de card — que nunca teve nada
    // a ver com esta tela.
    setFormError(null)
  }

  function applySuggestion(task: Task) {
    // Preenche o form com TODOS os dados da tarefa do catálogo; prazo = prazo
    // padrão da casa (settings) a partir de agora (o render abaixo recalcula a
    // duplicata/Reativar conforme o novo estado).
    setTitle(task.title)
    setDescription(task.description ?? '')
    setPoints(String(task.points))
    setAssignedTo(task.assigned_to ?? defaultAssignee)
    setDueDate(modifyDateTimeLocal(nowDateTimeLocalValue(), defaultDueDays))
    setSuggestionsOpen(false)
    setConfirmDuplicate(false)
    // Somente tarefa aprovada entra em modo "Reativar" (botão + submit diferentes).
    setReuseTask(task.status === 'APPROVED' ? task : null)
  }

  function handleCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()

    setFormError(null)

    // Reutilização de uma tarefa aprovada: reativa preservando os dados. O
    // prazo e os pontos definidos no formulário são mantidos se válidos
    // (futuro/>= 0); senão o servidor aplica o prazo padrão e os pontos atuais.
    if (reuseTask?.status === 'APPROVED') {
      startTransition(async () => {
        const dueIso = datetimeLocalToIso(dueDate)
        const parsedPoints = Number(points)
        const result = await restoreTask(reuseTask.id, {
          ...(dueDate && dueIso ? { due_date: dueIso } : {}),
          ...(Number.isInteger(parsedPoints) && parsedPoints >= 0
            ? { points: parsedPoints }
            : {}),
        })
        if (!result.ok) {
          setFormError(result.error)
          toast.error(result.error)
          return
        }

        toast.success(result.message ?? 'Tarefa reativada')
        // Otimista: reabre o card na seção de pendentes na hora, mesmo que o
        // router.refresh() ou o Realtime estejam atrasados/indisponíveis.
        if (result.data?.task) {
          upsertTaskInBundle(queryClient, houseId, result.data!.task)
        }
        setFormError(null)
        resetForm()
        setShowTaskForm(false)
        void invalidateTasks(houseId)
      })
      return
    }

    // Soft block: criar uma tarefa ativa com o MESMO nome (normalizado) de uma
    // já existente para o MESMO pupilo exige confirmação explícita.
    const dup = duplicateActive
    if (dup && !confirmDuplicate) {
      setFormError(
        `Já existe uma tarefa ativa "${dup.title}" para ${assigneeName(dup.assigned_to)}. Use "Criar mesmo assim" para criar a duplicata.`
      )
      toast.warning('Duplicata detectada: confirme para criar mesmo assim.')
      return
    }

    const pointsValue = Number(points)
    if (!Number.isInteger(pointsValue) || pointsValue < 0) {
      setFormError('Pontos deve ser um inteiro >= 0.')
      toast.error('Pontos deve ser um inteiro >= 0.')
      return
    }

    startTransition(async () => {
      const result = await createTask(
        {
          title,
          description,
          dueDate: datetimeLocalToIso(dueDate),
          points: pointsValue,
          assignedTo,
          imageUrl: taskAttachment.url,
          attachmentName: taskAttachment.name,
          attachmentType: taskAttachment.type,
          attachmentChestItemId: taskAttachment.chestItemId,
        },
        confirmDuplicate ? { force: true } : undefined
      )

      if (!result.ok) {
        setFormError(result.error)
        toast.error(result.error)
        return
      }

      toast.success(result.message ?? 'Tarefa criada')
      // Otimista: exibe a nova tarefa na seção de pendentes na hora, mesmo que
      // o router.refresh() ou o Realtime estejam atrasados/indisponíveis.
      // Se o Realtime entregar o mesmo INSERT depois, o upsert deduplica por id.
      if (result.data?.task) {
        upsertTaskInBundle(queryClient, houseId, result.data!.task)
      }
      console.log('DEBUG taskAttachment', taskAttachment)
      setFormError(null)
      resetForm()
      setShowTaskForm(false)
      void invalidateTasks(houseId)
    })
  }

  function handleApprove(task: Task) {
    // Otimista: `APPROVED`. O rollback só desfaz se o card ainda estiver
    // `APPROVED` — se o Realtime já trouxe o `COMPLETED` real (o dependente
    // concluiu no mesmo instante), o dado novo é preservado.
    void runTaskTransition(
      task,
      () => ({ ...task, status: 'APPROVED' }),
      () => approveTask(task.id),
      { fallbackMessage: 'Tarefa aprovada' }
    )
  }

  function handleRejectComplete(task: Task) {
    // COMPLETED → PENDING. O otimista limpa a conclusão.
    void runTaskTransition(
      task,
      () => ({
        ...task,
        status: 'PENDING',
        completed_by: null,
        completed_at: null,
      }),
      () => rejectCompletedTask(task.id),
      { fallbackMessage: 'Tarefa devolvida' }
    )
  }

  function handleAdminComplete(task: Task) {
    // O servidor também grava `completed_by`/`completed_at`; não é preciso no
    // otimista porque o card já sai da seção de pendentes — o Realtime e o
    // `router.refresh()` completam o resto.
    void runTaskTransition(
      task,
      () => ({ ...task, status: 'APPROVED' }),
      () => adminCompleteTask(task.id),
      { fallbackMessage: 'Tarefa concluída e creditada' }
    )
  }

  function handleMarkNotDelivered(task: Task) {
    // PENDING/IN_PROGRESS → NOT_DELIVERED (o servidor debita os pontos; a
    // penalidade é definitiva). O otimista só muda o status — o saldo do
    // dependente é outro componente, sincronizado pelo Realtime de `profiles`.
    void runTaskTransition(
      task,
      () => ({ ...task, status: 'NOT_DELIVERED' }),
      () => markTaskNotDelivered(task.id),
      {
        successToast: 'warning',
        fallbackMessage: 'Tarefa marcada como não entregue',
      }
    )
  }

  function handleSetOnHold(task: Task, onHold: boolean) {
    // Pausar: o card sai da lista de pendentes e some para o dependente, com o
    // decaimento congelado no valor corrente. A reativação devolve para PENDING
    // mantendo um prazo futuro editado na espera (senão calcula um novo).
    // Prefere a linha autoritativa devolvida pela action (status, prazo e
    // `decay_started_at` reais) — o `run` reconcilia assim que ela responder.
    void runTaskTransition(
      task,
      () =>
        onHold
          ? {
            ...task,
            status: 'ON_HOLD',
            extension_requested: false,
            extension_reason: null,
            points:
              task.status === 'NOT_DELIVERED'
                ? 0
                : task.status === 'APPROVED'
                  ? task.points
                  : getTaskCurrentPoints(
                    task.points,
                    getTaskDecayStart(task.created_at, task.decay_started_at),
                    task.due_date,
                    decay
                  ),
            decay_started_at: new Date().toISOString(),
          }
          : {
            ...task,
            status: 'PENDING',
            due_date:
              task.due_date && new Date(task.due_date).getTime() > Date.now()
                ? task.due_date
                : new Date(
                  Date.now() + defaultDueDays * 24 * 60 * 60 * 1000
                ).toISOString(),
            extension_requested: false,
            extension_reason: null,
            decay_started_at: new Date().toISOString(),
          },
      async () => {
        const result = await setTaskOnHold(task.id, onHold)
        if (result.ok && result.data?.task) {
          upsertTaskInBundle(queryClient, houseId, result.data!.task)
        }
        return result
      },
      {
        fallbackMessage: onHold
          ? 'Tarefa colocada em espera'
          : 'Tarefa reativada',
      }
    )
  }

  function handleRestore(task: Task) {
    // APPROVED → PENDING com o decaimento pausado (relógio reiniciado no
    // restauro). O prazo atual é mantido se ainda for futuro; senão, prazo
    // padrão da casa. Os pontos válidos são mantidos.
    void runTaskTransition(
      task,
      () => ({
        ...task,
        status: 'PENDING',
        due_date:
          task.due_date && new Date(task.due_date).getTime() > Date.now()
            ? task.due_date
            : new Date(
              Date.now() + defaultDueDays * 24 * 60 * 60 * 1000
            ).toISOString(),
        decay_started_at: new Date().toISOString(),
        completed_by: null,
        completed_at: null,
        extension_requested: false,
        extension_reason: null,
      }),
      async () => {
        const result = await restoreTask(task.id)
        // Linha autoritativa (com o `due_date`/`decay_started_at` reais).
        if (result.ok && result.data?.task) {
          upsertTaskInBundle(queryClient, houseId, result.data!.task)
        }
        return result
      },
      { fallbackMessage: 'Tarefa restaurada' }
    )
  }

  function handleResolveExtension(task: Task, approve: boolean, days = 3) {
    // Esta transição NÃO muda o status na maioria dos casos (só limpa o pedido).
    // Numa tarefa "não entregue", aprovar reabre valendo 0 pontos conforme o novo
    // prazo (a penalidade é definitiva) — o servidor recalcula o prazo, então o
    // otimista só faz a troca de seção; a linha autoritativa vem na resposta.
    // Numa tarefa aberta, o aceite espelha a regra do decaimento: novo ciclo a
    // partir do valor CORRENTE, com o relógio reiniciado (calculado com o prazo
    // ANTIGO, que é o que capava a janela).
    void runTaskTransition(
      task,
      () => ({
        ...task,
        extension_requested: false,
        extension_reason: null,
        extension_count: approve
          ? task.extension_count + 1
          : task.extension_count,
        ...(approve && task.status === 'NOT_DELIVERED'
          ? { points: 0, status: 'PENDING' as Task['status'] }
          : {}),
        ...(approve && task.status !== 'NOT_DELIVERED'
          ? {
            points: getTaskCurrentPoints(
              task.points,
              getTaskDecayStart(task.created_at, task.decay_started_at),
              task.due_date,
              decay
            ),
            decay_started_at: new Date().toISOString(),
          }
          : {}),
      }),
      async () => {
        const result = await resolveTaskExtension(task.id, approve, days)
        if (result.ok && result.data?.task) {
          upsertTaskInBundle(queryClient, houseId, result.data!.task)
        }
        return result
      },
      {
        successToast: approve ? 'success' : 'info',
        fallbackMessage: approve
          ? `Adiamento aprovado (+${days} dias)`
          : 'Pedido de adiamento rejeitado',
      }
    )
  }

  const saveTitle = (taskId: string) => async (value: string) =>
    updateTask(taskId, { title: value })

  const saveDescription = (taskId: string) => async (value: string) =>
    updateTask(taskId, { description: value })

  const savePoints = (taskId: string) => async (value: string) => {
    const points = Number(value)
    if (!Number.isInteger(points) || points < 0) {
      return { ok: false as const, error: 'Pontos deve ser um inteiro >= 0.' }
    }
    return updateTask(taskId, { points })
  }

  const saveDueDate = (taskId: string) => async (value: string) => {
    // O valor do `datetime-local` é a hora local (sem fuso) — converte para o
    // instante UTC antes de gravar; a action rejeita prazo sem fuso.
    const nextDue = datetimeLocalToIso(value)
    if (value && !nextDue) {
      return { ok: false as const, error: 'Prazo inválido.' }
    }

    const result = await updateTask(taskId, {
      due_date: nextDue,
    })
    if (!result.ok) return result

    // Atualização determinística do card local: o auto-aceite do adiamento por
    // edição de prazo limpa as flags no banco; refletir aqui sem depender do
    // eco do Realtime. Só limpa se houver pedido pendente E o instante mudou.
    //
    // Reflete as DUAS regras do aceite (as mesmas do servidor, calculadas com o
    // prazo ANTIGO que capava a janela do decaimento): numa tarefa "não
    // entregue", mudar o prazo reabre com 0 pontos — a penalidade é definitiva e
    // o que foi debitado não volta; numa tarefa aberta, o adiamento aceito abre
    // um NOVO CICLO a partir do valor CORRENTE (10 que decaiu para 7 → a nova
    // base é 7), então o relógio do decaimento também reinicia.
    patchTasks(queryClient, houseId, (bundle) => ({
      ...bundle,
      tasks: bundle.tasks.map((item) => {
        if (item.id !== taskId) return item
        const changed =
          (item.due_date ? new Date(item.due_date).getTime() : null) !==
          (nextDue ? new Date(nextDue).getTime() : null)
        const accepted = Boolean(item.extension_requested) && changed
        const cleared = accepted
          ? { extension_requested: false, extension_reason: null }
          : {}
        const reopened =
          item.status === 'NOT_DELIVERED' && changed
            ? {
              points: 0,
              status: (nextDue && new Date(nextDue).getTime() < Date.now()
                ? 'NOT_DELIVERED'
                : 'PENDING') as Task['status'],
            }
            : {}
        const recycled =
          accepted && item.status !== 'NOT_DELIVERED'
            ? {
              points: getTaskCurrentPoints(
                item.points,
                getTaskDecayStart(item.created_at, item.decay_started_at),
                item.due_date,
                decay
              ),
              decay_started_at: new Date().toISOString(),
            }
            : {}
        return {
          ...item,
          due_date: nextDue,
          decay_started_at: new Date().toISOString(),
          ...cleared,
          ...reopened,
          ...recycled,
        }
      }),
    }))
    void invalidateTasks(houseId)
    return result
  }

  function changeAssignee(task: Task, assigneeId: string) {
    const next = assigneeId || null
    // Otimista: o select controlado reage na hora (o Realtime confirma depois).
    upsertTaskInBundle(queryClient, houseId, { ...task, assigned_to: next })
    void updateTask(task.id, { assigned_to: next })
  }

  /**
   * Anexo do card: trocar o arquivo ou remover. O upload acontece no
   * `TaskAttachmentInput` (que valida tamanho/tipo antes de enviar) e chega aqui
   * com a URL já no storage — a action valida de novo (fail-closed), grava nome e
   * tipo e apaga o arquivo antigo do bucket.
   */
  function changeAttachment(
    task: Task,
    attachment: AttachmentSelection
  ) {
    const patch = {
      image_url: attachment.url,
      attachment_name: attachment.name,
      attachment_type: attachment.type,
      attachment_chest_item_id: attachment.chestItemId ?? null,
    }

    if (attachment.chestItemId && attachment.chestItem) {
      upsertChestItemInBundle(
        queryClient,
        houseId,
        attachment.chestItem as ChestItemView
      )
    }
    // Otimista: o card mostra o anexo novo/removido na hora; em erro volta ao
    // valor anterior (`task` é o card como estava antes desta mudança).
    upsertTaskInBundle(queryClient, houseId, { ...task, ...patch })
    void (async () => {
      try {
        const result = await updateTask(task.id, patch)
        if (!result.ok) {
          upsertTaskInBundle(queryClient, houseId, task)
          toast.error(result.error)
          return
        }
        toast.success(attachment.url ? 'Anexo atualizado.' : 'Anexo removido.')
      } catch {
        upsertTaskInBundle(queryClient, houseId, task)
        toast.error('Falha de conexão. O anexo não foi alterado.')
      }
    })()
  }

  // Cache persistido de outra sessão fica segurado até a revalidação chegar
  // (evita a "piscada" de dado antigo ao abrir o app); offline mostra o cache.
  if (
    (bundlePending && !data) ||
    shouldHoldRestoredData({ dataUpdatedAt, isFetching, isPaused })
  ) {
    return <PageSkeleton cards={3} />
  }
  if (!data) return <QueryError onRetry={() => void refetch()} />

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Nova tarefa</CardTitle>
            <CardDescription>
              Atribua uma tarefa a um dependente da casa ativa.
            </CardDescription>
          </div>
          <CardAction>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setShowTaskForm((value) => !value)}
            >
              {showTaskForm ? 'Fechar' : 'Nova tarefa'}
            </Button>
          </CardAction>
        </CardHeader>
        {showTaskForm ? (
          <CardContent>
            <form
              onSubmit={handleCreate}
              className="grid gap-3 md:grid-cols-2 md:items-start"
            >
              <div className="grid gap-2">
                <Label htmlFor="task-title">Título</Label>
                {/* O dropdown é posicionado por este wrapper (não pela célula
                    inteira), para abrir logo abaixo do input, sobre a dica. */}
                <div className="relative">
                  <ClearableInput
                    id="task-title"
                    name="title"
                    required
                    value={title}
                    onChange={(event) => {
                      setTitle(event.target.value)
                      setSuggestionsOpen(true)
                      // Editar o título manualmente sai do modo "reutilizar".
                      setReuseTask(null)
                      setConfirmDuplicate(false)
                    }}
                    placeholder="Ex.: Arrumar o quarto"
                  />

                  {/* Autocomplete "Você quis dizer..." — combinação de palavras do
                      catálogo da casa, até 3 sugestões (melhor combinação 1º). */}
                  {suggestions.length > 0 ? (
                    <ul className="absolute top-full left-0 z-20 mt-1 w-full overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg">
                      {suggestions.map((suggestion) => (
                        <li key={suggestion.id}>
                          <button
                            type="button"
                            onClick={() => applySuggestion(suggestion)}
                            className="flex w-full flex-col gap-0.5 px-3 py-2 text-left transition-colors hover:bg-slate-50"
                          >
                            <span className="truncate text-sm font-medium text-slate-800">
                              {suggestion.title}
                            </span>
                            <span className="flex items-center gap-1.5 text-xs text-slate-500">
                              <span
                                className={cn(
                                  'rounded-full px-2 py-0.5 font-medium',
                                  taskChipByStatus[suggestion.status].className
                                )}
                              >
                                {taskChipByStatus[suggestion.status].label}
                              </span>
                              {assigneeName(suggestion.assigned_to) ? (
                                <span>· {assigneeName(suggestion.assigned_to)}</span>
                              ) : null}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
                <p className="text-xs text-slate-500">
                  As sugestões combinam as palavras digitadas, em qualquer
                  ordem — até um caractere serve (&quot;q&quot; encontra
                  &quot;quarto&quot;).
                </p>
              </div>

              <div className="grid gap-2">
                <Label htmlFor="task-assignee">Dependente</Label>
                <select
                  id="task-assignee"
                  name="assigned_to"
                  required
                  value={assignedTo}
                  onChange={(event) => {
                    setAssignedTo(event.target.value)
                    setConfirmDuplicate(false)
                  }}
                  className="min-h-12 w-full min-w-0 rounded-xl border border-input bg-white px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm"
                >
                  <option value="" disabled>
                    Selecionar...
                  </option>
                  {assignees.map((assignee) => (
                    <option key={assignee.id} value={assignee.id}>
                      {assignee.full_name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid gap-2">
                <Label htmlFor="task-due-date">Data/hora limite</Label>
                <Input
                  id="task-due-date"
                  name="due_date"
                  type="datetime-local"
                  value={dueDate}
                  onChange={(event) => setDueDate(event.target.value)}
                  suppressHydrationWarning
                />
                <div className="flex gap-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => setDueDate((value) => modifyDateTimeLocal(value, 1))}
                  >
                    +1 Dia
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => setDueDate((value) => modifyDateTimeLocal(value, 0, 2))}
                  >
                    +2h
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => setDueDate(nowDateTimeLocalValue())}
                  >
                    Limpar
                  </Button>
                </div>
              </div>

              <div className="grid gap-2">
                <Label htmlFor="task-points">Pontos</Label>
                <Input
                  id="task-points"
                  name="points"
                  type="number"
                  min={0}
                  step={1}
                  value={points}
                  onChange={(event) => setPoints(event.target.value)}
                  required
                />
              </div>

              <div className="grid gap-2 md:col-span-2">
                <Label htmlFor="task-description">Descrição</Label>
                <RichTextEditor
                  id="task-description"
                  name="description"
                  rows={2}
                  limit={limits.taskDescription}
                  placeholder="Opcional"
                  value={description}
                  onChange={(value) => setDescription(value)}
                  className="h-auto w-full min-w-0 rounded-xl border border-input bg-white px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm"
                />
              </div>

              <div className="flex flex-col gap-2 md:col-span-2">
                {attachmentsOn ? (
                  <>
                    <Label>Anexo (opcional)</Label>
                    <TaskAttachmentInput
                      ownerId={houseId}
                      chestSource
                      url={taskAttachment.url}
                      name={taskAttachment.name}
                      type={taskAttachment.type}
                      onChange={setTaskAttachment}
                    />
                    {/* A URL vai em `image_url` (coluna que já existia); nome e tipo
                        são gravados pelo `createTask` a partir daqui. */}
                    <input type="hidden" name="image_url" value={taskAttachment.url ?? ''} />
                  </>
                ) : (
                  // Casa com anexos desligados: o campo some inteiro (não fica
                  // um input desabilitado que convida a tentar) e o servidor
                  // recusa a gravação de qualquer modo — a UI é conveniência, a
                  // barreira é o `createTask`.
                  <div className="flex items-start gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 py-2.5">
                    <Lock className="mt-0.5 size-4 shrink-0 text-slate-400" />
                    <p className="text-xs text-slate-500">
                      Os anexos estão desativados nesta casa — a tarefa pode ser criada
                      sem material. Para anexar, ligue a opção em Configurações.
                    </p>
                  </div>
                )}
              </div>

              {formError ? (
                <p className="text-sm text-destructive md:col-span-2" role="alert">
                  {formError}
                </p>
              ) : null}

              {duplicateActive && !confirmDuplicate ? (
                <div
                  className="flex flex-col gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 md:col-span-2"
                  role="alert"
                >
                  <p className="text-sm font-medium text-amber-800">
                    Já existe uma tarefa ativa &quot;{duplicateActive.title}&quot; para{' '}
                    {assigneeName(duplicateActive.assigned_to)}.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="min-h-9 border-amber-300 text-amber-700 hover:bg-amber-100"
                      onClick={() => applySuggestion(duplicateActive)}
                      disabled={pending}
                    >
                      Usar existente
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      className="min-h-9 bg-amber-500 hover:bg-amber-600"
                      onClick={() => setConfirmDuplicate(true)}
                      disabled={pending}
                    >
                      Criar mesmo assim
                    </Button>
                  </div>
                </div>
              ) : null}

              {reuseTask ? (
                <p
                  className="text-sm text-sky-700 md:col-span-2"
                  role="status"
                >
                  Reutilizando &quot;{reuseTask.title}&quot;: os dados foram copiados e o
                  prazo reiniciado (+1 dia). Confirme para reativar a tarefa
                  existente.
                </p>
              ) : null}

              <div className="md:col-span-2">
                <Button type="submit" disabled={pending}>
                  {pending
                    ? reuseTask
                      ? 'Reativando...'
                      : 'Criando...'
                    : reuseTask
                      ? 'Reativar tarefa existente'
                      : 'Criar tarefa'}
                </Button>
              </div>
            </form>
          </CardContent>
        ) : null}
      </Card>

      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 font-heading text-base font-semibold text-slate-800">
              <ListTodo className="size-4 text-blue-600" />
              Pendentes
              <CountBadge count={pendingTasks.length} />
            </h2>
          <SortSelect
            value={sortPending}
            onChange={setSortPending}
            options={[
              { value: 'created:desc', label: 'Mais recentes' },
              { value: 'created:asc', label: 'Mais antigas' },
              { value: 'title:asc', label: 'Título (A-Z)' },
              { value: 'title:desc', label: 'Título (Z-A)' },
              { value: 'points:desc', label: 'Mais pontos' },
              { value: 'points:asc', label: 'Menos pontos' },
              { value: 'due:asc', label: 'Prazo (próximo)' },
              { value: 'due:desc', label: 'Prazo (distante)' },
            ]}
          />
        </div>
        {pendingTasks.length === 0 ? (
          <EmptyState
            icon={ListTodo}
            accent="bg-sky-100 text-sky-600"
            title="Nenhuma tarefa pendente"
            message="Tudo limpo por aqui! Crie o próximo desafio. 🎉"
          />
        ) : (
          <CardColumns className="gap-x-3 xl:columns-2 [&>*]:mb-3">
            {pendingTasks.map((task) => {
              const sla = getTaskSlaStatus(
                task.due_date,
                new Date(),
                dueSoonHours
              )
              const slaInfo = taskSlaBadge[sla]
              const cardClass =
                sla === 'normal'
                  ? cn('border-l-4', taskAccentByStatus[task.status])
                  : taskSlaCardClass[sla]
              const isExpanded = expandedIds.has(task.id)
              const isNotDelivered = task.status === 'NOT_DELIVERED'
              // Valor corrente sob o decaimento (base − perdas desde o start do
              // decaimento até agora/prazo).
              const currentPoints = getTaskCurrentPoints(
                task.points,
                getTaskDecayStart(task.created_at, task.decay_started_at),
                task.due_date,
                decay
              )

              return (
                <Card key={task.id} className={cardClass}>
                  <CardContent className="flex flex-col gap-3 py-3">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <button
                        type="button"
                        onClick={() => toggleExpanded(task.id)}
                        aria-expanded={isExpanded}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        <span className="min-w-0 flex-1 truncate font-medium text-slate-800">
                          {task.title}
                        </span>
                        <ChevronDown
                          className={cn(
                            'size-4 shrink-0 text-slate-400',
                            isHydrated && 'transition-transform duration-200',
                            isExpanded && 'rotate-180'
                          )}
                        />
                      </button>
                      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                        {!isNotDelivered && slaInfo ? (
                          <span
                            className={cn(
                              'rounded-full px-2.5 py-1 text-xs font-medium',
                              slaInfo.className
                            )}
                          >
                            {slaInfo.label}
                          </span>
                        ) : null}
                        <span
                          className={cn(
                            'shrink-0 rounded-full px-2.5 py-1 text-xs font-medium',
                            taskChipByStatus[task.status].className
                          )}
                        >
                          {taskChipByStatus[task.status].label}
                        </span>
                        {task.due_date ? (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">
                            <CalendarClock className="size-3" />
                            <FormattedDateTime iso={task.due_date} />
                          </span>
                        ) : null}
                        {/* Pedido de adiamento esperando decisão: fica NO
                            cabeçalho, e não só no banner do corpo expandido —
                            mesmo que os cards estejam recolhidos, o ADMIN irá
                            perceber o pedido sem precisar expandir 
                            (ou ver pela notificação). */}
                        {task.extension_requested ? (
                          <span
                            className={cn(
                              'shrink-0',
                              taskExtensionChip.className
                            )}
                          >
                            <Clock3 className="size-3" />
                            {taskExtensionChip.label}
                          </span>
                        ) : null}
                        <span
                          className={cn(
                            'shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold',
                            POINTS_PILL_CLASS
                          )}
                        >
                          {currentPoints < task.points ? (
                            <>
                              {currentPoints} pts{' '}
                              <span className="font-normal line-through opacity-60">
                                {task.points}
                              </span>
                            </>
                          ) : (
                            `${task.points} pts`
                          )}
                        </span>
                      </div>
                    </div>

                    {isExpanded ? (
                      <>
                        {/* Anexo: miniatura (imagem) ou chip com ícone — clicar
                            abre o arquivo em uma nova aba do navegador. */}
                        {(() => {
                          const attachmentView = taskAttachmentView(task, chestItemsMap)
                          return attachmentView ? (
                            <TaskAttachmentView
                              url={attachmentView.url}
                              name={attachmentView.name}
                              type={attachmentView.type}
                              taskId={task.id}
                              htmlHref={attachmentView.htmlHref}
                              blocked={!attachmentsOn}
                            />
                          ) : null
                        })()}

                        {/* Com os anexos desligados o card ainda mostra o que
                            existe (para o ADMIN saber que há material guardado),
                            mas não oferece trocar nem remover — `updateTask`
                            aceita remover, e remover é justamente a limpeza que
                            faz sentido com a casa desligada. */}
                        {attachmentsOn ? (
                          task.attachment_chest_item_id ? (
                            <div className="flex flex-col gap-2">
                              <span className="text-xs text-slate-500">
                                Anexo espelhado do baú (edite no baú).
                              </span>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="min-h-9 w-fit px-3 text-xs"
                                onClick={() =>
                                  changeAttachment(task, {
                                    url: null,
                                    name: null,
                                    type: null,
                                    chestItemId: null,
                                  })
                                }
                                disabled={isPending(task.id)}
                              >
                                Remover espelho
                              </Button>
                            </div>
                          ) : (
                            <div className="flex flex-col gap-1.5">
                              <span className="text-xs text-slate-500">Anexo</span>
                              <TaskAttachmentInput
                                ownerId={houseId}
                                chestSource
                                url={task.image_url}
                                name={task.attachment_name}
                                type={task.attachment_type}
                                onChange={(attachment) => changeAttachment(task, attachment)}
                              />
                            </div>
                          )
                        ) : null}

                        <div className="grid gap-3 md:grid-cols-[1fr_auto]">
                          <DebouncedField
                            value={task.title}
                            onSave={saveTitle(task.id)}
                            placeholder="Título da tarefa"
                            onSavingStatusChange={(status) => {
                              setSavingStatuses(prev => ({ ...prev, [task.id]: status }));
                            }}
                          />

                          <label className="flex items-center gap-2 text-sm">
                            <span className="text-slate-500">Atribuída a</span>
                            <select
                              value={task.assigned_to ?? ''}
                              onChange={(event) => changeAssignee(task, event.target.value)}
                              className="min-h-12 rounded-xl border border-input bg-white px-2 text-xs outline-none focus-visible:border-ring"
                            >
                              <option value="">Sem atribuição</option>
                              {assignees.map((assignee) => (
                                <option key={assignee.id} value={assignee.id}>
                                  {assignee.full_name}
                                </option>
                              ))}
                            </select>
                          </label>
                        </div>

                        <DebouncedField
                          value={task.description ?? ''}
                          onSave={saveDescription(task.id)}
                          textarea
                          maxLength={limits.taskDescription}
                          placeholder="Descrição (opcional)"
                          onSavingStatusChange={(status) => {
                            setSavingStatuses(prev => ({ ...prev, [task.id]: status }));
                          }}
                        />

                        {task.extension_requested ? (
                          <div className="rounded-xl border border-blue-200 bg-blue-50 p-3">
                            <p className="flex items-center gap-1.5 text-sm font-semibold text-blue-800">
                              <Clock3 className="size-4" />
                              Pedido de adiamento
                            </p>
                            <p className="mt-1 text-sm text-blue-700">
                              {task.extension_reason ?? 'Sem justificativa informada.'}
                            </p>
                            {isNotDelivered ? (
                              <p className="mt-1 text-xs text-blue-700">
                                A penalidade é definitiva: aprovar reabre a tarefa
                                valendo 0, sem devolver os pontos debitados.
                              </p>
                            ) : null}
                            {maxExtensions > 0 ? (
                              <p className="mt-1 text-xs text-blue-700">
                                Esta tarefa já teve {task.extension_count} de{' '}
                                {maxExtensions} adiamento(s) da casa.
                              </p>
                            ) : null}
                            <div className="mt-2 flex flex-wrap gap-2">
                              {extensionDayOptions.map((days) => (
                                <Button
                                  key={days}
                                  type="button"
                                  size="sm"
                                  disabled={isPending(task.id)}
                                  className="min-h-9 bg-emerald-500 hover:bg-emerald-600"
                                  onClick={() => handleResolveExtension(task, true, days)}
                                >
                                  {isPending(task.id)
                                    ? 'Aprovando...'
                                    : `Aprovar (+${days} ${days === 1 ? 'dia' : 'dias'})`}
                                </Button>
                              ))}
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={isPending(task.id)}
                                className="min-h-9 text-slate-600"
                                onClick={() => handleResolveExtension(task, false)}
                              >
                                <X className="size-3.5" />
                                {isPending(task.id)
                                  ? 'Rejeitando...'
                                  : 'Rejeitar'}
                              </Button>
                            </div>
                          </div>
                        ) : null}

                        <div
                          className={cn(
                            'grid gap-3',
                            isNotDelivered ? 'grid-cols-1' : 'grid-cols-2'
                          )}
                        >
                          {!isNotDelivered ? (
                            <div className="grid gap-1">
                              <span className="text-xs text-slate-500">Pontos</span>
                              <DebouncedField
                                value={String(task.points)}
                                onSave={savePoints(task.id)}
                                type="number"
                                onSavingStatusChange={(status) => {
                                  setSavingStatuses(prev => ({ ...prev, [task.id]: status }));
                                }}
                              />
                            </div>
                          ) : null}
                          <div className="grid gap-1">
                            <span className="text-xs text-slate-500">
                              Data limite
                            </span>
                            <DebouncedField
                              value={isoToDateTimeLocalValue(task.due_date)}
                              onSave={saveDueDate(task.id)}
                              type="datetime-local"
                              onSavingStatusChange={(status) => {
                                setSavingStatuses(prev => ({ ...prev, [task.id]: status }));
                              }}
                            />
                          </div>
                        </div>

                        {isNotDelivered ? (
                          <p className="rounded-xl bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                            Tarefa marcada como não entregue — {currentPoints} pt(s) já
                            debitado(s) do dependente. A penalidade é definitiva: aprovar
                            um adiamento (ou alterar o prazo) reabre a tarefa valendo 0
                            pontos — os pontos debitados não voltam.
                          </p>
                        ) : (
                          <div className="flex flex-col gap-2 sm:flex-row">
                            {/* Se estiver salvando/salvo, oculta o botão verde e exibe a mensagem de feedback */}
                            {(savingStatuses[task.id] ?? 'idle') !== 'idle' ? (
                              <div className="flex w-full items-center justify-center rounded-xl bg-slate-100 px-3 py-2.5 text-xs font-medium sm:flex-1">
                                {savingStatuses[task.id] === 'saving' && (
                                  <span className="text-slate-500 animate-pulse">⏳ Salvando alterações...</span>
                                )}
                                {savingStatuses[task.id] === 'saved' && (
                                  <span className="text-emerald-600 font-semibold">✓ Alterações salvas</span>
                                )}
                              </div>
                            ) : (
                              <Button
                                type="button"
                                onClick={() => handleAdminComplete(task)}
                                disabled={isPending(task.id)}
                                className="w-full bg-emerald-500 shadow-lg shadow-emerald-500/25 hover:bg-emerald-600 sm:flex-1"
                              >
                                {isPending(task.id)
                                  ? 'Concluindo...'
                                  : 'Aprovar Tarefa e Creditar'}
                              </Button>
                            )}

                            {/* O botão 'Marcar como não entregue' também só aparece se não estiver editando */}
                            {sla === 'overdue' && (savingStatuses[task.id] ?? 'idle') === 'idle' ? (
                              <Button
                                type="button"
                                variant="outline"
                                onClick={() => handleMarkNotDelivered(task)}
                                disabled={isPending(task.id)}
                                className="w-full border-red-200 text-red-700 hover:bg-red-50 sm:flex-1"
                              >
                                {isPending(task.id)
                                  ? 'Marcando...'
                                  : 'Marcar como não entregue'}
                              </Button>
                            ) : null}
                          </div>
                        )}

                        {/* Pausar: some da lista do dependente (vale também para a
                            "não entregue" — a penalidade continua definitiva). */}
                        {(savingStatuses[task.id] ?? 'idle') === 'idle' ? (
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => handleSetOnHold(task, true)}
                            disabled={isPending(task.id)}
                            className="w-full text-slate-600"
                          >
                            <PauseCircle className="size-4" />
                            {isPending(task.id)
                              ? 'Colocando...'
                              : 'Colocar em espera'}
                          </Button>
                        ) : null}
                      </>
                    ) : null}
                  </CardContent>
                </Card>
              )
            })}
          </CardColumns>
        )}
      </section>

      {/* Tarefas pausadas: visíveis só para o ADMIN, com o botão de reativar
          sempre à vista (fora do toggle), como o "Restaurar" das aprovadas. */}
      {heldTasks.length > 0 ? (
        <section className="flex flex-col gap-3">
          <h2 className="flex items-center gap-2 font-heading text-base font-semibold text-slate-800">
            <PauseCircle className="size-4 text-slate-400" />
            Em espera
            <CountBadge count={heldTasks.length} />
          </h2>
          <CardColumns className="gap-x-3 xl:columns-2 [&>*]:mb-3">
            {heldTasks.map((task) => {
              const isExpanded = expandedIds.has(task.id)

              return (
                <Card
                  key={task.id}
                  className="border-l-4 border-l-slate-400"
                >
                  <CardContent className="flex flex-col gap-1 py-3">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <button
                        type="button"
                        onClick={() => toggleExpanded(task.id)}
                        aria-expanded={isExpanded}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        <span className="min-w-0 flex-1 truncate font-semibold text-slate-800">
                          {task.title}
                        </span>
                        <ChevronDown
                          className={cn(
                            cn(
                              'size-4 shrink-0 text-slate-400',
                              isHydrated && 'transition-transform duration-200'
                            ),
                            isExpanded && 'rotate-180'
                          )}
                        />
                      </button>
                      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                        <span
                          className={cn(
                            'shrink-0 rounded-full px-2.5 py-1 text-xs font-medium',
                            taskChipByStatus.ON_HOLD.className
                          )}
                        >
                          {taskChipByStatus.ON_HOLD.label}
                        </span>
                        <span
                          className={cn(
                            'shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold',
                            POINTS_PILL_CLASS
                          )}
                        >
                          {task.points} pts
                        </span>
                        <Button
                          variant="outline"
                          onClick={() => handleSetOnHold(task, false)}
                          disabled={isPending(task.id)}
                          className="min-h-9 shrink-0 text-slate-600"
                        >
                          <PlayCircle className="size-4" />
                          {isPending(task.id)
                            ? 'Reativando...'
                            : 'Voltar para pendente'}
                        </Button>
                      </div>
                    </div>
                    {isExpanded ? (
                      <>
                        {(() => {
                          const attachmentView = taskAttachmentView(task, chestItemsMap)
                          return attachmentView ? (
                            <TaskAttachmentView
                              url={attachmentView.url}
                              name={attachmentView.name}
                              type={attachmentView.type}
                              taskId={task.id}
                              htmlHref={attachmentView.htmlHref}
                              blocked={!attachmentsOn}
                            />
                          ) : null
                        })()}

                        {attachmentsOn ? (
                          <div className="mt-2 flex flex-col gap-1.5">
                            <span className="text-xs text-slate-500">Anexo</span>
                            <TaskAttachmentInput
                              ownerId={houseId}
                              chestSource
                              url={task.image_url}
                              name={task.attachment_name}
                              type={task.attachment_type}
                              onChange={(attachment) => changeAttachment(task, attachment)}
                            />
                          </div>
                        ) : null}

                        {/* Pausar esconde a tarefa do dependente, mas NÃO congela a
                            edição: os mesmos campos do card pendente, com salvamento
                            automático. O status continua sendo ON_HOLD — só o botão
                            "Voltar para pendente" reativa. */}
                        <div className="mt-2 grid gap-3 md:grid-cols-[1fr_auto]">
                          <DebouncedField
                            value={task.title}
                            onSave={saveTitle(task.id)}
                            placeholder="Título da tarefa"
                          />

                          <label className="flex items-center gap-2 text-sm">
                            <span className="text-slate-500">Atribuída a</span>
                            <select
                              value={task.assigned_to ?? ''}
                              onChange={(event) => changeAssignee(task, event.target.value)}
                              className="min-h-12 rounded-xl border border-input bg-white px-2 text-xs outline-none focus-visible:border-ring"
                            >
                              <option value="">Sem atribuição</option>
                              {assignees.map((assignee) => (
                                <option key={assignee.id} value={assignee.id}>
                                  {assignee.full_name}
                                </option>
                              ))}
                            </select>
                          </label>
                        </div>

                        <DebouncedField
                          value={task.description ?? ''}
                          onSave={saveDescription(task.id)}
                          textarea
                          maxLength={limits.taskDescription}
                          placeholder="Descrição (opcional)"
                        />

                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="grid gap-1">
                            <span className="text-xs text-slate-500">Pontos</span>
                            <DebouncedField
                              value={String(task.points)}
                              onSave={savePoints(task.id)}
                              type="number"
                            />
                          </div>
                          {/* O prazo pode ser editado na espera: ao reativar,
                              um prazo futuro/válido é preservado; senão um novo
                              (agora + padrão da casa) é calculado. */}
                          <div className="grid gap-1">
                            <span className="text-xs text-slate-500">
                              Data limite
                            </span>
                            <DebouncedField
                              value={isoToDateTimeLocalValue(task.due_date)}
                              onSave={saveDueDate(task.id)}
                              type="datetime-local"
                              onSavingStatusChange={(status) => {
                                setSavingStatuses(prev => ({ ...prev, [task.id]: status }));
                              }}
                            />
                          </div>
                        </div>

                        <p className="mt-1 text-xs text-slate-400">
                          Em espera: invisível para o dependente (ele não vê, não
                          conclui e não pede mais tempo), com o decaimento pausado.
                          Você pode editar o que quiser; ao voltar, ela retorna como
                          pendente mantendo o prazo se ele ainda for futuro (senão
                          recebe prazo novo) e o decaimento reinicia
                          {task.points === 0
                            ? ' — valendo 0 pontos (penalidade já aplicada).'
                            : '.'}
                        </p>
                      </>
                    ) : null}
                  </CardContent>
                </Card>
              )
            })}
          </CardColumns>
        </section>
      ) : null}

      <section className="flex flex-col gap-3">
        <h2 className="flex items-center gap-2 font-heading text-base font-semibold text-slate-800">
          <ClipboardList className="size-4 text-amber-500" />
          Concluídas — aguardando aprovação
          <CountBadge count={completedTasks.length} />
        </h2>
        {completedTasks.length === 0 ? (
          <EmptyState
            icon={ClipboardList}
            accent="bg-amber-100 text-amber-600"
            title="Nenhuma tarefa para aprovar"
            message="Quando um dependente concluir uma tarefa, ela aparece aqui. 🎉"
          />
        ) : (
          <CardColumns className="gap-x-3 xl:columns-2 [&>*]:mb-3">
            {completedTasks.map((task) => {
              const isExpanded = expandedIds.has(task.id)
              // Valor corrente sob o decaimento (o que será creditado na aprovação).
              const currentPoints = getTaskCurrentPoints(
                task.points,
                getTaskDecayStart(task.created_at, task.decay_started_at),
                task.due_date,
                decay
              )

              return (
                <Card
                  key={task.id}
                  className="border-l-4 border-l-amber-400"
                >
                  <CardContent className="flex flex-col gap-2 py-3">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <button
                        type="button"
                        onClick={() => toggleExpanded(task.id)}
                        aria-expanded={isExpanded}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        <span className="min-w-0 flex-1 truncate font-semibold text-slate-800">
                          {task.title}
                        </span>
                        <ChevronDown
                          className={cn(
                            cn(
                              'size-4 shrink-0 text-slate-400',
                              isHydrated && 'transition-transform duration-200'
                            ),
                            isExpanded && 'rotate-180'
                          )}
                        />
                      </button>
                      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                        {/* Não é mais necessário */}
                        {/* <span className="shrink-0 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-700">
                          {taskChipByStatus.COMPLETED.label}
                        </span> */}
                        <Button
                          variant="outline"
                          onClick={() => handleRejectComplete(task)}
                          disabled={isPending(task.id)}
                          className="min-h-9 shrink-0 text-slate-600"
                        >
                          {isPending(task.id)
                            ? 'Desaprovando...'
                            : 'Desaprovar'}
                        </Button>
                        <Button
                          onClick={() => handleApprove(task)}
                          disabled={isPending(task.id)}
                          className="min-h-9 shrink-0 bg-emerald-500 shadow-lg shadow-emerald-500/25 hover:bg-emerald-600"
                        >
                          {isPending(task.id) ? (
                            'Aprovando...'
                          ) : (
                            <>
                              <span className="hidden sm:inline">
                                Aprovar e creditar pontos
                              </span>
                              <span className="sm:hidden">Aprovar</span>
                            </>
                          )}
                        </Button>
                      </div>
                    </div>

                    {isExpanded ? (
                      <>
                        {task.description ? (
                          <p className="whitespace-pre-wrap text-sm text-slate-500">{parseRichText(task.description)}</p>
                        ) : null}
                        <p className="text-sm text-slate-500">
                          {assigneeName(task.assigned_to)} ·{' '}
                          <span
                            className={cn(
                              'rounded-full px-2 py-0.5 font-semibold',
                              POINTS_PILL_CLASS
                            )}
                          >
                            {currentPoints < task.points ? (
                              <>
                                {currentPoints} pts{' '}
                                <span className="font-normal line-through opacity-60">
                                  {task.points}
                                </span>
                              </>
                            ) : (
                              `${task.points} pts`
                            )}
                          </span>
                          {task.completed_at ? (
                            <>
                              {' · concluída em '}
                              {/* `FormattedDateTime` e não `toLocaleString` direto:
                                  este card é renderizado no SSR, e formatar com
                                  getters locais no servidor (Vercel/Netlify = UTC)
                                  gera hydration mismatch + flash — ver ADR-0013. */}
                              <FormattedDateTime iso={task.completed_at} />
                            </>
                          ) : null}
                        </p>
                      </>
                    ) : null}
                  </CardContent>
                </Card>
              )
            })}
          </CardColumns>
        )}
      </section>

      {approvedTasks.length > 0 ? (
        <section className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 font-heading text-base font-semibold text-slate-800">
              <CircleCheckBig className="size-4 text-emerald-500" />
              Aprovadas
              <CountBadge count={approvedTasks.length} />
            </h2>
            <SortSelect
              value={sortApproved}
              onChange={setSortApproved}
              options={[
                { value: 'created:desc', label: 'Mais recentes' },
                { value: 'created:asc', label: 'Mais antigas' },
                { value: 'title:asc', label: 'Título (A-Z)' },
                { value: 'title:desc', label: 'Título (Z-A)' },
                { value: 'points:desc', label: 'Mais pontos' },
                { value: 'points:asc', label: 'Menos pontos' },
                { value: 'due:asc', label: 'Prazo (próximo)' },
                { value: 'due:desc', label: 'Prazo (distante)' },
              ]}
            />
          </div>
          <CardColumns className="gap-x-3 xl:columns-2 [&>*]:mb-3">
            {approvedTasks.map((task) => {
              const isExpanded = expandedIds.has(task.id)

              return (
                <Card
                  key={task.id}
                  className="border-l-4 border-l-emerald-500"
                >
                  <CardContent className="flex flex-col gap-1 py-3">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <button
                        type="button"
                        onClick={() => toggleExpanded(task.id)}
                        aria-expanded={isExpanded}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        <span className="min-w-0 flex-1 truncate font-semibold text-slate-800">
                          {task.title}
                        </span>
                        <ChevronDown
                          className={cn(
                            cn(
                              'size-4 shrink-0 text-slate-400',
                              isHydrated && 'transition-transform duration-200'
                            ),
                            isExpanded && 'rotate-180'
                          )}
                        />
                      </button>
                      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                        <span className="shrink-0 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700">
                          {taskChipByStatus.APPROVED.label}
                        </span>
                        <Button
                          variant="outline"
                          onClick={() => handleRestore(task)}
                          disabled={isPending(task.id)}
                          className="min-h-9 shrink-0 text-slate-600"
                        >
                          {isPending(task.id)
                            ? 'Restaurando...'
                            : 'Restaurar'}
                        </Button>
                        <Button
                          variant="outline"
                          onClick={() => handleSetOnHold(task, true)}
                          disabled={isPending(task.id)}
                          className="min-h-9 shrink-0 text-slate-600"
                        >
                          <PauseCircle className="size-4" />
                          {isPending(task.id)
                            ? 'Colocando...'
                            : 'Em espera'}
                        </Button>
                      </div>
                    </div>
                    {isExpanded ? (
                      <>
                        {task.description ? (
                          <p className="mt-1 whitespace-pre-wrap text-sm text-slate-500">{parseRichText(task.description)}</p>
                        ) : null}
                        <p className="mt-1 text-sm text-slate-500">
                          {assigneeName(task.assigned_to)} ·{' '}
                          <span
                            className={cn(
                              'rounded-full px-2 py-0.5 font-semibold',
                              POINTS_PILL_CLASS
                            )}
                          >
                            {task.points} pts
                          </span>
                          {' · '}pontos creditados
                        </p>
                      </>
                    ) : null}
                  </CardContent>
                </Card>
              )
            })}
          </CardColumns>
        </section>
      ) : null}
    </div>
  )
}