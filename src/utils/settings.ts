/**
 * Configurações da casa (menu do ADMIN).
 *
 * Arquivo sem dependências de servidor para ser importado por cliente e
 * server. Os valores armazenados em `house_settings` são um `jsonb` por chave;
 * `mergeSettings` garante que campos novos/omitidos caiam no default.
 */
import {
  QUICK_MESSAGE_CAPACITY,
  QUICK_MESSAGE_MAX_CHARS,
  QUICK_MESSAGE_MAX_IMAGE_MB,
  QUICK_MESSAGE_READ_RETENTION_DAYS,
} from '@/utils/quick-message'
import { DEFAULT_HOUSE_TIMEZONE } from '@/utils/timezone'
import { ATTACHMENT_BUDGET_DEFAULT_MB } from '@/utils/attachment-budget'

export type HouseSettingsKey =
  | 'reward_pricing'
  | 'quick_message'
  | 'task_sla'
  | 'extension_rules'
  | 'notification_retention'
  | 'notification_mute'
  | 'task_decay'
  | 'task_rules'
  | 'attachment_budget'
  | 'house_timezone'
  | 'text_limits'
  | 'attachments'
  | 'comunicado_confirmation'

/** Encarecimento automático de recompensas a cada resgate aprovado. */
export type RewardPricingSettings = {
  /** ON/OFF do aumento automático para toda a casa. */
  enabled: boolean
  /** Recompensas com custo <= este valor NUNCA encarecem. */
  noIncreaseMax: number
  /** Custo limite da faixa menor (abaixo dele aplica `midRate`). */
  midMax: number
  /** Taxa para custos entre `noIncreaseMax+1` e `midMax`. */
  midRate: number
  /** Taxa para custos acima de `midMax`. */
  highRate: number
  /** Piso de aumento em pontos quando encarece (nunca fica igual). */
  minBump: number
  /** Juros mínimo (%) do empréstimo de pontos — piso absoluto de 5%. */
  loanMinInterestRate: number
  /** ON/OFF do empréstimo de pontos (com juros) para toda a casa. */
  loanEnabled: boolean
}

/** Mensagem rápida (DEPENDENT → ADMIN). */
export type QuickMessageSettings = {
  maxChars: number
  maxImageMb: number
  /** Máximo de mensagens próprias acumuladas para poder enviar. */
  capacity: number
  /** Dias após a primeira leitura por um tutor até apagar o grupo inteiro. */
  readRetentionDays: number
}

export const DEFAULT_REWARD_PRICING: RewardPricingSettings = {
  enabled: true,
  noIncreaseMax: 25,
  midMax: 200,
  midRate: 0.03,
  highRate: 0.02,
  minBump: 1,
  loanMinInterestRate: 20,
  loanEnabled: true,
}

export const DEFAULT_QUICK_MESSAGE: QuickMessageSettings = {
  maxChars: QUICK_MESSAGE_MAX_CHARS,
  maxImageMb: QUICK_MESSAGE_MAX_IMAGE_MB,
  capacity: QUICK_MESSAGE_CAPACITY,
  readRetentionDays: QUICK_MESSAGE_READ_RETENTION_DAYS,
}

/** Prazos/SLA de tarefas. */
export type TaskSlaSettings = {
  /** Prazo padrão de criação/restauro da tarefa (dias a partir de agora). */
  defaultDueDays: number
  /**
   * Horas restantes até o prazo que acendem o chip "Prazo próximo"
   * (ex.: 4 = faltando menos de 4h para o prazo). Sempre em horas, absoluto
   * (independe do tamanho total da tarefa). 0 desliga o aviso.
   */
  dueSoonHours: number
}

/**
 * Regras de adiamento de tarefas.
 *
 * `maxExtensions` limita quantas vezes o prazo da MESMA tarefa pode ser
 * esticado (contador `tasks.extension_count`, somado quando o ADMIN aprova um
 * adiamento). `0` = ilimitado.
 */
export type ExtensionRulesSettings = {
  /** Dias disponíveis nos botões "Aprovar (+N dias)" do ADMIN. */
  dayOptions: number[]
  /** Máximo de adiamentos por tarefa (0 = ilimitado). */
  maxExtensions: number
}

/** Retenção das notificações comuns (a QUICK_MESSAGE tem regra própria). */
export type NotificationRetentionSettings = {
  /** Dias até apagar uma notificação comum já lida (limpeza lazy). */
  readRetentionDays: number
}

/**
 * Decaimento de pontos de tarefas: a cada `periodHours` completas desde a
 * criação (janela capada no `due_date` — depois de vencida não perde mais) a
 * tarefa perde `pointsPerPeriod` pontos, com piso em 0. O valor corrente é
 * calculado em runtime (`getTaskCurrentPoints` em `src/utils/task-decay.ts`);
 * `tasks.points` guarda o valor-base intocado.
 */
