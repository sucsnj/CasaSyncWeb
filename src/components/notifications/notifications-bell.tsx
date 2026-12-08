'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  Bell,
  Check,
  CheckCheck,
  ChevronDown,
  CircleCheck,
  CircleCheckBig,
  Clock,
  Flame,
  Gift,
  House,
  Lightbulb,
  ListTodo,
  MessageSquare,
  PauseCircle,
  RotateCcw,
  ShoppingBag,
  Trash2,
  Trophy,
  type LucideIcon,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { parseRichText } from '@/components/ui/rich-text'
import { QuickMessageComposer } from '@/components/notifications/quick-message-composer'
import { usePostgresChanges } from '@/hooks/use-postgres-changes'
import { useNotifications, useNotificationsCache } from '@/hooks/queries/use-notifications'
import { useExpandedIds } from '@/hooks/use-expanded-ids'
import type { QuickMessageSettings } from '@/utils/settings'
import {
  deleteAllNotifications,
  deleteNotification,
  markAllNotificationsRead,
  markNotificationRead,
  purgeReadNotifications,
} from '@/actions/notifications'
import { selectHouse } from '@/actions/houses'
import { useInvalidateShell } from '@/hooks/queries/use-shell'
import { toast } from 'sonner'
import type { NotificationRow, NotificationType } from '@/types/notifications'

const TYPE_META: Record<
  NotificationType,
  { icon: LucideIcon; chip: string }
> = {
  TASK_CREATED: { icon: ListTodo, chip: 'bg-blue-100 text-blue-700' },
  TASK_COMPLETED: { icon: CircleCheck, chip: 'bg-amber-100 text-amber-700' },
  TASK_APPROVED: {
    icon: CircleCheckBig,
    chip: 'bg-emerald-100 text-emerald-700',
  },
  TASK_REJECTED: { icon: RotateCcw, chip: 'bg-blue-100 text-blue-700' },
  TASK_NOT_DELIVERED: { icon: Clock, chip: 'bg-red-100 text-red-700' },
  TASK_ON_HOLD: { icon: PauseCircle, chip: 'bg-slate-100 text-slate-700' },
  TASK_RESTORED: { icon: RotateCcw, chip: 'bg-sky-100 text-sky-700' },
  EXTENSION_REQUESTED: { icon: Clock, chip: 'bg-sky-100 text-sky-700' },
  EXTENSION_APPROVED: { icon: Clock, chip: 'bg-emerald-100 text-emerald-700' },
  EXTENSION_REJECTED: { icon: Clock, chip: 'bg-red-100 text-red-700' },
  REWARD_CREATED: { icon: Gift, chip: 'bg-amber-100 text-amber-700' },
  REDEMPTION_REQUESTED: { icon: ShoppingBag, chip: 'bg-blue-100 text-blue-700' },
  REDEMPTION_APPROVED: {
    icon: ShoppingBag,
    chip: 'bg-emerald-100 text-emerald-700',
  },
  REDEMPTION_REJECTED: { icon: ShoppingBag, chip: 'bg-red-100 text-red-700' },
  REDEMPTION_CANCELLED: { icon: ShoppingBag, chip: 'bg-slate-100 text-slate-600' },
  SUGGESTION_CREATED: { icon: Lightbulb, chip: 'bg-amber-100 text-amber-700' },
  SUGGESTION_APPROVED: {
    icon: Lightbulb,
    chip: 'bg-emerald-100 text-emerald-700',
  },
  SUGGESTION_REJECTED: { icon: Lightbulb, chip: 'bg-red-100 text-red-700' },
  QUICK_MESSAGE: { icon: MessageSquare, chip: 'bg-violet-100 text-violet-700' },
  PENALTY: { icon: Flame, chip: 'bg-red-100 text-red-700' },
  ACHIEVEMENT_UNLOCKED: {
    icon: Trophy,
    chip: 'bg-amber-100 text-amber-700',
  },
}

