'use client'

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createPortal } from 'react-dom'
import { toast } from 'sonner'
import {
  BellRing,
  CalendarClock,
  Check,
  ChevronDown,
  Clock3,
  Coins,
  Globe,
  Hourglass,
  ListTodo,
  MessageSquare,
  Package,
  Paperclip,
  Plus,
  Ruler,
  Save,
  ShieldAlert,
  Trash2,
} from 'lucide-react'
import { updateAttachmentSettings, updateHouseSettings } from '@/actions/settings'
import { useAppSession } from '@/components/session/app-session'
import { useInvalidateSettings } from '@/hooks/queries/use-settings'
import { useInvalidateRewards } from '@/hooks/queries/use-rewards'
import type { ActionResult } from '@/actions/types'
import { Button } from '@/components/ui/button'
import { useKeyAction } from '@/hooks/use-key-action'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Modal } from '@/components/ui/modal'
import { CardColumns } from '@/components/ui/card-columns'
import { cn } from '@/lib/utils'
import type {
  AttachmentSettingField,
  AttachmentSettings,
  ComunicadoConfirmationSettings,
  AttachmentBudgetSettings,
  ExtensionRulesSettings,
  HouseTimezoneSettings,
  NotificationMuteSettings,
  NotificationRetentionSettings,
  QuickMessageSettings,
  RewardPricingSettings,
  TaskDecaySettings,
  TaskRulesSettings,
  TaskSlaSettings,
  TextLimitsSettings,
} from '@/utils/settings'
import {
  ATTACHMENT_BUDGET_MAX_MB,
  ATTACHMENT_BUDGET_MIN_MB,
  attachmentBudgetState,
  formatMb,
} from '@/utils/attachment-budget'
import { formatAttachmentSize, TASK_ATTACHMENT_MAX_MB } from '@/utils/task-attachment'
import type { HouseTimezoneOption } from '@/utils/timezone'
import { TEXT_LIMIT_MAX, TEXT_LIMIT_MIN } from '@/utils/text-limits'

type SettingsAdminProps = {
  rewardPricing: RewardPricingSettings
  quickMessage: QuickMessageSettings
  taskSla: TaskSlaSettings
  extensionRules: ExtensionRulesSettings
  notificationRetention: NotificationRetentionSettings
  notificationMute: NotificationMuteSettings
  taskDecay: TaskDecaySettings
  taskRules: TaskRulesSettings
  attachmentBudgetProp: AttachmentBudgetSettings
  /**
   * Peso já usado pela casa no storage (anexos, recompensas, conquistas,
   * perfil etc.), em bytes — medido no servidor a partir dos objetos do
   * storage (ADR-0027). A tela só aplica o predicado compartilhado.
   */
  attachmentUsageBytes: number
  houseTimezone: HouseTimezoneSettings
  textLimits: TextLimitsSettings
  /** Offset do fuso já formatado no servidor (ex.: `UTC-03:00`) — texto estável. */
  houseTimezoneOffset: string
  /** Lista de fusos com o offset de cada um, calculada no servidor. */
  timezoneOptions: HouseTimezoneOption[]
  /** Opções de anexo da casa (ADR-0026) — só este card grava, e exige o PIN. */
  attachmentSettings: AttachmentSettings
  comunicadoConfirmation: ComunicadoConfirmationSettings
}

/**
 * Os 3 toggles de anexo, na ordem em que o tutor pensa neles: o que pode
 * anexar, e depois a tela que protege a abertura.
 *
 * A lista é a **fonte da UI** dos campos (`AttachmentSettingField`), e a action
 * valida pela whitelist `ATTACHMENT_SETTING_FIELDS` — os dois lados saem do mesmo
 * conjunto, então um toggle novo não pode existir só na tela.
 */
const ATTACHMENT_TOGGLES: Array<{
  key: AttachmentSettingField
  label: string
  hint: string
}> = [
  {
    key: 'tasksAllowed',
    label: 'Anexos em tarefas',
    hint: 'Arquivo ou link em tarefa. Desligado: ninguém mais anexa nem abre o que já foi enviado.',
  },
  {
    key: 'chestAllowed',
    label: 'Anexos no baú',
    hint: 'Como o arquivo é obrigatório no item, desligar pausa o baú: os itens ficam listados, mas sem poder abrir nem receber material novo.',
  },
  {
    key: 'htmlWarning',
    label: 'Aviso antes de abrir uma página',
    hint: 'Tela que explica ao dependente que o material veio de fora e que ele não deve digitar a senha ali. Desligado, ele abre direto o anexo — que continua protegido pelo navegador do app.',
  },
]

function Toggle({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => {
        if (disabled) return
        onChange(!checked)
      }}
      className={cn(
        'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:ring-offset-2 active:scale-95',
        checked ? 'bg-blue-600' : 'bg-slate-300'
      )}
    >
      <span
        className={cn(
          'inline-block size-5 translate-x-0.5 transform rounded-full bg-white shadow transition-transform',
          checked && 'translate-x-[22px]'
        )}
      />
    </button>
  )
}

function Field({
  label,
  value,
  onChange,
  min,
  max,
  step = 1,
  suffix,
  hint,
}: {
  label: string
  value: number
  onChange: (value: number) => void
  min?: number
  max?: number
  step?: number
  suffix?: string
  hint?: string
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-slate-700">
        {label}
        {suffix ? (
          <span className="ml-1 text-xs font-normal text-slate-400">
            {suffix}
          </span>
        ) : null}
      </span>
      <Input
        type="number"
        inputMode="decimal"
        min={min}
        max={max}
        step={step}
        value={Number.isNaN(value) ? '' : value}
        onChange={(event) => onChange(event.target.valueAsNumber)}
        className="min-h-10 text-sm"
      />
      {hint ? <p className="text-xs text-slate-500">{hint}</p> : null}
    </div>
  )
}

/** Altura de uma opção do dropdown de fuso (2 linhas + padding). */
const TZ_OPTION_HEIGHT = 56
/**
 * Quantos itens a lista mostra. A altura é expressa em **número de itens**, não
 * em pixel solto: 5 × 56px = 280px. Com um `max-h` fixo a contagem mudava
 * conforme a fonte que o navegador aplica (apareciam 3 em telas com fonte
 * maior), porque a altura real do item varia.
 */
const TZ_VISIBLE_ITEMS = 5
const TZ_LIST_HEIGHT = TZ_OPTION_HEIGHT * TZ_VISIBLE_ITEMS
/** Folga entre o gatilho e a lista, e para as bordas da tela. */
const TZ_GAP = 4
const TZ_VIEWPORT_MARGIN = 8

type DropdownPosition = {
  left: number
  width: number
  maxHeight: number
  /** Ancoragem pela borda superior (abre para baixo)… */
  top?: number
  /** …ou pela inferior (abre para cima). Com `fixed`, `top` sozinho cresce para
   *  baixo; para subir de verdade é `bottom` que precisa ser ancorado. */
  bottom?: number
}

/**
 * Seletor de fuso horário como lista **rolável** (não `<select>` nativo): são 19
 * fusos e a lista precisa mostrar a diferença de cada um em relação ao UTC —
 * o nome da cidade sozinho não diz isso, e é justamente o offset que torna a
 * escolha visível.
 *
 * **A lista é renderizada em portal (`document.body`) com `position: fixed`**, e
 * não dentro do card. Dois motivos:
 * - a primitiva `Card` tem `overflow-hidden` (para o raio dos cantos e a imagem
 *   de topo), então uma lista `absolute` dentro dela era **recortada** pelos
 *   limites do card — nem abrir para cima resolveria;
 * - being aninhada, ela também era limitada pelo fim da página.
 *
 * O posicionamento é calculado na abertura: a lista abre **para baixo** quando
 * há espaço e **para cima** quando não há (trocando de lado conforme o espaço
 * real disponível), e a altura máxima é limitada ao espaço que sobrou — assim
 * nunca invade a barra de navegação inferior.
 *
 * Os offsets chegam prontos por prop (calculados no servidor — ver
 * `houseTimezoneOptions`), então nada aqui depende de `Intl` no client.
 */