export type TaskDecaySettings = {
  /** ON/OFF do decaimento para toda a casa. */
  enabled: boolean
  /** Período base em horas (ex.: 24 = perde a cada 24h desde a criação). */
  periodHours: number
  /** Pontos perdidos a cada período completo. */
  pointsPerPeriod: number
}

/**
 * Categorias de notificação que a casa pode **silenciar** (não gerar nem notificar
 * por push). `true` = silenciada. Default `false` em todas: nada muda para uma
 * casa que nunca abriu essa tela.
 *
 * `QUICK_MESSAGE` e `PENALTY` **não têm toggle de propósito** (ver
 * `MUTEABLE_CATEGORIES` e `notificationCategory`): a mensagem rápida é o canal
 * direto do dependente para o tutor e a penalidade é aviso de um débito real de
 * pontos com motivo obrigatório — silenciá-las é o tipo de mute que vira briga.
 */
export type NotificationMuteSettings = {
  tasks: boolean
  rewards: boolean
  achievements: boolean
}

/**
 * Limites de tarefas da casa — rede de segurança contra erro de digitação e
 * contra a lista do dependente crescer sem limite. `0` = desligado (default,
 * preserva o comportamento atual).
 */
export type TaskRulesSettings = {
  /** Teto de pontos por tarefa (0 = sem teto). */
  maxPointsPerTask: number
  /** Máximo de tarefas ATIVAS por dependente (0 = ilimitado). */
  maxActiveTasks: number
}

/**
 * Fuso horário da casa (nome IANA). Afeta **dois** lugares que antes tinham
 * `America/Recife` fixo: o horário de parede dos comunicados e o dia-contagem da
 * Streak. Ver `src/utils/timezone.ts`.
 */
export type HouseTimezoneSettings = {
  timezone: string
}

/**
 * Limite de caracteres das **descrições** que o ADMIN escreve: tarefa, recompensa
 * e conquista. `0` = sem limite (mesma convenção de `task_rules`).
 *
 * A regra puramente no cliente é o `maxLength` do campo; a validade de verdade
 * é o servidor (`checkTextLimit` em `src/utils/text-limits.ts`), porque o
 * cliente é só conveniência. Default 500 nas três.
 */
export type TextLimitsSettings = {
  /** Máximo de caracteres da descrição de uma tarefa (0 = sem limite). */
  taskDescription: number
  /** Máximo de caracteres da descrição de uma recompensa (0 = sem limite). */
  rewardDescription: number
  /** Máximo de caracteres da descrição de uma conquista (0 = sem limite). */
  achievementDescription: number
}

export const DEFAULT_TASK_SLA: TaskSlaSettings = {
  defaultDueDays: 1,
  dueSoonHours: 4,
}

export const DEFAULT_EXTENSION_RULES: ExtensionRulesSettings = {
  dayOptions: [1, 3],
  maxExtensions: 0,
}

export const DEFAULT_NOTIFICATION_RETENTION: NotificationRetentionSettings = {
  readRetentionDays: 5,
}

export const DEFAULT_NOTIFICATION_MUTE: NotificationMuteSettings = {
  tasks: false,
  rewards: false,
  achievements: false,
}

export const DEFAULT_TASK_DECAY: TaskDecaySettings = {
  enabled: true,
  periodHours: 24,
  pointsPerPeriod: 1,
}

export const DEFAULT_TASK_RULES: TaskRulesSettings = {
  maxPointsPerTask: 0,
  maxActiveTasks: 0,
}

/**
 * Orçamento de anexos da casa, **por peso** (ADR-0027).
 *
 * Existe por **disponibilidade**, não por regra de negócio: o bucket do storage é
 * do plano Hobby (**1 GB no total, compartilhado entre todas as casas**) e cada
 * anexo pode ter 5 MB. Sem teto, uma casa só (ou uma conta de ADMIN
 * comprometida) enche o bucket e o upload para de funcionar no app inteiro.
 *
 * **Por que bytes e não quantidade:** o que acaba com o storage é o volume.
 * O teto anterior (`chest_rules.maxItems`, 50 itens) era um proxy que não
 * falava a mesma língua do problema — 50 itens de 5 MB são 250 MB, e 500 itens de
 * 20 KB são 10 MB. Além disso o teto era só do baú, enquanto anexos existem
 * também nas tarefas; agora é **da casa inteira** (`tasks/` + `chest/`).
 *
 * O default **não é 0**: os outros tetres nascem desligados para não mudar o
 * comportamento de quem já usa, mas aqui o risco é justamente o cenário de
 * nenhum teto — então o padrão é 100 MB (≈ 20 anexos cheios).
 *
 * A chave antiga `chest_rules` fica **inerte** (jsonb sem migration): o que
 * importa é que nada mais lê-la. Quem quiser limpar, o `docs/sql/` traz o
 * `DELETE` opcional.
 */