function metaFor(type: string) {
  return TYPE_META[type as NotificationType] ?? {
    icon: Bell,
    chip: 'bg-slate-100 text-slate-600',
  }
}

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime()
  const minutes = Math.floor(diff / 60000)
  if (minutes < 1) return 'agora'
  if (minutes < 60) return `há ${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `há ${hours} h`
  const days = Math.floor(hours / 24)
  if (days < 7) return `há ${days} d`
  return new Date(iso).toLocaleDateString('pt-BR')
}

export function NotificationsBell({
  userId,
  initialNotifications,
  canSend = false,
  quickMessageSettings,
  activeHouseId,
  houseNames,
}: {
  userId: string
  initialNotifications: NotificationRow[]
  canSend?: boolean
  quickMessageSettings?: QuickMessageSettings
  /**
   * Casa ativa do ADMIN (quem controla várias). Só o ADMIN recebe: o
   * dependente pertence a uma casa só, então nunca há notificação de outra.
   */
  activeHouseId?: string | null
  /** `house_id → nome` das casas que o ADMIN controla, para o chip e o aviso. */
  houseNames?: Record<string, string>
}) {
  const router = useRouter()
  const invalidateShell = useInvalidateShell()
  const cache = useNotificationsCache(userId)
  const { data: items = [] } = useNotifications(userId, initialNotifications)
  const [open, setOpen] = useState(false)
  // Cards de mensagem rápida colapsáveis — todos recolhidos por padrão.
  const { isExpanded, toggle } = useExpandedIds()

  // Faxina 1x por sessão do navegador — nunca no render, nunca no refetch.
  useEffect(() => {
    try {
      const key = 'casasync:notifications-purged'
      if (typeof window === 'undefined') return
      if (window.sessionStorage.getItem(key)) return
      window.sessionStorage.setItem(key, '1')
      void purgeReadNotifications().catch(() => undefined)
    } catch {
      // sessionStorage indisponível — a faxina fica no próximo mount/sessão
    }
  }, [])

  const unread = items.filter((item) => !item.read_at).length

  // Realtime: novas notificações e atualizações chegam com RLS de SELECT por
  // `recipient_id = auth.uid()` — o filter abaixo é só o índice de origem.
  usePostgresChanges<NotificationRow>({
    table: 'notifications',
    filter: `recipient_id=eq.${userId}`,
    event: '*',
    onUpsert: (row) => cache.upsert(row),
    onDelete: (id) => cache.remove(id),
  })

  function markRead(id: string) {
    cache.markRead(id)
    void markNotificationRead(id).catch(() => {})
  }

  /**
   * Notificação de uma casa que **não** é a casa ativa. Só acontece com ADMIN
   * multi-casa: o sino é global (fica no header de todas as telas) e as
   * notificações de todas as casas se misturam. Sem isso, clicar numa
   * notificação da casa B levava para `/tasks` da casa A — o `link` é relativo
   * e a página resolve pela casa ativa.
   */
  function isOtherHouse(item: NotificationRow) {
    return !!activeHouseId && item.house_id !== activeHouseId
  }

  async function openItem(item: NotificationRow) {
    if (!item.read_at) markRead(item.id)
    if (!item.link) {
      setOpen(false)
      return
    }

    if (isOtherHouse(item)) {
      // Troca a casa ANTES de navegar: o cookie é `httpOnly`, então o fetch do
      // RSC precisa esperar a gravação para já ler a casa certa.
      const result = await selectHouse(item.house_id)
      if (!result.ok) {
        toast.error(result.error)
        return
      }
      // Troca o contexto de casa nas telas (shell + bundle das rotas).
      void invalidateShell(userId)
      const name = houseNames?.[item.house_id]
      toast.info(
        name
          ? `Você mudou para a casa ${name} para ver isso.`
          : 'Você mudou de casa para ver isso.'
      )
      router.push(item.link)
      // `router.push` para a MESMA rota é no-op e não traz props novas — o
      // `refresh` é o que garante que a página já renderize a casa nova.
      router.refresh()
      setOpen(false)
      return
    }

    router.push(item.link)
    setOpen(false)
  }

  // Mensagem rápida: o toque no cabeçalho colapsa/expande o card (inicia
  // recolhido). Expandir marca como lida automaticamente; não há link.
  function toggleQuick(item: NotificationRow) {
    toggle(item.id)
    if (!item.read_at) markRead(item.id)
  }

  function markAllRead() {
    cache.markAllRead()
    void markAllNotificationsRead().catch(() => {})
  }

  function removeItem(id: string) {
    cache.remove(id)
    void deleteNotification(id).catch(() => {})
  }

  function removeAll() {
    cache.clear()
    void deleteAllNotifications().catch(() => {})
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={
          unread > 0 ? `Notificações (${unread} não lidas)` : 'Notificações'
        }
        className="relative flex size-10 items-center justify-center rounded-xl text-blue-100 transition-all duration-200 hover:bg-white/10 hover:text-white active:scale-95"
      >
        <Bell className="size-5" />
        {unread > 0 ? (
          <span className="absolute -right-1 -top-1 flex min-w-5 items-center justify-center rounded-full bg-amber-400 px-1 text-[0.65rem] font-bold leading-5 text-slate-900 shadow-sm">
            {unread > 9 ? '9+' : unread}
          </span>
        ) : null}
      </button>

      <Modal open={open} onClose={() => setOpen(false)} title="Notificações">
        {canSend ? (
          <QuickMessageComposer
            userId={userId}
            settings={quickMessageSettings}
          />
        ) : null}

        {items.length > 0 ? (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500">
              {unread > 0
                ? `${unread} não lida(s)`
                : 'Tudo lido por aqui'}
            </p>
            <div className="flex items-center gap-2">
              {unread > 0 ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-9 gap-1.5 rounded-lg border-blue-200 bg-blue-50 px-2.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 hover:text-blue-800"
                  onClick={markAllRead}
                >
                  <CheckCheck className="size-4" />
                  Marcar todas
                </Button>
              ) : null}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-9 gap-1.5 rounded-lg border-red-200 bg-red-50 px-2.5 text-xs font-semibold text-red-600 hover:bg-red-100 hover:text-red-700"
                onClick={removeAll}
              >
                <Trash2 className="size-4" />
                Apagar todas
              </Button>
            </div>
          </div>
        ) : null}

        {items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-10 text-center">
            <span className="flex size-14 items-center justify-center rounded-full bg-slate-100 text-slate-400">
              <Bell className="size-6" />
            </span>
            <p className="font-medium text-slate-700">Nenhuma notificação</p>
            <p className="text-sm text-slate-500">
              {canSend
                ? 'Avisos de tarefas, resgates e sugestões aparecem aqui — e você também pode enviar uma mensagem rápida para seus tutores.'
                : 'Avisos de tarefas, resgates e sugestões aparecem aqui.'}
            </p>
          </div>
        ) : (
          <ul className="flex flex-col gap-2">
            {items.map((item) => {
              const meta = metaFor(item.type)
              const expanded =
                item.type === 'QUICK_MESSAGE' && isExpanded(item.id)
              // Notificação de outra casa que este ADMIN controla: ganha chip
              // com o nome (é o que evita o clique na casa errada) e, ao clicar,
              // troca a casa antes de navegar.
              const otherHouse = isOtherHouse(item)
              const otherHouseName = otherHouse
                ? (houseNames?.[item.house_id] ?? null)
                : null
              return (
                <li
                  key={item.id}
                  className={cn(
                    'rounded-xl border p-3 transition-colors',
                    item.read_at
                      ? 'border-slate-100 bg-white hover:bg-slate-50'
                      : 'border-blue-200 bg-blue-50/70 hover:bg-blue-50',
                    item.type === 'QUICK_MESSAGE'
                      ? 'flex flex-col gap-2'
                      : 'flex items-start gap-3'
                  )}
                >
                  <div
                    className={
                      item.type === 'QUICK_MESSAGE'
                        ? 'flex items-start gap-3'
                        : 'contents'
                    }
                  >
                    <span
                      className={cn(
                        'flex size-9 shrink-0 items-center justify-center rounded-xl',
                        meta.chip
                      )}
                    >
                      <meta.icon className="size-4" />
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        item.type === 'QUICK_MESSAGE'
                          ? toggleQuick(item)
                          : openItem(item)
                      }
                      aria-expanded={
                        item.type === 'QUICK_MESSAGE'
                          ? expanded
                          : undefined
                      }
                      className="flex min-w-0 flex-1 flex-col gap-0.5 text-left"
                    >
                      <span className="flex items-center gap-2">
                        <span className="truncate text-sm font-semibold text-slate-800">
                          {item.title}
                        </span>
                        {otherHouseName ? (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-slate-200 px-2 py-0.5 text-xs font-medium text-slate-600">
                            <House className="size-3" />
                            {otherHouseName}
                          </span>
                        ) : null}
                        {!item.read_at ? (
                          <span className="size-2 shrink-0 rounded-full bg-blue-600" />
                        ) : null}
                      </span>
                      <span className="text-sm text-slate-600">{item.body}</span>
                      <span className="flex items-center gap-1.5">
                        <span className="text-xs text-slate-400">
                          {timeAgo(item.created_at)}
                        </span>
                        {item.type === 'QUICK_MESSAGE' ? (
                          <ChevronDown
                            className={cn(
                              'size-4 shrink-0 text-slate-400 transition-transform',
                              expanded && 'rotate-180'
                            )}
                          />
                        ) : null}
                      </span>
                      {item.type === 'QUICK_MESSAGE' && item.image_url ? (
                        <img
                          src={item.image_url}
                          alt=""
                          className="mt-1 size-14 rounded-lg border border-slate-200 object-cover"
                        />
                      ) : null}
                    </button>
                    <div className="flex shrink-0 items-center gap-1">
                      {!item.read_at ? (
                        <button
                          type="button"
                          onClick={() => markRead(item.id)}
                          aria-label="Marcar como lida"
                          title="Marcar como lida"
                          className="flex size-8 items-center justify-center rounded-lg text-blue-600 transition-colors hover:bg-blue-100 hover:text-blue-700 active:scale-95"
                        >
                          <Check className="size-4" />
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => removeItem(item.id)}
                        aria-label="Apagar notificação"
                        title="Apagar notificação"
                        className="flex size-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600 active:scale-95"
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                  </div>

                  {expanded ? (
                    <div className="flex flex-col gap-2 border-t border-slate-200 pt-2">
                      {item.body ? (
                        <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-800">
                          {parseRichText(item.body)}
                        </p>
                      ) : null}
                      {item.image_url ? (
                        <img
                          src={item.image_url}
                          alt="Imagem da mensagem"
                          className="h-auto w-full rounded-xl border border-slate-200"
                        />
                      ) : null}
                    </div>
                  ) : null}
                </li>
              )
            })}
          </ul>
        )}
      </Modal>
    </>
  )
}