function TimezoneSelect({
  value,
  options,
  onChange,
}: {
  value: string
  options: HouseTimezoneOption[]
  onChange: (value: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<DropdownPosition | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const listboxId = useId()

  useKeyAction('Escape', () => setOpen(false), { enabled: open })

  // Fuso gravado fora da lista (ex.: casa migrada de outra configuração) continua
  // selecionável em vez de o seletor "pular" para o primeiro item.
  const allOptions = options.some((option) => option.value === value)
    ? options
    : [{ value, label: value, offset: '' }, ...options]

  useEffect(() => {
    if (!open) return

    function place() {
      const trigger = triggerRef.current
      if (!trigger) return

      const rect = trigger.getBoundingClientRect()
      const viewportHeight = window.innerHeight
      const spaceBelow = viewportHeight - rect.bottom - TZ_GAP - TZ_VIEWPORT_MARGIN
      const spaceAbove = rect.top - TZ_GAP - TZ_VIEWPORT_MARGIN

      // Abre para baixo se couber a lista inteira; senão para cima, desde que
      // haja mais espaço acima. Com pouco dos dois lados, ainda assim escolhe o
      // maior e limita a altura ao que sobra (a lista rola).
      const openUp = spaceBelow < TZ_LIST_HEIGHT && spaceAbove > spaceBelow
      const available = Math.max(spaceBelow, spaceAbove)

      setPosition(
        openUp
          ? {
            left: rect.left,
            width: rect.width,
            maxHeight: Math.max(available, TZ_OPTION_HEIGHT),
            bottom: window.innerHeight - rect.top + TZ_GAP,
          }
          : {
            left: rect.left,
            width: rect.width,
            maxHeight: Math.max(available, TZ_OPTION_HEIGHT),
            top: rect.bottom + TZ_GAP,
          }
      )
    }

    function onPointerDown(event: MouseEvent) {
      const target = event.target as Node
      // Fora do gatilho E fora da lista (que está no portal) = clique fora.
      if (
        !triggerRef.current?.contains(target) &&
        !listRef.current?.contains(target)
      ) {
        setOpen(false)
      }
    }
    place()
    document.addEventListener('mousedown', onPointerDown)
    // Reposiciona enquanto aberto: a página pode rolar (o trigger se move) e a
    // janela pode ser redimensionada.
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)

    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [open])

  const selected = allOptions.find((option) => option.value === value)

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        onClick={() => setOpen((prev) => !prev)}
        className="flex min-h-12 w-full items-center justify-between gap-2 rounded-xl border border-input bg-white px-3 py-2 text-left text-base transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm"
      >
        <span className="flex min-w-0 flex-col">
          <span className="truncate">{selected?.label ?? value}</span>
          {selected?.offset ? (
            <span className="text-xs text-slate-500">{selected.offset}</span>
          ) : null}
        </span>
        <ChevronDown
          className={cn(
            'size-4 shrink-0 text-slate-400 transition-transform',
            open && 'rotate-180'
          )}
        />
      </button>

      {open && position
        ? createPortal(
          <ul
            ref={listRef}
            id={listboxId}
            role="listbox"
            style={{
              top: position.top,
              bottom: position.bottom,
              left: position.left,
              width: position.width,
              maxHeight: position.maxHeight,
            }}
            className="fixed z-50 overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white py-1 shadow-lg"
          >
            {allOptions.map((option) => (
              <li key={option.value}>
                <button
                  type="button"
                  role="option"
                  aria-selected={option.value === value}
                  onClick={() => {
                    onChange(option.value)
                    setOpen(false)
                  }}
                  className={cn(
                    'flex min-h-14 w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-slate-50',
                    option.value === value && 'bg-slate-50 font-medium'
                  )}
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate">{option.label}</span>
                    {option.offset ? (
                      <span className="text-xs text-slate-500">
                        {option.offset}
                      </span>
                    ) : null}
                  </span>
                  {option.value === value ? (
                    <Check className="size-4 shrink-0 text-blue-600" />
                  ) : null}
                </button>
              </li>
            ))}
          </ul>,
          document.body
        )
        : null}
    </div>
  )
}

export function SettingsAdmin({
  rewardPricing,
  quickMessage,
  taskSla,
  extensionRules,
  notificationRetention,
  notificationMute,
  taskDecay,
  taskRules,
  attachmentBudgetProp,
  attachmentUsageBytes,
  houseTimezone,
  houseTimezoneOffset,
  timezoneOptions,
  textLimits,
  attachmentSettings,
  comunicadoConfirmation: comunicadoConfirmationProp,
}: SettingsAdminProps) {
  const { houseId } = useAppSession()
  const router = useRouter()
  const invalidateSettings = useInvalidateSettings()
  const invalidateRewards = useInvalidateRewards()

  const [pricing, setPricing] = useState<RewardPricingSettings>(rewardPricing)
  const [pricingError, setPricingError] = useState<string | null>(null)
  const [pricingSuccess, setPricingSuccess] = useState<string | null>(null)

  const [quick, setQuick] = useState<QuickMessageSettings>(quickMessage)
  const [quickError, setQuickError] = useState<string | null>(null)
  const [quickSuccess, setQuickSuccess] = useState<string | null>(null)

  const [sla, setSla] = useState<TaskSlaSettings>(taskSla)
  const [slaError, setSlaError] = useState<string | null>(null)
  const [slaSuccess, setSlaSuccess] = useState<string | null>(null)

  const [extensions, setExtensions] =
    useState<ExtensionRulesSettings>(extensionRules)
  const [extensionsError, setExtensionsError] = useState<string | null>(null)
  const [extensionsSuccess, setExtensionsSuccess] = useState<string | null>(null)

  const [retention, setRetention] =
    useState<NotificationRetentionSettings>(notificationRetention)
  const [retentionError, setRetentionError] = useState<string | null>(null)
  const [retentionSuccess, setRetentionSuccess] = useState<string | null>(null)

  const [decay, setDecay] = useState<TaskDecaySettings>(taskDecay)
  const [decayError, setDecayError] = useState<string | null>(null)
  const [decaySuccess, setDecaySuccess] = useState<string | null>(null)

  const [mute, setMute] = useState<NotificationMuteSettings>(notificationMute)

  const [rules, setRules] = useState<TaskRulesSettings>(taskRules)
  const [rulesError, setRulesError] = useState<string | null>(null)
  const [rulesSuccess, setRulesSuccess] = useState<string | null>(null)
  const [attachmentBudget, setAttachmentBudget] =
    useState<AttachmentBudgetSettings>(attachmentBudgetProp)
  const [budgetError, setBudgetError] = useState<string | null>(null)
  const [budgetSuccess, setBudgetSuccess] = useState<string | null>(null)

  // Aviso de proximidade do limite de anexos (ADR-0027): 80% é o gatilho — o ADMIN
  // precisa ver o número **antes** de bater no teto, não só quando já bateu. Os
  // bytes vêm do servidor e o predicado é o mesmo da barreira, então o tom
  // daqui não pode divergir da recusa no `createTask`/`createChestItem`.
  const budget = attachmentBudgetState(attachmentUsageBytes, attachmentBudget.maxMb)

  const [timezone, setTimezone] = useState<string>(houseTimezone.timezone)
  const [timezoneError, setTimezoneError] = useState<string | null>(null)
  const [timezoneSuccess, setTimezoneSuccess] = useState<string | null>(null)

  const [limits, setLimits] = useState<TextLimitsSettings>(textLimits)
  const [limitsError, setLimitsError] = useState<string | null>(null)
  const [limitsSuccess, setLimitsSuccess] = useState<string | null>(null)

  /**
   * Anexos (ADR-0026): os 3 toggles + o PIN do sistema, num card só.
   *
   * O PIN **não** vai para o estado React (ADR-0003) — o input é não controlado e
   * o valor é lido do `FormData` do card no submit, como o PIN da casa em
   * `houses-manager.tsx`. O `formRef` existe para zerar o campo depois de salvar
   * (`reset()`), então o PIN não fica na tela depois do uso.
   */
  const [attachments, setAttachments] = useState<AttachmentSettings>(attachmentSettings)
  const [attachmentsError, setAttachmentsError] = useState<string | null>(null)
  const [attachmentsSuccess, setAttachmentsSuccess] = useState<string | null>(null)
  const attachmentsFormRef = useRef<HTMLFormElement>(null)

  const [comunicadoConfirmation, setComunicadoConfirmation] =
    useState<ComunicadoConfirmationSettings>(comunicadoConfirmationProp)
  const [comunicadoConfirmationError, setComunicadoConfirmationError] = useState<string | null>(null)
  const [comunicadoConfirmationSuccess, setComunicadoConfirmationSuccess] = useState<string | null>(null)

  /**
   * Salvar é **por card**, com flag própria (AGENTS.md §3):
   *
   * - `startTransition(async …)` nunca marca `isPending` (o React não rastreia a
   *   Promise do callback), então o `pending` era código morto e o botão ficava
   *   sem feedback durante toda a gravação;
   * - um flag global travaria os 8 botões ao salvar um deles, e o erro de um
   *   card apareceria no feedback de outro;
   * - sem `try/catch/finally`, uma falha de rede deixava o botão travado sem
   *   volta — o `finally` destrava sempre.
   */
  type SaveKey =
    | 'pricing'
    | 'quick'
    | 'sla'
    | 'extensions'
    | 'retention'
    | 'decay'
    | 'rules'
    | 'attachmentBudget'
    | 'timezone'
    | 'limits'
    | 'attachments'
    | 'comunicadoConfirmation'

  const [saving, setSaving] = useState<SaveKey[]>([])
  const isSaving = (key: SaveKey) => saving.includes(key)

  /**
   * Coração dos 9 botões: limpa o feedback do card, grava, e devolve o mesmo
   * erro/sucesso que cada handler repetia (mais o caminho de rede, que não
   * existia). `run` recebe a gravação para que o card "Notificações", que grava
   * DUAS chaves, possa encadear as duas dentro do mesmo bloqueio.
   */
  async function runSave(
    key: SaveKey,
    run: () => Promise<ActionResult>,
    setError: (value: string | null) => void,
    setSuccess: (value: string | null) => void,
    /** Form a resetar depois de salvar (o card de anexos, que tem o campo do PIN). */
    resetForm?: HTMLFormElement | null,
    /** Efeito extra após salvar (ex.: invalidar o bundle de recompensas). */
    onSaved?: () => void
  ) {
    setError(null)
    setSuccess(null)
    savingRef.current = true
    setSaving((prev) => [...prev, key])
    try {
      const result = await run()
      if (!result.ok) {
        setError(result.error)
        toast.error(result.error)
        return
      }
      const message = result.message ?? 'Configurações salvas.'
      setSuccess(message)
      toast.success(message)
      // O PIN do sistema é descartado assim que a gravação passa — ele não fica
      // preenchido no campo para o próximo clique (nem no estado do React).
      resetForm?.reset()
      void invalidateSettings(houseId)
      onSaved?.()
    } catch {
      const message = 'Falha de rede ao salvar. Tente de novo.'
      setError(message)
      toast.error(message)
    } finally {
      savingRef.current = saving.filter((item) => item !== key).length > 0
      setSaving((prev) => prev.filter((item) => item !== key))
      const queued = queuedNavigationRef.current
      if (queued && !savingRef.current) {
        queuedNavigationRef.current = null
        router.push(queued)
      }
    }
  }

  function savePricing() {
    void runSave(
      'pricing',
      () => updateHouseSettings('reward_pricing', { ...pricing }),
      setPricingError,
      setPricingSuccess,
      null,
      // O empréstimo (toggle/juros) também vive no bundle de recompensas.
      () => {
        if (houseId) invalidateRewards(houseId)
      }
    )
  }

  function saveQuick() {
    void runSave(
      'quick',
      () => updateHouseSettings('quick_message', { ...quick }),
      setQuickError,
      setQuickSuccess
    )
  }

  function saveSla() {
    void runSave(
      'sla',
      () => updateHouseSettings('task_sla', { ...sla }),
      setSlaError,
      setSlaSuccess
    )
  }

  function saveExtensions() {
    void runSave(
      'extensions',
      () => updateHouseSettings('extension_rules', { ...extensions }),
      setExtensionsError,
      setExtensionsSuccess
    )
  }

  function saveRetention() {
    void runSave(
      'retention',
      async () => {
        // Retenção e silenciamento moram no mesmo card "Notificações": as duas
        // chaves são gravadas juntas (uma mensagem de erro vem da 2ª se falhar).
        const result = await updateHouseSettings('notification_retention', {
          ...retention,
        })
        if (!result.ok) return result
        return updateHouseSettings('notification_mute', { ...mute })
      },
      setRetentionError,
      setRetentionSuccess
    )
  }

  function saveDecay() {
    void runSave(
      'decay',
      () => updateHouseSettings('task_decay', { ...decay }),
      setDecayError,
      setDecaySuccess
    )
  }

  function saveRules() {
    void runSave(
      'rules',
      () => updateHouseSettings('task_rules', { ...rules }),
      setRulesError,
      setRulesSuccess
    )
  }

  function saveAttachmentBudget() {
    void runSave(
      'attachmentBudget',
      () => updateHouseSettings('attachment_budget', { ...attachmentBudget }),
      setBudgetError,
      setBudgetSuccess
    )
  }

  /**
   * Anexos: o PIN do sistema sai do `FormData` **aqui**, no submit, e é
   * descartado em seguida — nunca entra em `useState` (ADR-0003). Depois de
   * salvar, o form é resetado para o PIN não ficar preenchido na tela.
   */
  function saveAttachments(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const masterPin = String(new FormData(form).get('masterPin') ?? '')

    void runSave(
      'attachments',
      () => updateAttachmentSettings({ ...attachments }, masterPin),
      setAttachmentsError,
      setAttachmentsSuccess,
      form
    )
  }

  function saveTimezone() {
    void runSave(
      'timezone',
      () => updateHouseSettings('house_timezone', { timezone }),
      setTimezoneError,
      setTimezoneSuccess
    )
  }

  function saveLimits() {
    void runSave(
      'limits',
      () => updateHouseSettings('text_limits', { ...limits }),
      setLimitsError,
      setLimitsSuccess
    )
  }

  function saveComunicadoConfirmation() {
    void runSave(
      'comunicadoConfirmation',
      () => updateHouseSettings('comunicado_confirmation', { ...comunicadoConfirmation }),
      setComunicadoConfirmationError,
      setComunicadoConfirmationSuccess
    )
  }
  const dirty = useMemo(
    () => ({
      pricing: JSON.stringify(pricing) !== JSON.stringify(rewardPricing),
      quick: JSON.stringify(quick) !== JSON.stringify(quickMessage),
      sla: JSON.stringify(sla) !== JSON.stringify(taskSla),
      extensions: JSON.stringify(extensions) !== JSON.stringify(extensionRules),
      retention:
        JSON.stringify(retention) !== JSON.stringify(notificationRetention) ||
        JSON.stringify(mute) !== JSON.stringify(notificationMute),
      decay: JSON.stringify(decay) !== JSON.stringify(taskDecay),
      rules: JSON.stringify(rules) !== JSON.stringify(taskRules),
      attachmentBudget:
        JSON.stringify(attachmentBudget) !==
        JSON.stringify(attachmentBudgetProp),
      attachments: JSON.stringify(attachments) !== JSON.stringify(attachmentSettings),
      timezone: timezone !== houseTimezone.timezone,
      limits: JSON.stringify(limits) !== JSON.stringify(textLimits),
      comunicadoConfirmation:
        JSON.stringify(comunicadoConfirmation) !== JSON.stringify(comunicadoConfirmationProp),
    }),
    [
      pricing,
      rewardPricing,
      quick,
      quickMessage,
      sla,
      taskSla,
      extensions,
      extensionRules,
      retention,
      notificationRetention,
      mute,
      notificationMute,
      decay,
      taskDecay,
      rules,
      taskRules,
      attachmentBudget,
      attachmentBudgetProp,
      attachments,
      attachmentSettings,
      timezone,
      houseTimezone.timezone,
      limits,
      textLimits,
      comunicadoConfirmation,
      comunicadoConfirmationProp,
    ]
  )

  const pendingCards = useMemo(
    () =>
      (Object.keys(dirty) as Array<keyof typeof dirty>).filter(
        (key) => dirty[key]
      ),
    [dirty]
  )

  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({})
  const pendingCardsRef = useRef<string[]>([])
  useEffect(() => {
    pendingCardsRef.current = pendingCards
  }, [pendingCards])

  const [showLeaveWarning, setShowLeaveWarning] = useState(false)
  const [pendingNavigation, setPendingNavigation] = useState<string | null>(null)
  const savingRef = useRef<boolean>(false)
  const queuedNavigationRef = useRef<string | null>(null)
  useEffect(() => {
    savingRef.current = saving.length > 0
  }, [saving])

  useEffect(() => {
    function handleBeforeUnload(event: BeforeUnloadEvent) {
      if (pendingCardsRef.current.length === 0 && !savingRef.current) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [])

  useEffect(() => {
    const navigation = (window as Window & {
      navigation?: {
        addEventListener: (
          type: string,
          listener: (event: { canIntercept?: boolean; preventDefault: () => void }) => void
        ) => void
        removeEventListener: (
          type: string,
          listener: (event: { canIntercept?: boolean; preventDefault: () => void }) => void
        ) => void
      }
    }).navigation
    if (!navigation?.addEventListener) return
    function handleNavigate(event: { canIntercept?: boolean; preventDefault: () => void; destination?: { url?: string } }) {
      if (savingRef.current) {
        if (event.canIntercept) {
          event.preventDefault()
          if (event.destination?.url) queuedNavigationRef.current = event.destination.url
        }
        return
      }
      if (pendingCardsRef.current.length === 0) return
      if (event.canIntercept) {
        event.preventDefault()
        const destinationUrl = event.destination?.url
        setTimeout(() => {
          if (destinationUrl) setPendingNavigation(destinationUrl)
          setShowLeaveWarning(true)
        }, 0)
      }
    }
    navigation.addEventListener('navigate', handleNavigate)
    return () => navigation.removeEventListener('navigate', handleNavigate)
  }, [])

  useEffect(() => {
    function handleClick(event: MouseEvent) {
      if (savingRef.current) {
        const target = (event.target as HTMLElement | null)?.closest('a')
        if (target) {
          const href = target.getAttribute('href')
          if (href && !href.startsWith('#') && !href.startsWith('mailto:')) {
            try {
              const url = new URL(href, window.location.href)
              if (url.origin === window.location.origin && url.pathname !== window.location.pathname) {
                event.preventDefault()
                event.stopPropagation()
                queuedNavigationRef.current = url.href
              }
            } catch {
              // ignore
            }
          }
        }
        return
      }
      if (pendingCardsRef.current.length === 0) return
      const target = (event.target as HTMLElement | null)?.closest('a')
      if (!target) return
      const href = target.getAttribute('href')
      if (!href || href.startsWith('#') || href.startsWith('mailto:')) return
      let url: URL
      try {
        url = new URL(href, window.location.href)
      } catch {
        return
      }
      if (url.origin !== window.location.origin) return
      if (url.pathname === window.location.pathname) return
      event.preventDefault()
      event.stopPropagation()
      setPendingNavigation(url.href)
      setShowLeaveWarning(true)
    }
    document.addEventListener('click', handleClick, true)
    return () => document.removeEventListener('click', handleClick, true)
  }, [])

  function focusFirstPendingCard() {
    const first = pendingCardsRef.current[0]
    if (!first) return
    const node = cardRefs.current[first]
    node?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    node?.focus()
  }

  return (
    <div className="flex flex-col gap-6">
      <header className="rounded-3xl bg-gradient-to-r from-blue-600 to-indigo-600 p-6 text-white shadow-lg shadow-blue-500/25">
        <h1 className="text-2xl font-bold tracking-tight">Configurações</h1>
        <p className="mt-1 text-sm text-white/85">
          Ajuste a economia de pontos, a mensagem rápida, os prazos de tarefas,
          o decaimento de pontos e a retenção de notificações da casa.
        </p>
      </header>

      <div className={saving.length > 0 ? 'pointer-events-none opacity-60 transition-opacity' : ''}>
      <CardColumns className="gap-x-6 lg:columns-2 [&>*]:mb-6">
        <Card
          ref={(node) => {
            cardRefs.current.pricing = node
          }}
          className={cn(dirty.pricing && 'border-amber-400 bg-amber-50')}
        >
          <CardHeader>
            <CardAction>
              <span className="flex size-11 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
                <Coins className="size-5" />
              </span>
            </CardAction>
            <CardTitle>Economia de pontos</CardTitle>
            <CardDescription>
              Encarecimento automático do custo das recompensas a cada resgate
              aprovado.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="flex min-w-0 flex-col">
                <span className="text-sm font-semibold text-slate-700">
                  Aumento automático de custo
                </span>
                <span className="text-xs text-slate-500">
                  Aplicado sobre o custo atual da recompensa a cada aprovação de
                  resgate.
                </span>
              </div>
              <Toggle
                checked={pricing.enabled}
                onChange={(enabled) =>
                  setPricing((prev) => ({ ...prev, enabled }))
                }
                label="Aumento automático de custo"
              />
            </div>

            <div
              className={cn(
                'grid gap-4 sm:grid-cols-2',
                !pricing.enabled && 'pointer-events-none opacity-40'
              )}
            >
              <Field
                label="Recompensas de até"
                suffix="pontos não encarecem"
                value={pricing.noIncreaseMax}
                onChange={(noIncreaseMax) =>
                  setPricing((prev) => ({ ...prev, noIncreaseMax }))
                }
                min={0}
              />
              <Field
                label="Faixa menor termina em"
                suffix="pontos"
                value={pricing.midMax}
                onChange={(midMax) => setPricing((prev) => ({ ...prev, midMax }))}
                min={0}
              />
              <Field
                label="Taxa da faixa menor"
                value={pricing.midRate * 100}
                onChange={(rate) =>
                  setPricing((prev) => ({ ...prev, midRate: rate / 100 }))
                }
                min={0}
                max={100}
                step={0.5}
                suffix="%"
              />
              <Field
                label="Taxa da faixa maior"
                value={pricing.highRate * 100}
                onChange={(rate) =>
                  setPricing((prev) => ({ ...prev, highRate: rate / 100 }))
                }
                min={0}
                max={100}
                step={0.5}
                suffix="%"
              />
              <Field
                label="Aumento mínimo"
                value={pricing.minBump}
                onChange={(minBump) =>
                  setPricing((prev) => ({ ...prev, minBump }))
                }
                min={1}
                suffix="pontos"
                hint="Garante que uma recompensa na faixa encarecida nunca fique parada no mesmo preço."
              />
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 flex-col">
                  <span className="text-sm font-semibold text-slate-700">
                    Juros do empréstimo
                  </span>
                  <span className="text-xs text-slate-500">
                    Percentual mínimo cobrado sobre o valor emprestado. O dependente
                    recebe o valor e paga valor + juros.
                  </span>
                </div>
                <Toggle
                  checked={pricing.loanEnabled}
                  onChange={(loanEnabled) =>
                    setPricing((prev) => ({ ...prev, loanEnabled }))
                  }
                  label="Ativar empréstimos de pontos"
                />
              </div>
              <div
                className={cn(
                  'mt-3 grid gap-4 sm:grid-cols-2',
                  !pricing.loanEnabled && 'pointer-events-none opacity-40'
                )}
              >
                <Field
                  label="Juros mínimo"
                  value={pricing.loanMinInterestRate}
                  onChange={(loanMinInterestRate) =>
                    setPricing((prev) => ({ ...prev, loanMinInterestRate }))
                  }
                  min={5}
                  step={1}
                  suffix="% do valor"
                  hint="Ajustado automaticamente: nunca abaixo de 5%."
                />
              </div>
              {!pricing.loanEnabled ? (
                <p className="mt-2 text-xs font-medium text-amber-700">
                  Desativado: recompensas de empréstimo ficam inativas, novos
                  pedidos são rejeitados e não é possível criar/editar esse tipo.
                  Empréstimos em andamento continuam sendo amortizados.
                </p>
              ) : null}
            </div>

            {pricingError ? (
              <p role="alert" className="text-sm text-red-600">
                {pricingError}
              </p>
            ) : null}
            {pricingSuccess ? (
              <p role="status" className="text-sm text-emerald-700">
                {pricingSuccess}
              </p>
            ) : null}

            <div className="flex justify-end">
              <Button
                type="button"
                size="sm"
                onClick={() => void savePricing()}
                disabled={isSaving('pricing') || !dirty.pricing}
              >
                <Save className="size-4" />
                {isSaving('pricing') ? 'Salvando…' : 'Salvar economia de pontos'}
              </Button>
            </div>
            {dirty.pricing ? (
              <p className="text-sm font-medium text-amber-700">
                Alterações não salvas
              </p>
            ) : null}
          </CardContent>
        </Card>

        <Card
          ref={(node) => {
            cardRefs.current.quick = node
          }}
          className={cn(dirty.quick && 'border-amber-400 bg-amber-50')}
        >
          <CardHeader>
            <CardAction>
              <span className="flex size-11 items-center justify-center rounded-xl bg-violet-100 text-violet-700">
                <MessageSquare className="size-5" />
              </span>
            </CardAction>
            <CardTitle>Mensagem rápida</CardTitle>
            <CardDescription>
              Limites da mensagem rápida que o dependente envia aos tutores pelo
              sino.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <Field
                label="Máximo de caracteres"
                value={quick.maxChars}
                onChange={(maxChars) =>
                  setQuick((prev) => ({ ...prev, maxChars }))
                }
                min={1}
                max={2000}
              />
              <Field
                label="Tamanho máximo da imagem"
                value={quick.maxImageMb}
                onChange={(maxImageMb) =>
                  setQuick((prev) => ({ ...prev, maxImageMb }))
                }
                min={1}
                max={50}
                suffix="MB"
              />
              <Field
                label="Mensagens acumuladas"
                value={quick.capacity}
                onChange={(capacity) =>
                  setQuick((prev) => ({ ...prev, capacity }))
                }
                min={1}
                max={50}
                hint="Depois desse número de mensagens próprias não lidas, o envio fica bloqueado até que algum tutor abra (e a mais antiga seja apagada)."
              />
              <Field
                label="Expira após leitura"
                value={quick.readRetentionDays}
                onChange={(readRetentionDays) =>
                  setQuick((prev) => ({ ...prev, readRetentionDays }))
                }
                min={1}
                max={365}
                suffix="dias"
                hint="Se ao menos um tutor abrir a mensagem, ela é apagada para todos (adm e dependente) após este prazo. Mensagens nunca lidas ficam armazenadas."
              />
            </div>

            {quickError ? (
              <p role="alert" className="text-sm text-red-600">
                {quickError}
              </p>
            ) : null}
            {quickSuccess ? (
              <p role="status" className="text-sm text-emerald-700">
                {quickSuccess}
              </p>
            ) : null}

            <div className="flex justify-end">
              <Button
                type="button"
                size="sm"
                onClick={() => void saveQuick()}
                disabled={isSaving('quick') || !dirty.quick}
              >
                <Save className="size-4" />
                {isSaving('quick') ? 'Salvando…' : 'Salvar mensagem rápida'}
              </Button>
            </div>
            {dirty.quick ? (
              <p className="text-sm font-medium text-amber-700">
                Alterações não salvas
              </p>
            ) : null}
          </CardContent>
        </Card>

        <Card
          ref={(node) => {
            cardRefs.current.sla = node
          }}
          className={cn(dirty.sla && 'border-amber-400 bg-amber-50')}
        >
          <CardHeader>
            <CardAction>
              <span className="flex size-11 items-center justify-center rounded-xl bg-sky-100 text-sky-700">
                <CalendarClock className="size-5" />
              </span>
            </CardAction>
            <CardTitle>Prazos de tarefas</CardTitle>
            <CardDescription>
              Prazo padrão ao criar/restaurar tarefas e quanto tempo antes do
              prazo acende o chip &quot;Prazo próximo&quot; (SLA).
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label="Prazo padrão de criação/restauro"
                value={sla.defaultDueDays}
                onChange={(defaultDueDays) =>
                  setSla((prev) => ({ ...prev, defaultDueDays }))
                }
                min={0}
                step={1}
                suffix="dias"
                hint="Dias a partir de agora preenchidos no campo de data ao criar uma tarefa e aplicados ao restaurar uma aprovada. 0 = sem prazo padrão."
              />
              <Field
                label="'Prazo próximo' faltando"
                value={sla.dueSoonHours}
                onChange={(dueSoonHours) =>
                  setSla((prev) => ({
                    ...prev,
                    dueSoonHours: Math.round(dueSoonHours),
                  }))
                }
                min={0}
                max={8760}
                step={1}
                suffix="h"
                hint="Quando faltam menos que essa quantidade de horas para o prazo, o chip âmbar avisa (independe da duração total). 0 desliga o aviso."
              />
            </div>

            {slaError ? (
              <p role="alert" className="text-sm text-red-600">
                {slaError}
              </p>
            ) : null}
            {slaSuccess ? (
              <p role="status" className="text-sm text-emerald-700">
                {slaSuccess}
              </p>
            ) : null}

            <div className="flex justify-end">
              <Button
                type="button"
                size="sm"
                onClick={() => void saveSla()}
                disabled={isSaving('sla') || !dirty.sla}
              >
                <Save className="size-4" />
                {isSaving('sla') ? 'Salvando…' : 'Salvar prazos'}
              </Button>
            </div>
            {dirty.sla ? (
              <p className="text-sm font-medium text-amber-700">
                Alterações não salvas
              </p>
            ) : null}
          </CardContent>
        </Card>

        <Card
          ref={(node) => {
            cardRefs.current.extensions = node
          }}
          className={cn(dirty.extensions && 'border-amber-400 bg-amber-50')}
        >
          <CardHeader>
            <CardAction>
              <span className="flex size-11 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
                <Clock3 className="size-5" />
              </span>
            </CardAction>
            <CardTitle>Adiamento de tarefas</CardTitle>
            <CardDescription>
              Dias oferecidos nos botões de aprovação de pedidos de adiamento (o
              dependente sempre pede; o ADMIN escolhe os dias) e quantas vezes o
              prazo da mesma tarefa pode ser esticado.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="grid gap-4 sm:max-w-xs">
              <Field
                label="Máximo de adiamentos"
                value={extensions.maxExtensions}
                onChange={(maxExtensions) =>
                  setExtensions((prev) => ({ ...prev, maxExtensions }))
                }
                min={0}
                max={99}
                step={1}
                suffix="por tarefa"
                hint="0 = ilimitado. O contador soma quando você APROVA um adiamento; recusar não gasta, e editar o prazo direto no card também não."
              />
            </div>

            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium text-slate-700">
                Opções de dias
                <span className="ml-1 text-xs font-normal text-slate-400">
                  (de 1 a 5)
                </span>
              </span>
              {extensions.dayOptions.map((days, index) => (
                <div key={index} className="flex items-center gap-2">
                  <Input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={90}
                    step={1}
                    value={Number.isNaN(days) ? '' : days}
                    onChange={(event) => {
                      const value = event.target.valueAsNumber
                      setExtensions((prev) => {
                        const next = [...prev.dayOptions]
                        next[index] = Number.isNaN(value) ? NaN : value
                        return { ...prev, dayOptions: next }
                      })
                    }}
                    className="min-h-10 w-24 text-sm"
                  />
                  <span className="text-sm text-slate-500">
                    {days === 1 ? 'dia' : 'dias'}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-9 px-2 text-red-600"
                    aria-label={`Remover opção ${index + 1}`}
                    disabled={extensions.dayOptions.length <= 1}
                    onClick={() =>
                      setExtensions((prev) => ({
                        ...prev,
                        dayOptions: prev.dayOptions.filter(
                          (_, i) => i !== index
                        ),
                      }))
                    }
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </div>
              ))}
              <p className="text-xs text-slate-500">
                Cada opção vira um botão &quot;Aprovar (+N dias)&quot; no card da tarefa.
              </p>
              <div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-9"
                  disabled={extensions.dayOptions.length >= 5}
                  onClick={() =>
                    setExtensions((prev) => ({
                      ...prev,
                      dayOptions: [...prev.dayOptions, 1],
                    }))
                  }
                >
                  <Plus className="size-4" />
                  Adicionar opção
                </Button>
              </div>
            </div>

            {extensionsError ? (
              <p role="alert" className="text-sm text-red-600">
                {extensionsError}
              </p>
            ) : null}
            {extensionsSuccess ? (
              <p role="status" className="text-sm text-emerald-700">
                {extensionsSuccess}
              </p>
            ) : null}

            <div className="flex justify-end">
              <Button
                type="button"
                size="sm"
                onClick={() => void saveExtensions()}
                disabled={isSaving('extensions') || !dirty.extensions}
              >
                <Save className="size-4" />
                {isSaving('extensions') ? 'Salvando…' : 'Salvar adiamento'}
              </Button>
            </div>
            {dirty.extensions ? (
              <p className="text-sm font-medium text-amber-700">
                Alterações não salvas
              </p>
            ) : null}
          </CardContent>
        </Card>

        <Card
          ref={(node) => {
            cardRefs.current.retention = node
          }}
          className={cn(dirty.retention && 'border-amber-400 bg-amber-50')}
        >
          <CardHeader>
            <CardAction>
              <span className="flex size-11 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
                <BellRing className="size-5" />
              </span>
            </CardAction>
            <CardTitle>Notificações</CardTitle>
            <CardDescription>
              Silencie o que não quer receber e defina quanto tempo uma notificação
              já lida fica no sino antes de ser apagada.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <span className="text-sm font-semibold text-slate-700">
                Silenciar por categoria
              </span>
              {(
                [
                  ['tasks', 'Tarefas', 'Criação, conclusão, aprovação, adiamentos, espera e restauração.'],
                  ['rewards', 'Recompensas', 'Recompensa nova, resgates e sugestões.'],
                  ['achievements', 'Conquistas', 'Aviso de conquista desbloqueada.'],
                ] as const
              ).map(([key, label, hint]) => (
                <div
                  key={key}
                  className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3"
                >
                  <div className="flex min-w-0 flex-col">
                    <span className="text-sm font-semibold text-slate-700">
                      {label}
                    </span>
                    <span className="text-xs text-slate-500">{hint}</span>
                  </div>
                  <Toggle
                    checked={mute[key]}
                    onChange={(checked) =>
                      setMute((prev) => ({ ...prev, [key]: checked }))
                    }
                    label={`Silenciar notificações de ${label}`}
                  />
                </div>
              ))}
              <p className="text-xs text-slate-500">
                Silenciar não apaga o que já foi notificado — só impede novos avisos
                (e o push) dessa categoria. As mensagens rápidas do dependente e os
                avisos de penalização de pontos não podem ser silenciados.
              </p>
            </div>

            <div className="grid gap-4 sm:max-w-xs">
              <Field
                label="Retenção de lidas"
                value={retention.readRetentionDays}
                onChange={(readRetentionDays) =>
                  setRetention((prev) => ({ ...prev, readRetentionDays }))
                }
                min={1}
                max={365}
                step={1}
                suffix="dias"
                hint="As mensagens rápidas não seguem esse prazo — elas são apagadas pela regra própria de capacidade (2 lidas → apaga a mais antiga)."
              />
            </div>

            {retentionError ? (
              <p role="alert" className="text-sm text-red-600">
                {retentionError}
              </p>
            ) : null}
            {retentionSuccess ? (
              <p role="status" className="text-sm text-emerald-700">
                {retentionSuccess}
              </p>
            ) : null}

            <div className="flex justify-end">
              <Button
                type="button"
                size="sm"
                onClick={() => void saveRetention()}
                disabled={isSaving('retention') || !dirty.retention}
              >
                <Save className="size-4" />
                {isSaving('retention') ? 'Salvando…' : 'Salvar notificações'}
              </Button>
            </div>
            {dirty.retention ? (
              <p className="text-sm font-medium text-amber-700">
                Alterações não salvas
              </p>
            ) : null}
          </CardContent>
        </Card>

        <Card
          ref={(node) => {
            cardRefs.current.decay = node
          }}
          className={cn(dirty.decay && 'border-amber-400 bg-amber-50')}
        >
          <CardHeader>
            <CardAction>
              <span className="flex size-11 items-center justify-center rounded-xl bg-rose-100 text-rose-700">
                <Hourglass className="size-5" />
              </span>
            </CardAction>
            <CardTitle>Decaimento de pontos</CardTitle>
            <CardDescription>
              Tarefas perdem pontos com o tempo: a cada período completo desde a
              criação, o valor cai até o prazo (depois de vencida não perde mais).
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="flex min-w-0 flex-col">
                <span className="text-sm font-semibold text-slate-700">
                  Decaimento ativo
                </span>
                <span className="text-xs text-slate-500">
                  O valor exibido e creditado na aprovação já considera a perda; a
                  base salva na tarefa não muda.
                </span>
              </div>
              <Toggle
                checked={decay.enabled}
                onChange={(enabled) => setDecay((prev) => ({ ...prev, enabled }))}
                label="Decaimento de pontos"
              />
            </div>

            <div
              className={cn(
                'grid gap-4 sm:grid-cols-2',
                !decay.enabled && 'pointer-events-none opacity-40'
              )}
            >
              <Field
                label="Período"
                value={decay.periodHours}
                onChange={(periodHours) =>
                  setDecay((prev) => ({ ...prev, periodHours }))
                }
                min={1}
                max={8760}
                step={1}
                suffix="horas"
                hint="A cada período completo desde a criação a tarefa perde pontos. Janela limitada ao prazo: uma tarefa com menos de um período até o vencimento não perde nada."
              />
              <Field
                label="Pontos perdidos"
                value={decay.pointsPerPeriod}
                onChange={(pointsPerPeriod) =>
                  setDecay((prev) => ({ ...prev, pointsPerPeriod }))
                }
                min={1}
                max={1000}
                step={1}
                suffix="por período"
                hint="Descontados por período; o valor nunca fica negativo (piso em 0)."
              />
            </div>

            {decayError ? (
              <p role="alert" className="text-sm text-red-600">
                {decayError}
              </p>
            ) : null}
            {decaySuccess ? (
              <p role="status" className="text-sm text-emerald-700">
                {decaySuccess}
              </p>
            ) : null}

            <div className="flex justify-end">
              <Button
                type="button"
                size="sm"
                onClick={() => void saveDecay()}
                disabled={isSaving('decay') || !dirty.decay}
              >
                <Save className="size-4" />
                {isSaving('decay') ? 'Salvando…' : 'Salvar decaimento'}
              </Button>
            </div>
            {dirty.decay ? (
              <p className="text-sm font-medium text-amber-700">
                Alterações não salvas
              </p>
            ) : null}
          </CardContent>
        </Card>

        <Card
          ref={(node) => {
            cardRefs.current.rules = node
          }}
          className={cn(dirty.rules && 'border-amber-400 bg-amber-50')}
        >
          <CardHeader>
            <CardAction>
              <span className="flex size-11 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700">
                <ListTodo className="size-5" />
              </span>
            </CardAction>
            <CardTitle>Limites de tarefas</CardTitle>
            <CardDescription>
              Rede de segurança contra erro de digitação e contra a lista do
              dependente crescer sem limite. Zero desliga cada limite.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label="Teto de pontos"
                value={rules.maxPointsPerTask}
                onChange={(maxPointsPerTask) =>
                  setRules((prev) => ({ ...prev, maxPointsPerTask }))
                }
                min={0}
                max={1_000_000}
                step={1}
                suffix="por tarefa"
                hint="0 = sem teto. Acima disso o servidor recusa a tarefa — evita que um zero a mais vire uma fortuna de pontos."
              />
              <Field
                label="Tarefas ativas"
                value={rules.maxActiveTasks}
                onChange={(maxActiveTasks) =>
                  setRules((prev) => ({ ...prev, maxActiveTasks }))
                }
                min={0}
                max={999}
                step={1}
                suffix="por dependente"
                hint="0 = sem limite. Conta pendentes, em andamento e não entregues; tarefa em espera não conta (o dependente não a vê)."
              />
            </div>

            {rulesError ? (
              <p role="alert" className="text-sm text-red-600">
                {rulesError}
              </p>
            ) : null}
            {rulesSuccess ? (
              <p role="status" className="text-sm text-emerald-700">
                {rulesSuccess}
              </p>
            ) : null}

            <div className="flex justify-end">
              <Button
                type="button"
                size="sm"
                onClick={() => void saveRules()}
                disabled={isSaving('rules') || !dirty.rules}
              >
                <Save className="size-4" />
                {isSaving('rules') ? 'Salvando…' : 'Salvar limites'}
              </Button>
            </div>
            {dirty.rules ? (
              <p className="text-sm font-medium text-amber-700">
                Alterações não salvas
              </p>
            ) : null}
          </CardContent>
        </Card>

        {/* Orçamento de anexos (ADR-0027) — **por peso**, e da casa inteira. O
            card anterior ("Limite do baú", 50 itens) virou este: o que acaba com
            o bucket é volume, e anexo existe em tarefa e no baú. */}
        <Card
          ref={(node) => {
            cardRefs.current.attachmentBudget = node
          }}
          className={cn(dirty.attachmentBudget && 'border-amber-400 bg-amber-50')}
        >
          <CardHeader>
            <CardAction>
              <span className="flex size-11 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
                <Package className="size-5" />
              </span>
            </CardAction>
            <CardTitle>Armazenamento da casa</CardTitle>
            <CardDescription>
              Teto de espaço que a casa pode ocupar no storage: anexos de tarefa e
              do baú, recompensas, conquistas, perfil dos membros, foto da casa e
              mensagens. Existe para o storage não estourar: o bucket é de 1 GB e
              compartilhado entre todas as casas. Zero desliga o limite.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label="Armazenamento da casa"
                value={attachmentBudget.maxMb}
                onChange={(maxMb) =>
                  setAttachmentBudget((prev) => ({ ...prev, maxMb }))
                }
                min={ATTACHMENT_BUDGET_MIN_MB}
                max={ATTACHMENT_BUDGET_MAX_MB}
                step={1}
                suffix="MB por casa"
                hint={`0 = sem limite. Cada anexo tem teto de ${TASK_ATTACHMENT_MAX_MB} MB, então 100 MB ≈ ${Math.floor(100 / TASK_ATTACHMENT_MAX_MB)} anexos cheios. Conta todos os arquivos da casa: tarefas, baú, recompensas, sugestões, conquistas, foto da casa, avatares e mensagens rápidas.`}
              />
              {/* "N de M" com tom de aviso: os bytes vêm do render do servidor
                  (storage), então não há query no client — e o tom sai do mesmo
                  predicado que recusa no servidor. */}
              <div className="flex flex-col justify-end">
                <p
                  role="status"
                  className={cn(
                    'rounded-xl border px-3 py-2 text-sm',
                    budget.reached
                      ? 'border-red-200 bg-red-50 text-red-800'
                      : budget.near
                        ? 'border-amber-200 bg-amber-50 text-amber-800'
                        : 'border-slate-200 bg-slate-50 text-slate-600'
                  )}
                >
                  <span className="font-medium">
                    {formatAttachmentSize(budget.countedBytes)}
                    {attachmentBudget.maxMb > 0
                      ? ` de ${formatMb(attachmentBudget.maxMb)}`
                      : ''}{' '}
                    em arquivos nesta casa
                  </span>
                  <span className="block text-xs">
                    {budget.reached
                      ? 'O limite foi atingido — exclua algum arquivo ou aumente o limite acima.'
                      : budget.near
                        ? `Perto do limite. Sobram ${formatAttachmentSize(budget.freeBytes)}.`
                        : attachmentBudget.maxMb > 0
                          ? `Medido no storage: todos os arquivos da casa. Cada anexo tem teto de ${TASK_ATTACHMENT_MAX_MB} MB.`
                          : 'Sem limite configurado.'}
                  </span>
                </p>
              </div>
            </div>

            {budgetError ? (
              <p role="alert" className="text-sm text-red-600">
                {budgetError}
              </p>
            ) : null}
            {budgetSuccess ? (
              <p role="status" className="text-sm text-emerald-700">
                {budgetSuccess}
              </p>
            ) : null}

            <div className="flex justify-end">
              <Button
                type="button"
                size="sm"
                onClick={() => void saveAttachmentBudget()}
                disabled={isSaving('attachmentBudget') || !dirty.attachmentBudget}
              >
                <Save className="size-4" />
                {isSaving('attachmentBudget') ? 'Salvando…' : 'Salvar limite'}
              </Button>
            </div>
            {dirty.attachmentBudget ? (
              <p className="text-sm font-medium text-amber-700">
                Alterações não salvas
              </p>
            ) : null}
          </CardContent>
        </Card>

        {/*
          Anexos (ADR-0026) — **o único card que exige o PIN do sistema**.

          Por que um card só com os 3 toggles: eles formam uma única decisão de
          segurança ("o que a casa pode anexar"), compartilham a mesma credencial e
          são gravados juntos por `updateAttachmentSettings`. Um toggle por card
          exigiria 3 PINs e 3 idas ao banco para uma decisão que o tutor pensa como
          uma coisa só.
        */}
        <Card
          ref={(node) => {
            cardRefs.current.attachments = node
          }}
          className={cn(dirty.attachments && 'border-amber-400 bg-amber-50')}
        >
          <CardHeader>
            <CardAction>
              <span className="flex size-11 items-center justify-center rounded-xl bg-rose-100 text-rose-700">
                <Paperclip className="size-5" />
              </span>
            </CardAction>
            <CardTitle>Anexos</CardTitle>
            <CardDescription>
              Liga ou desliga o material que a casa pode anexar, e a tela de aviso
              antes de abrir uma página. Desligar não apaga o que já foi enviado: o
              material fica guardado, mas ninguém consegue mais abrir.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              ref={attachmentsFormRef}
              onSubmit={saveAttachments}
              className="flex flex-col gap-4"
            >
              <div className="flex flex-col gap-3">
                {ATTACHMENT_TOGGLES.map(({ key, label, hint }) => (
                  <div
                    key={key}
                    className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/60 px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-700">{label}</p>
                      <p className="mt-0.5 text-xs text-slate-500">{hint}</p>
                    </div>
                    <Toggle
                      checked={attachments[key]}
                      onChange={(checked) =>
                        setAttachments((prev) => ({ ...prev, [key]: checked }))
                      }
                      label={label}
                    />
                  </div>
                ))}
              </div>

              {/* Faixa de credencial: é a parte que diferencia este card dos
                  outros 9 — e o texto diz por quê, para o ADMIN não achar que é
                  burocracia aleatória. */}
              <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5">
                <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-700" />
                <p className="text-xs text-amber-900">
                  Estas 3 opções mudam o que o dependente consegue ver e abrir, por
                  isso pedem o <strong className="font-semibold">PIN do sistema</strong> —
                  o mesmo do cadastro de administrador, que não é o PIN da casa.
                </p>
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="attachments-master-pin">PIN do sistema</Label>
                <Input
                  id="attachments-master-pin"
                  name="masterPin"
                  type="password"
                  autoComplete="off"
                  placeholder="PIN do sistema"
                  className="max-w-xs"
                  required
                  suppressHydrationWarning
                />
                <p className="text-xs text-slate-500">
                  Fica só no campo: não vai para o estado da tela e é apagado depois
                  de salvar.
                </p>
              </div>

              {attachmentsError ? (
                <p role="alert" className="text-sm text-red-600">
                  {attachmentsError}
                </p>
              ) : null}
              {attachmentsSuccess ? (
                <p role="status" className="text-sm text-emerald-700">
                  {attachmentsSuccess}
                </p>
              ) : null}

              <div className="flex justify-end">
                <Button
                  type="submit"
                  size="sm"
                  disabled={isSaving('attachments') || !dirty.attachments}
                >
                  <Save className="size-4" />
                  {isSaving('attachments') ? 'Salvando…' : 'Salvar anexos'}
                </Button>
              </div>
            </form>
            {dirty.attachments ? (
              <p className="text-sm font-medium text-amber-700">
                Alterações não salvas
              </p>
            ) : null}
          </CardContent>
        </Card>

        <Card
          ref={(node) => {
            cardRefs.current.timezone = node
          }}
          className={cn(dirty.timezone && 'border-amber-400 bg-amber-50')}
        >
          <CardHeader>
            <CardAction>
              <span className="flex size-11 items-center justify-center rounded-xl bg-blue-100 text-blue-700">
                <Globe className="size-5" />
              </span>
            </CardAction>
            <CardTitle>Fuso horário</CardTitle>
            <CardDescription>
              Define que horas são para a casa. Muda o horário em que os comunicados
              são cobrados e o dia que conta na Streak.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <label
                htmlFor="house-timezone"
                className="text-sm font-medium text-slate-700"
              >
                Fuso da casa
              </label>
              <TimezoneSelect
                value={timezone}
                options={timezoneOptions}
                onChange={setTimezone}
              />
              <p className="text-xs text-slate-500">
                Padrão: Recife. Só os horários de comunicados e a contagem de dias da
                Streak usam isso — o prazo das tarefas continua sendo o horário do
                dispositivo de cada um.
              </p>
              <p className="text-xs font-medium text-slate-600">
                Agora na casa: {houseTimezoneOffset}
              </p>
            </div>

            {timezoneError ? (
              <p role="alert" className="text-sm text-red-600">
                {timezoneError}
              </p>
            ) : null}
            {timezoneSuccess ? (
              <p role="status" className="text-sm text-emerald-700">
                {timezoneSuccess}
              </p>
            ) : null}

            <div className="flex justify-end">
              <Button
                type="button"
                size="sm"
                onClick={() => void saveTimezone()}
                disabled={isSaving('timezone') || !dirty.timezone}
              >
                <Save className="size-4" />
                {isSaving('timezone') ? 'Salvando…' : 'Salvar fuso'}
              </Button>
            </div>
            {dirty.timezone ? (
              <p className="text-sm font-medium text-amber-700">
                Alterações não salvas
              </p>
            ) : null}
          </CardContent>
        </Card>

        <Card
          ref={(node) => {
            cardRefs.current.limits = node
          }}
          className={cn(dirty.limits && 'border-amber-400 bg-amber-50')}
        >
          <CardHeader>
            <CardAction>
              <span className="flex size-11 items-center justify-center rounded-xl bg-teal-100 text-teal-700">
                <Ruler className="size-5" />
              </span>
            </CardAction>
            <CardTitle>Limites de texto</CardTitle>
            <CardDescription>
              Quantos caracteres cada descrição aceita. O campo mostra a contagem ao
              vivo e o servidor recusa o que passar do limite. Zero desliga o
              limite daquele campo.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <Field
                label="Tarefa"
                value={limits.taskDescription}
                onChange={(taskDescription) =>
                  setLimits((prev) => ({ ...prev, taskDescription }))
                }
                min={TEXT_LIMIT_MIN}
                max={TEXT_LIMIT_MAX}
                step={1}
                suffix="caracteres"
                hint="Descrição que o tutor escreve na tarefa."
              />
              <Field
                label="Recompensa"
                value={limits.rewardDescription}
                onChange={(rewardDescription) =>
                  setLimits((prev) => ({ ...prev, rewardDescription }))
                }
                min={TEXT_LIMIT_MIN}
                max={TEXT_LIMIT_MAX}
                step={1}
                suffix="caracteres"
                hint="Vale também para a sugestão que o dependente envia."
              />
              <Field
                label="Conquista"
                value={limits.achievementDescription}
                onChange={(achievementDescription) =>
                  setLimits((prev) => ({ ...prev, achievementDescription }))
                }
                min={TEXT_LIMIT_MIN}
                max={TEXT_LIMIT_MAX}
                step={1}
                suffix="caracteres"
                hint="Texto que explica a meta da conquista."
              />
            </div>

            {limitsError ? (
              <p role="alert" className="text-sm text-red-600">
                {limitsError}
              </p>
            ) : null}
            {limitsSuccess ? (
              <p role="status" className="text-sm text-emerald-700">
                {limitsSuccess}
              </p>
            ) : null}

            <div className="flex justify-end">
              <Button
                type="button"
                size="sm"
                onClick={() => void saveLimits()}
                disabled={isSaving('limits') || !dirty.limits}
              >
                <Save className="size-4" />
                {isSaving('limits') ? 'Salvando…' : 'Salvar limites de texto'}
              </Button>
            </div>
            {dirty.limits ? (
              <p className="text-sm font-medium text-amber-700">
                Alterações não salvas
              </p>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Confirmação de leitura de comunicados</CardTitle>
            <CardDescription>
              Método usado pelo dependente para confirmar a leitura de um aviso.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex flex-col">
                <span className="text-sm font-medium text-slate-700">
                  Exigir confirmação de leitura
                </span>
                <span className="text-xs text-slate-500">
                  Desligado: o comunicado não exige confirmação (botão sempre valida).
                </span>
              </div>
              <Toggle
                checked={comunicadoConfirmation.mode !== 'none'}
                onChange={(checked) =>
                  setComunicadoConfirmation(
                    checked
                      ? { mode: comunicadoConfirmation.mode === 'none' ? 'words' : comunicadoConfirmation.mode }
                      : { mode: 'none' }
                  )
                }
                label="Exigir confirmação de leitura"
              />
            </div>

            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm font-medium text-slate-700">
                  Confirmação por palavras
                </span>
                <Toggle
                  checked={comunicadoConfirmation.mode === 'words'}
                  onChange={(checked) => {
                    if (checked) {
                      setComunicadoConfirmation({ mode: 'words' })
                    } else if (comunicadoConfirmation.mode !== 'answers') {
                      setComunicadoConfirmation({ mode: 'none' })
                    }
                  }}
                  label="Confirmação por palavras"
                  disabled={comunicadoConfirmation.mode === 'none'}
                />
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm font-medium text-slate-700">
                  Confirmação por respostas
                </span>
                <Toggle
                  checked={comunicadoConfirmation.mode === 'answers'}
                  onChange={(checked) => {
                    if (checked) {
                      setComunicadoConfirmation({ mode: 'answers' })
                    } else if (comunicadoConfirmation.mode !== 'words') {
                      setComunicadoConfirmation({ mode: 'none' })
                    }
                  }}
                  label="Confirmação por respostas"
                  disabled={comunicadoConfirmation.mode === 'none'}
                />
              </div>
            </div>

            {comunicadoConfirmationError ? (
              <p role="alert" className="text-sm text-red-600">
                {comunicadoConfirmationError}
              </p>
            ) : null}
            {comunicadoConfirmationSuccess ? (
              <p role="status" className="text-sm text-emerald-700">
                {comunicadoConfirmationSuccess}
              </p>
            ) : null}

            <div className="flex justify-end">
              <Button
                type="button"
                size="sm"
                onClick={() => void saveComunicadoConfirmation()}
                disabled={isSaving('comunicadoConfirmation') || !dirty.comunicadoConfirmation}
              >
                <Save className="size-4" />
                {isSaving('comunicadoConfirmation') ? 'Salvando…' : 'Salvar confirmação'}
              </Button>
            </div>
            {dirty.comunicadoConfirmation ? (
              <p className="text-sm font-medium text-amber-700">
                Alterações não salvas
              </p>
            ) : null}
          </CardContent>
        </Card>
      </CardColumns>
      </div>

      <Modal
        open={showLeaveWarning}
        onClose={() => setShowLeaveWarning(false)}
        title="Alterações não salvas"
      >
        <div className="flex flex-col gap-3">
          <p className="text-sm text-slate-600">
            Existem configurações pendentes de salvamento. Salve os cards
            alterados antes de sair desta página.
          </p>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setPricing(rewardPricing)
                setQuick(quickMessage)
                setSla(taskSla)
                setExtensions(extensionRules)
                setRetention(notificationRetention)
                setMute(notificationMute)
                setDecay(taskDecay)
                setRules(taskRules)
                setAttachmentBudget(attachmentBudgetProp)
                setAttachments(attachmentSettings)
                setTimezone(houseTimezone.timezone)
                setLimits(textLimits)
                setComunicadoConfirmation(comunicadoConfirmationProp)
                pendingCardsRef.current = []
                const target = pendingNavigation
                setPendingNavigation(null)
                setShowLeaveWarning(false)
                if (target) {
                  router.push(target)
                }
              }}
            >
              Cancelar alterações
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setShowLeaveWarning(false)
                focusFirstPendingCard()
              }}
            >
              Voltar e salvar
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