export type AttachmentBudgetSettings = {
  /** Teto de peso dos anexos da casa, em MB (0 = sem teto). */
  maxMb: number
}

export const DEFAULT_ATTACHMENT_BUDGET: AttachmentBudgetSettings = {
  maxMb: ATTACHMENT_BUDGET_DEFAULT_MB,
}

export const DEFAULT_HOUSE_TIMEZONE_SETTINGS: HouseTimezoneSettings = {
  timezone: DEFAULT_HOUSE_TIMEZONE,
}

export const DEFAULT_TEXT_LIMITS: TextLimitsSettings = {
  taskDescription: 500,
  rewardDescription: 500,
  achievementDescription: 500,
}

/**
 * Anexos da casa (ADR-0026): se a casa pode anexar material em tarefa/baú e se o
 * dependente passa pela tela de aviso antes de abrir uma página HTML.
 *
 * **Este é o fallback de LEITURA, e ele é permissivo de propósito:** ele é o que uma
 * casa que **nunca salvou** a chave recebe — ou seja, as casas que já existiam
 * quando a feature entrou. Se o fallback fosse "desligado", o deploy desligaria os
 * anexos de todas elas sem ninguém pedir (e o material já enviado pararia de abrir).
 * Por isso o default permissivo fica aqui, e a política "casa nova nasce
 * trancada" é gravada **explicitamente** na criação da casa
 * (`NEW_HOUSE_ATTACHMENTS`, escrita pelo `createHouse`).
 *
 * `htmlWarning` desligar **não** é o mesmo que anexar HTML sem barreira: a página
 * continua servida em origem opaca (`CSP: sandbox`), então o que some é a tela de
 * "não digite sua senha" e a contagem de 3s (ver `docs/adr/0025`).
 */
export type AttachmentSettings = {
  /** A casa pode anexar arquivo ou link em tarefa. */
  tasksAllowed: boolean
  /** A casa pode anexar arquivo ou link no baú. */
  chestAllowed: boolean
  /** O dependente passa pela tela de aviso antes de abrir anexo HTML. */
  htmlWarning: boolean
}

/** Fallback de leitura: casa sem a chave gravada (as que já existiam). */
export const DEFAULT_ATTACHMENTS: AttachmentSettings = {
  tasksAllowed: true,
  chestAllowed: true,
  htmlWarning: true,
}

/**
 * Configuração gravada na **casa recém-criada** (`createHouse`).
 *
 * É a política do produto para conta nova: **anexos desligados**, aviso de página
 * **ligado**. Racional: material anexo é a parte do app que a casa precisa
 * assumir (o anexo HTML pode exibir qualquer coisa — ADR-0025), então o caminho
 * padrão é **opt-in explícito**, e ligar exige o PIN do sistema
 * (`updateAttachmentSettings`). Quem já usava o app não é afetado: a chave só é
 * gravada em casa nova, e o fallback de leitura continua permissivo.
 */
export const NEW_HOUSE_ATTACHMENTS: AttachmentSettings = {
  tasksAllowed: false,
  chestAllowed: false,
  htmlWarning: true,
}

/**
 * Campos que a action aceita gravar — a whitelist manda, não o objeto recebido
 * (mesmo padrão de `validateNotificationMute`): chave extra enviada pelo cliente
 * entra no jsonb se ninguém filtra.
 */
export const ATTACHMENT_SETTING_FIELDS = [
  'tasksAllowed',
  'chestAllowed',
  'htmlWarning',
] as const

export type AttachmentSettingField = (typeof ATTACHMENT_SETTING_FIELDS)[number]

/**
 * Método de confirmação de leitura dos comunicados da casa.
 *
 * - `words`: dependente digita palavras do aviso (comportamento atual).
 * - `none`: sem mecanismo de confirmação — o botão sempre valida.
 * - `answers`: confirmação por respostas (em desenvolvimento).
 */
export type ComunicadoConfirmationMode = 'none' | 'words' | 'answers'

export type ComunicadoConfirmationSettings = {
  mode: ComunicadoConfirmationMode
}

export const DEFAULT_COMUNICADO_CONFIRMATION: ComunicadoConfirmationSettings = {
  mode: 'words',
}

export function mergeSettings<T extends Record<string, unknown>>(
  value: Record<string, unknown> | T | null | undefined,
  defaults: T
): T {
  // `null` no jsonb significa "não configurado" — não deve apagar um default
  // booleano do lado servidor (false !== null).
  const overrides = Object.fromEntries(
    Object.entries(value ?? {}).filter(([, entry]) => entry !== null)
  )
  return { ...defaults, ...overrides } as T
}