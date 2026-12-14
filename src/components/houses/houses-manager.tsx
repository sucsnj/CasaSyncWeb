'use client'

import { useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAppSession } from '@/components/session/app-session'
import { useInvalidateHouses } from '@/hooks/queries/use-houses'
import { useInvalidateShell } from '@/hooks/queries/use-shell'
import { qk } from '@/lib/query/keys'
import { cn } from '@/lib/utils'
import { parseRichText } from '@/components/ui/rich-text'
import { RichTextEditor } from '@/components/ui/rich-text-editor'
import { useFormKeyboard } from '@/hooks/use-form-keyboard'
import { toast } from 'sonner'
import {
  createDependent,
  createHouse,
  deleteDependentAccount,
  deleteHouse,
  expelMember,
  joinHouseByPin,
  rotateHousePin,
  selectHouse,
  updateDependentPoints,
  updateDependentProfile,
  updateHouse,
  updateMemberPassword,
} from '@/actions/houses'
import { applyPunishment, removePunishment } from '@/actions/punishments'
import { quitDependentLoan } from '@/actions/rewards'
import {
  PUNISHMENT_MAX_DESCRIPTION,
  PUNISHMENT_MAX_DURATION_DAYS,
  PUNISHMENT_MIN_DURATION_DAYS,
  PUNISHMENT_LEVEL_WARNING,
  PUNISHMENT_LEVELS,
  punishmentDurationLabel,
  punishmentLevelHint,
  punishmentLevelLabel,
  type HouseActivePunishment,
  type PunishmentLevel,
} from '@/utils/punishments'
import { ImageUpload } from '@/components/ui/image-upload'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { ClearableInput } from '@/components/ui/clearable-input'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { FormattedDateTime } from '@/components/ui/formatted-date'
import {
  Coins,
  Copy,
  HandCoins,
  Key,
  Pencil,
  RefreshCw,
  Trash2,
  TriangleAlert,
  UserMinus,
} from 'lucide-react'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'

type House = {
  id: string
  name: string
  image_url: string | null
  code: string
  owner_id: string
}
type Member = {
  profileId: string
  fullName: string
  username: string | null
  avatarUrl: string | null
  points: number
  role: 'ADMIN' | 'DEPENDENT'
  lastAccess: string | null
  /** Restante do empréstimo ativo (null = sem empréstimo). */
  activeLoanRemaining: number | null
}

type HousesManagerProps = {
  houses: House[]
  activeHouseId: string | null
  activeHouseName: string | null
  activeHouseImageUrl: string | null
  activeHouseOwnerId: string | null
  currentUserId: string
  members: Member[]
  /**
   * Castigos ATIVOS da casa (ADR-0020), com a descrição/duração de cada um.
   * Marca a linha do dependente e alimenta o bloco "castigo atual" do modal.
   * Vem do servidor — castigos vencidos não entram na lista.
   */
  activePunishments: HouseActivePunishment[]
  /** Fuso horário da casa ativa (para formatar o último acesso). */
  timezone?: string
}

type ConfirmAction =
  | { kind: 'expel'; member: Member }
  | { kind: 'deleteDependent'; member: Member }
  | { kind: 'quitLoan'; member: Member }
  | { kind: 'deleteHouse'; house: House }

function formatLastAccess(value: string | null, timeZone: string): string {
  if (!value) return 'Sem acesso'
  const date = new Date(value)
  const now = new Date()
  const dayKey = (d: Date) =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d)
  if (dayKey(date) === dayKey(now)) {
    return new Intl.DateTimeFormat('pt-BR', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
    }).format(date)
  }
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone,
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
  }).format(date)
}

export function HousesManager({
  houses,
  activeHouseId,
  activeHouseName,
  activeHouseImageUrl,
  activeHouseOwnerId,
  currentUserId,
  members,
  activePunishments,
  timezone = 'America/Recife',
}: HousesManagerProps) {
  const invalidateHouses = useInvalidateHouses()
  const invalidateShell = useInvalidateShell()
  const queryClient = useQueryClient()
  const { userId } = useAppSession()
  // Após qualquer mutação de casas/membros: houses e shell (nav, pontos,
  // castigo) ficam dessincronizados — e o tenant das bundles (tasks/rewards)
  // também precisa cair para refletir remoção/entrada de membro.
  const refreshHouses = () => {
    if (activeHouseId) {
      void queryClient.invalidateQueries({ queryKey: qk.tenant(activeHouseId) })
    }
    void invalidateHouses(userId)
    void invalidateShell(userId)
  }
  const [houseName, setHouseName] = useState('')
  const [error, setError] = useState<string | null>(null)

  const [depError, setDepError] = useState<string | null>(null)
  const [depPending, setDepPending] = useState(false)
  const [showHouseForm, setShowHouseForm] = useState(false)
  const [showDependentForm, setShowDependentForm] = useState(false)
  const [houseMode, setHouseMode] = useState<'create' | 'join'>('create')

  const [editingHouse, setEditingHouse] = useState<House | null>(null)
  const [houseImageUrl, setHouseImageUrl] = useState<string | null>(null)

  const [editingDependent, setEditingDependent] = useState<Member | null>(null)
  const [dependentAvatarUrl, setDependentAvatarUrl] = useState<string | null>(
    null
  )

  const [passwordMember, setPasswordMember] = useState<Member | null>(null)
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const [passwordSuccess, setPasswordSuccess] = useState<string | null>(null)
  const [passwordPending, setPasswordPending] = useState(false)

  const [pointsMember, setPointsMember] = useState<Member | null>(null)
  // Espelho **textual** do campo de pontos, usado só para decidir se a
  // "Descrição do ajuste" fica obrigatória (penalização). O input em si é
  // NÃO controlado de propósito: `<input type="number">` sanitiza o valor
  // intermediário "-" para string vazia (o DOM não guarda "-" num number), então
  // reescrever o `value` controlado a cada tecla apagava o "-" e tudo que já
  // tinha sido digitado — bem no meio de uma penalização, que é justamente o
  // valor negativo. Sem `value`, o React não escreve de volta e o campo aceita
  // "-5". O valor autoritativo continua sendo o `FormData` do submit.
  const [pointsInput, setPointsInput] = useState('')
  const [pointsError, setPointsError] = useState<string | null>(null)
  const [pointsSuccess, setPointsSuccess] = useState<string | null>(null)
  const [pointsPending, setPointsPending] = useState(false)

  // Penalização = novo total MENOR que o saldo atual (e não precisa explicar o
  // motivo quando o valor está em branco ou ainda é um "-" pela metade).
  const pointsParsed = pointsInput.trim() === '' ? null : Number(pointsInput)
  const pointsIsPenalty =
    pointsParsed !== null &&
    Number.isFinite(pointsParsed) &&
    pointsMember !== null &&
    pointsParsed < pointsMember.points

  // Castigo do dependente (ADR-0020): só indicador, não mexe em pontos. Campos
  // do form ficam uncontrolled (lidos via FormData no submit).
  const [punishMember, setPunishMember] = useState<Member | null>(null)
  const [punishError, setPunishError] = useState<string | null>(null)
  const [punishSuccess, setPunishSuccess] = useState<string | null>(null)
  const [punishPending, setPunishPending] = useState(false)
  // Descrição/duração em edição. São controladas (e não credenciais) para
  // começarem preenchidas com o castigo ATUAL — salvar um campo vazio nunca
  // deve apagar o que o ADMIN escreveu antes.
  const [punishDescription, setPunishDescription] = useState('')
  const [punishDuration, setPunishDuration] = useState('')
  /**
   * Nível escolhido no modal: 1 = aviso (triângulo amarelo), 2 = castigo
   * (vermelho). Começa no castigo ATUAL; sem castigo nenhum, no 2 — que é o
   * comportamento anterior, então salvar sem mexer no seletor não surpreende.
   */
  const [punishLevel, setPunishLevel] = useState<PunishmentLevel>(2)

  // Castigo ativo por dependente — busca O(1) na linha da lista e no modal.
  const punishmentByProfile = useMemo(
    () => new Map(activePunishments.map((punishment) => [punishment.profileId, punishment])),
    [activePunishments]
  )

  // Castigo que o modal está editando agora (undefined = nenhum ativo).
  const currentPunishment = punishMember
    ? punishmentByProfile.get(punishMember.profileId)
    : undefined

  /** Abre o modal já com o castigo atual nos campos. */
  function openPunishmentModal(member: Member) {
    const current = punishmentByProfile.get(member.profileId)
    setPunishError(null)
    setPunishSuccess(null)
    setPunishDescription(current?.description ?? '')
    setPunishDuration(
      current?.durationDays === null || current?.durationDays === undefined
        ? ''
        : String(current.durationDays)
    )
    setPunishLevel(current?.level ?? 2)
    setPunishMember(member)
  }

  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null)

  useFormKeyboard({
    onConfirm: () => void handleConfirmAction(),
    onCancel: () => {
      setConfirmAction(null)
      setConfirmError(null)
    },
    enabled: !!confirmAction,
  })
  const [confirmError, setConfirmError] = useState<string | null>(null)
  const [actionPending, setActionPending] = useState(false)
  // Um flag por operação (mesmo padrão de `depPending`/`pointsPending`). Não usa o
  // `pending` do `useTransition`: `startTransition(async …)` nunca marca
  // `isPending` — o React não rastreia a Promise devolvida pelo callback — então o
  // "Criando..."/"Salvando..." e o `disabled` ficavam permanentemente falsos e o
  // botão parecia travado durante todo o trabalho do servidor.
  const [housePending, setHousePending] = useState(false)
  const [editHousePending, setEditHousePending] = useState(false)
  const [editDependentPending, setEditDependentPending] = useState(false)
  /** Id da casa cuja troca de casa ativa está em andamento (null = nenhuma). */
  const [selectingHouseId, setSelectingHouseId] = useState<string | null>(null)
  /** Id da casa cujo PIN está sendo rotacionado (null = nenhuma). */
  const [rotatingPinFor, setRotatingPinFor] = useState<string | null>(null)

  function handleCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setHousePending(true)

    void (async () => {
      try {
        const result = await createHouse(houseName)
        if (!result.ok) {
          setError(result.error)
          toast.error(result.error)
          return
        }
        toast.success('Casa criada!')
        setHouseName('')
        setShowHouseForm(false)
        refreshHouses()
      } catch {
        toast.error('Falha de conexão. Tente novamente.')
      } finally {
        setHousePending(false)
      }
    })()
  }

  function handleJoin(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    setError(null)
    setHousePending(true)

    void (async () => {
      try {
        const result = await joinHouseByPin(
          String(new FormData(form).get('pin') ?? '')
        )
        if (!result.ok) {
          setError(result.error)
          toast.error(result.error)
          return
        }
        toast.success(result.message ?? 'Casa vinculada!')
        setShowHouseForm(false)
        refreshHouses()
      } catch {
        toast.error('Falha de conexão. Tente novamente.')
      } finally {
        setHousePending(false)
      }
    })()
  }

  function copyPin(code: string) {
    void navigator.clipboard?.writeText(code)
  }

  async function handleCreateDependent(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    setDepError(null)
    setDepPending(true)

    try {
      if (!activeHouseId) {
        setDepError('Crie ou selecione uma casa antes de adicionar dependentes.')
        return
      }
      const formData = new FormData(form)
      const depName = String(formData.get('dependentName') ?? '').trim()
      const depUsername = String(formData.get('dependentUsername') ?? '').trim()
      const depPassword = String(formData.get('dependentPassword') ?? '')

      const result = await createDependent(
        depName,
        depUsername,
        depPassword,
        activeHouseId
      )

      if (!result.ok) {
        setDepError(result.error)
        toast.error(result.error)
        return
      }

      toast.success('Dependente criado!')
      form.reset()
      setShowDependentForm(false)
      refreshHouses()
    } finally {
      setDepPending(false)
    }
  }

  function handleSelect(houseId: string) {
    if (selectingHouseId) return
    setError(null)
    setSelectingHouseId(houseId)

    void (async () => {
      try {
        const result = await selectHouse(houseId)
        if (!result.ok) {
          setError(result.error)
          toast.error(result.error)
        } else {
          toast.success('Casa ativa alterada!')
        }
        refreshHouses()
      } catch {
        toast.error('Falha de conexão. Tente novamente.')
      } finally {
        setSelectingHouseId(null)
      }
    })()
  }

  function handleSaveHouse(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editingHouse) return
    const form = event.currentTarget
    setError(null)
    setEditHousePending(true)
    const formData = new FormData(form)

    void (async () => {
      try {
        const result = await updateHouse(editingHouse.id, {
          name: String(formData.get('houseName') ?? ''),
          imageUrl: String(formData.get('image_url') ?? '') || null,
        })
        if (!result.ok) {
          setError(result.error)
          toast.error(result.error)
          return
        }
        toast.success('Casa atualizada!')
        setEditingHouse(null)
        setHouseImageUrl(null)
        refreshHouses()
      } catch {
        toast.error('Falha de conexão. Tente novamente.')
      } finally {
        setEditHousePending(false)
      }
    })()
  }

  function handleSaveDependent(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editingDependent) return
    const form = event.currentTarget
    setDepError(null)
    setEditDependentPending(true)
    const formData = new FormData(form)

    void (async () => {
      try {
        const result = await updateDependentProfile(editingDependent.profileId, {
          fullName: String(formData.get('dependentName') ?? ''),
          username: String(formData.get('dependentUsername') ?? ''),
          avatarUrl: String(formData.get('avatar_url') ?? '') || null,
        })
        if (!result.ok) {
          setDepError(result.error)
          toast.error(result.error)
          return
        }
        toast.success('Dependente atualizado!')
        setEditingDependent(null)
        setDependentAvatarUrl(null)
        refreshHouses()
      } catch {
        toast.error('Falha de conexão. Tente novamente.')
      } finally {
        setEditDependentPending(false)
      }
    })()
  }

  async function handleSavePassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!passwordMember) return

    const form = event.currentTarget
    setPasswordError(null)
    setPasswordSuccess(null)
    setPasswordPending(true)

    try {
      // Senha lida do FormData no submit e descartada — nunca vai para o
      // estado do React (ver ADR-0003).
      const result = await updateMemberPassword(
        passwordMember.profileId,
        String(new FormData(form).get('newPassword') ?? '')
      )

      if (!result.ok) {
        setPasswordError(result.error)
        toast.error(result.error)
        return
      }

      toast.success('Senha redefinida!')
      form.reset()
      setPasswordSuccess(result.message ?? 'Senha atualizada.')
    } finally {
      setPasswordPending(false)
    }
  }

  async function handleSavePoints(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!pointsMember) return

    const form = event.currentTarget
    setPointsError(null)
    setPointsSuccess(null)
    setPointsPending(true)

    try {
      // Valores lidos do FormData no submit — o PIN da casa nunca vai para o
      // estado do React (ver ADR-0003).
      const formData = new FormData(form)
      const result = await updateDependentPoints(
        pointsMember.profileId,
        Number(String(formData.get('newPoints') ?? '')),
        String(formData.get('pinPts') ?? ''),
        String(formData.get('reason') ?? '')
      )

      if (!result.ok) {
        setPointsError(result.error)
        toast.error(result.error)
        return
      }

      toast.success('Pontos atualizados!')
      form.reset()
      // `reset()` devolve o campo ao `defaultValue`; o espelho precisa voltar
      // junto, senão a "Descrição do ajuste" continuaria exigida/habilitada por
      // causa do valor que acabou de ser salvo.
      setPointsInput(String(pointsMember.points))
      setPointsSuccess(result.message ?? 'Pontos atualizados.')
      refreshHouses()
    } finally {
      setPointsPending(false)
    }
  }

  function handleRotatePin(house: House) {
    if (rotatingPinFor) return
    setRotatingPinFor(house.id)

    void (async () => {
      try {
        const result = await rotateHousePin(house.id)
        if (!result.ok) {
          toast.error(result.error)
          return
        }
        toast.success(result.message ?? 'PIN atualizado!')
        refreshHouses()
      } catch {
        toast.error('Falha de conexão. Tente novamente.')
      } finally {
        setRotatingPinFor(null)
      }
    })()
  }

  /**
   * Aplica (ou substitui) o castigo do dependente. Descrição e duração são
   * OPCIONAIS: campo vazio vira `null` no servidor. O castigo é só indicador —
   * nenhum ponto é tocado.
   */
  async function handleSavePunishment(
    event: React.FormEvent<HTMLFormElement>
  ) {
    event.preventDefault()
    if (!punishMember) return

    setPunishError(null)
    setPunishSuccess(null)
    setPunishPending(true)

    try {
      const durationRaw = punishDuration.trim()

      const result = await applyPunishment(punishMember.profileId, {
        level: punishLevel,
        description: punishDescription,
        durationDays: durationRaw === '' ? null : Number(durationRaw),
      })

      if (!result.ok) {
        setPunishError(result.error)
        toast.error(result.error)
        return
      }

      toast.success(
        punishLevel === PUNISHMENT_LEVEL_WARNING
          ? 'Aviso aplicado!'
          : 'Castigo aplicado!'
      )
      setPunishSuccess(result.message ?? 'Castigo aplicado.')
      // Os campos já são o que foi gravado — o `refreshHouses()` traz o
      // castigo atual (com vencimento novo) para o bloco de leitura.
      refreshHouses()
    } catch (err) {
      console.error('Falha ao aplicar castigo:', err)
      setPunishError('Falha de comunicação ao aplicar o castigo.')
    } finally {
      setPunishPending(false)
    }
  }

  /** Limpeza manual: o ADMIN tira o castigo antes da duração expirar. */
  async function handleRemovePunishment() {
    if (!punishMember) return

    setPunishError(null)
    setPunishSuccess(null)
    setPunishPending(true)

    try {
      const result = await removePunishment(punishMember.profileId)
      if (!result.ok) {
        setPunishError(result.error)
        toast.error(result.error)
        return
      }

      toast.success('Aviso removido!')
      setPunishSuccess('Aviso removido — o dependente não vê mais o aviso.')
      // Sem aviso ativo os campos ficam vazios, para não sugerir que o texto
      // apagado ainda vale.
      setPunishDescription('')
      setPunishDuration('')
      refreshHouses()
    } catch (err) {
      console.error('Falha ao remover castigo:', err)
      setPunishError('Falha de comunicação ao remover o castigo.')
    } finally {
      setPunishPending(false)
    }
  }

  async function handleConfirmAction() {
    if (!confirmAction) return
    setConfirmError(null)
    setActionPending(true)

    try {
      const result =
        confirmAction.kind === 'expel'
          ? await expelMember(
              activeHouseId ?? '',
              confirmAction.member.profileId
            )
          : confirmAction.kind === 'deleteDependent'
            ? await deleteDependentAccount(
                activeHouseId ?? '',
                confirmAction.member.profileId
              )
            : confirmAction.kind === 'quitLoan'
              ? await quitDependentLoan(confirmAction.member.profileId)
              : await deleteHouse(confirmAction.house.id)

      if (!result.ok) {
        setConfirmError(result.error)
        toast.error(result.error)
        return
      }

      toast.success(result.message ?? 'Concluído!')
      setConfirmAction(null)
      if (confirmAction.kind === 'deleteHouse') {
        setEditingHouse(null)
        setHouseImageUrl(null)
      }
      refreshHouses()
    } finally {
      setActionPending(false)
    }
  }

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Nova casa</CardTitle>
            <CardDescription>
              Crie uma casa própria (gera um PIN de acesso) ou entre numa casa
              existente usando o PIN de outro administrador.
            </CardDescription>
          </div>
          <CardAction>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setError(null)
                setShowHouseForm((value) => !value)
              }}
            >
              {showHouseForm ? 'Fechar' : 'Nova casa'}
            </Button>
          </CardAction>
        </CardHeader>
        {showHouseForm ? (
          <CardContent>
            <div className="mb-3 flex gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setError(null)
                  setHouseMode('create')
                }}
                className={cn(
                  'min-h-9 rounded-xl px-3 text-sm font-medium outline-none transition-colors',
                  houseMode === 'create'
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                )}
              >
                Criar casa
              </button>
              <button
                type="button"
                onClick={() => {
                  setError(null)
                  setHouseMode('join')
                }}
                className={cn(
                  'min-h-9 rounded-xl px-3 text-sm font-medium outline-none transition-colors',
                  houseMode === 'join'
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                )}
              >
                Entrar com PIN
              </button>
            </div>

            {houseMode === 'create' ? (
              <form
                key="create"
                onSubmit={handleCreate}
                className="flex flex-col gap-3"
              >
                <div className="grid gap-2">
                  <Label htmlFor="house-name">Nome da casa</Label>
                  <ClearableInput
                    id="house-name"
                    name="houseName"
                    type="text"
                    placeholder="Ex.: Família Silva"
                    value={houseName}
                    onChange={(event) => setHouseName(event.target.value)}
                    required
                  />
                </div>

                {error ? (
                  <p className="text-sm text-destructive" role="alert">
                    {error}
                  </p>
                ) : null}

                <Button type="submit" disabled={housePending}>
                  {housePending ? 'Criando...' : 'Criar casa'}
                </Button>
              </form>
            ) : (
              <form
                key="join"
                onSubmit={handleJoin}
                className="flex flex-col gap-3"
              >
                <div className="grid gap-2">
                  <Label htmlFor="house-pin">PIN da casa</Label>
                  <ClearableInput
                    id="house-pin"
                    name="pin"
                    type="text"
                    placeholder="Ex.: ABC123"
                    autoComplete="off"
                    required
                    defaultValue=""
                  />
                  <p className="text-xs text-muted-foreground">
                    Você passa a controlar essa casa junto com o administrador
                    que a criou.
                  </p>
                </div>

                {error ? (
                  <p className="text-sm text-destructive" role="alert">
                    {error}
                  </p>
                ) : null}

                <Button type="submit" disabled={housePending}>
                  {housePending ? 'Entrando...' : 'Entrar na casa'}
                </Button>
              </form>
            )}
          </CardContent>
        ) : null}
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Suas casas</CardTitle>
          <CardDescription>
            Clique para alternar a casa ativa · lápis para editar.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {houses.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nenhuma casa ainda. Crie a primeira acima.
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              {houses.map((house) => {
                const active = house.id === activeHouseId
                return (
                  <div
                    key={house.id}
                    className={cn(
                      'flex items-center gap-3 rounded-xl border border-slate-200/80 bg-white px-3 py-2 shadow-sm transition-colors',
                      active && 'border-blue-600 bg-sky-50'
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => handleSelect(house.id)}
                      disabled={housePending || active}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      {house.image_url ? (
                        <img
                          src={house.image_url}
                          alt=""
                          className="size-10 shrink-0 rounded-lg border border-slate-200 object-cover"
                        />
                      ) : (
                        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-sky-100 text-lg font-bold text-sky-700">
                          {house.name.charAt(0).toUpperCase()}
                        </span>
                      )}
                      <span className="flex min-w-0 flex-col">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate font-medium text-slate-800">
                            {house.name}
                          </span>
                          {house.owner_id === currentUserId ? (
                            <span
                              title="Autor da casa"
                              className="flex size-5 shrink-0 items-center justify-center rounded-full bg-amber-100 text-[11px] font-bold text-amber-700"
                            >
                              A
                            </span>
                          ) : null}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {active ? 'Casa ativa' : 'Alternar'} · PIN{' '}
                          {house.code}
                        </span>
                      </span>
                    </button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="min-h-9 shrink-0 px-2 text-xs text-slate-500"
                      onClick={() => copyPin(house.code)}
                      title="Copiar PIN"
                    >
                      <Copy className="size-3.5" />
                      PIN
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="min-h-9 shrink-0 px-2 text-xs text-slate-500"
                      onClick={() => {
                        setError(null)
                        setHouseImageUrl(house.image_url)
                        setEditingHouse(house)
                      }}
                    >
                      <Pencil className="size-3.5" />
                      Editar
                    </Button>
                  </div>
                )
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>Novo dependente</CardTitle>
            <CardDescription>
              Cria a conta do dependente e o vincula à casa ativa.
            </CardDescription>
          </div>
          <CardAction>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!activeHouseId}
              onClick={() => setShowDependentForm((value) => !value)}
            >
              {showDependentForm ? 'Fechar' : 'Novo dependente'}
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent>
          {!activeHouseId ? (
            <p className="text-sm text-muted-foreground">
              Selecione ou crie uma casa ativa para adicionar dependentes.
            </p>
          ) : showDependentForm ? (
            <form
              onSubmit={handleCreateDependent}
              className="flex flex-col gap-3"
            >
              <div className="grid gap-2">
                <Label htmlFor="dependent-name">Nome completo</Label>
                <ClearableInput
                  id="dependent-name"
                  name="dependentName"
                  type="text"
                  placeholder="Ex.: Joana Silva"
                  required
                  defaultValue=""
                />
              </div>

              <div className="grid gap-2">
                <Label htmlFor="dependent-username">Nome de usuário</Label>
                <ClearableInput
                  id="dependent-username"
                  name="dependentUsername"
                  type="text"
                  autoComplete="username"
                  placeholder="ex.: joana_silva"
                  required
                  defaultValue=""
                />
              </div>

              <div className="grid gap-2">
                <Label htmlFor="dependent-password">Senha</Label>
                <Input
                  id="dependent-password"
                  name="dependentPassword"
                  type="password"
                  autoComplete="new-password"
                  placeholder="Mínimo de 6 caracteres"
                  suppressHydrationWarning
                  required
                  minLength={6}
                />
              </div>

              {depError ? (
                <p className="text-sm text-destructive" role="alert">
                  {depError}
                </p>
              ) : null}

              <Button type="submit" disabled={depPending}>
                {depPending ? 'Criando...' : 'Criar dependente'}
              </Button>
            </form>
          ) : (
            <p className="text-sm text-muted-foreground">
              Toque em &quot;Novo dependente&quot; para adicionar alguém à casa ativa.
            </p>
          )}
        </CardContent>
      </Card>

      <Card className="md:col-span-2">
        <CardHeader>
          <CardTitle className="flex items-center gap-3">
            {activeHouseImageUrl ? (
              <img
                src={activeHouseImageUrl}
                alt=""
                className="size-9 rounded-lg border border-slate-200 object-cover"
              />
            ) : null}
            Membros {activeHouseName ? `de ${activeHouseName}` : ''}
          </CardTitle>
          <CardDescription>
            Dependentes vinculados à casa ativa.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!activeHouseId ? (
            <p className="text-sm text-muted-foreground">
              Selecione ou crie uma casa para ver os membros.
            </p>
          ) : members.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nenhum membro vinculado ainda. Use o formulário para criar o
              primeiro dependente.
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {members.map((member) => {
                // Aviso/castigo ativo desta linha (nível 1 = aviso amarelo,
                // nível 2 = castigo vermelho) — só para pintar o botão.
                const activeMemberPunishment = punishmentByProfile.get(
                  member.profileId
                )
                return (
                <li
                  key={member.profileId}
                  className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-lg border border-input px-3 py-2 text-sm"
                >
                  <span className="flex min-w-0 items-center gap-3">
                    {member.avatarUrl ? (
                      <img
                        src={member.avatarUrl}
                        alt=""
                        className="size-9 shrink-0 rounded-full border border-slate-200 object-cover"
                      />
                    ) : (
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-sky-100 font-semibold text-sky-700">
                        {member.fullName.charAt(0).toUpperCase()}
                      </span>
                    )}
                    <span className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate font-medium">{member.fullName}</span>
                        {member.profileId === activeHouseOwnerId ? (
                          <span
                            title="Autor da casa"
                            className="flex size-5 shrink-0 items-center justify-center rounded-full bg-amber-100 text-[11px] font-bold text-amber-700"
                          >
                            A
                          </span>
                        ) : null}
                        {member.role === 'DEPENDENT' ? (
                          <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-500">
                            {formatLastAccess(member.lastAccess, timezone)}
                          </span>
                        ) : null}
                      </span>
                  </span>
                  <span className="flex flex-wrap items-center justify-end gap-2">
                    <span
                      data-role={member.role.toLowerCase()}
                      className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-500 data-[role=admin]:bg-sky-100 data-[role=admin]:text-sky-700"
                    >
                      {member.role === 'ADMIN' ? 'Administrador' : 'Dependente'}
                    </span>
                    {member.role === 'DEPENDENT' ? (
                      <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-700">
                        {member.points} pts
                      </span>
                    ) : null}
                    {member.role === 'DEPENDENT' &&
                    typeof member.activeLoanRemaining === 'number' ? (
                      <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-700">
                        Empréstimo: {member.activeLoanRemaining} pts
                      </span>
                    ) : null}
                    {member.profileId === currentUserId ||
                    currentUserId === activeHouseOwnerId ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="min-h-9 px-2 text-xs text-slate-500"
                        onClick={() => {
                          setPasswordError(null)
                          setPasswordSuccess(null)
                          setPasswordMember(member)
                        }}
                        title={
                          member.profileId === currentUserId
                            ? 'Alterar a própria senha'
                            : 'Redefinir a senha deste membro'
                        }
                      >
                        <Key className="size-3.5" />
                        Senha
                      </Button>
                    ) : null}
                    {member.role === 'DEPENDENT' ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="min-h-9 px-2 text-xs text-slate-500"
                        onClick={() => {
                          setPointsError(null)
                          setPointsSuccess(null)
                          setPointsInput(String(member.points))
                          setPointsMember(member)
                        }}
                      >
                        <Coins className="size-3.5" />
                        Pontos
                      </Button>
                    ) : null}
                    {member.role === 'DEPENDENT' &&
                    typeof member.activeLoanRemaining === 'number' ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="min-h-9 px-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 hover:text-emerald-800"
                        onClick={() => {
                          setConfirmError(null)
                          setConfirmAction({ kind: 'quitLoan', member })
                        }}
                        title="Descontar todo o restante do empréstimo e encerrá-lo"
                      >
                        <HandCoins className="size-3.5" />
                        Quitar empréstimo
                      </Button>
                    ) : null}
                    {member.role === 'DEPENDENT' ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className={cn(
                          'min-h-9 px-2 text-xs',
                          activeMemberPunishment?.level ===
                          PUNISHMENT_LEVEL_WARNING
                            ? 'font-semibold text-amber-700 hover:bg-amber-50 hover:text-amber-800'
                            : activeMemberPunishment
                              ? 'font-semibold text-red-700 hover:bg-red-50 hover:text-red-800'
                              : 'text-slate-500'
                        )}
                        onClick={() => openPunishmentModal(member)}
                        title={
                          activeMemberPunishment
                            ? `Este dependente está com ${punishmentLevelLabel(activeMemberPunishment.level).toLowerCase()} ativo — clique para ver, substituir ou remover`
                            : 'Aplicar um aviso ou castigo (apenas um ícone no app, não altera pontos)'
                        }
                      >
                        <TriangleAlert className="size-3.5" />
                        Castigo
                      </Button>
                    ) : null}
                    {member.role === 'DEPENDENT' ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="min-h-9 px-2 text-xs text-slate-500"
                        onClick={() => {
                          setDepError(null)
                          setDependentAvatarUrl(member.avatarUrl)
                          setEditingDependent(member)
                        }}
                      >
                        <Pencil className="size-3.5" />
                        Editar
                      </Button>
                    ) : null}
                    {activeHouseOwnerId === currentUserId &&
                    member.profileId !== activeHouseOwnerId ? (
                      member.role === 'DEPENDENT' ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="min-h-9 px-2 text-xs text-red-600 hover:bg-red-50 hover:text-red-700"
                          onClick={() => {
                            setConfirmError(null)
                            setConfirmAction({ kind: 'deleteDependent', member })
                          }}
                          title="Excluir a conta e todos os dados do dependente"
                        >
                          <Trash2 className="size-3.5" />
                          Excluir conta
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="min-h-9 px-2 text-xs text-red-600 hover:bg-red-50 hover:text-red-700"
                          onClick={() => {
                            setConfirmError(null)
                            setConfirmAction({ kind: 'expel', member })
                          }}
                          title="Expulsar da casa (remove os dados ativos)"
                        >
                          <UserMinus className="size-3.5" />
                          Expulsar
                        </Button>
                      )
                    ) : null}
                  </span>
                </li>
                )
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <Modal
        open={!!editingHouse}
        onClose={() => {
          setEditingHouse(null)
          setHouseImageUrl(null)
        }}
        title={`Editar casa — ${editingHouse?.name ?? ''}`}
      >
        {editingHouse ? (
          <>
            <form onSubmit={handleSaveHouse} className="flex flex-col gap-3">
              <div className="grid gap-2">
                <Label htmlFor="edit-house-name">Nome da casa</Label>
                <ClearableInput
                  id="edit-house-name"
                  name="houseName"
                  type="text"
                  defaultValue={editingHouse.name}
                  required
                />
              </div>
              <div className="flex flex-col gap-2">
                <Label>Imagem</Label>
                <ImageUpload
                  folder="houses"
                  ownerId={editingHouse.id}
                  value={houseImageUrl}
                  onChange={setHouseImageUrl}
                />
                <input type="hidden" name="image_url" value={houseImageUrl ?? ''} />
              </div>
              {error ? (
                <p className="text-sm text-destructive" role="alert">
                  {error}
                </p>
              ) : null}
              <Button type="submit" disabled={editHousePending}>
                {editHousePending ? 'Salvando...' : 'Salvar alterações'}
              </Button>
            </form>
            {editingHouse.owner_id === currentUserId ? (
              <div className="mt-4 flex flex-col gap-2 border-t border-slate-200 pt-4">
                <span className="text-xs font-medium text-muted-foreground">
                  Ações do autor
                </span>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 justify-start"
                  disabled={rotatingPinFor === editingHouse.id}
                  onClick={() => handleRotatePin(editingHouse)}
                >
                  <RefreshCw className="size-4" />
                  Alterar PIN da casa
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 justify-start text-red-600 hover:bg-red-50 hover:text-red-700"
                  onClick={() => {
                    setConfirmError(null)
                    setConfirmAction({ kind: 'deleteHouse', house: editingHouse })
                  }}
                >
                  <Trash2 className="size-4" />
                  Excluir casa
                </Button>
              </div>
            ) : null}
          </>
        ) : null}
      </Modal>

      <Modal
        open={!!editingDependent}
        onClose={() => {
          setEditingDependent(null)
          setDependentAvatarUrl(null)
        }}
        title={`Editar — ${editingDependent?.fullName ?? ''}`}
      >
        {editingDependent ? (
          <form onSubmit={handleSaveDependent} className="flex flex-col gap-3">
            <div className="grid gap-2">
              <Label htmlFor="edit-dependent-name">Nome completo</Label>
              <ClearableInput
                id="edit-dependent-name"
                name="dependentName"
                type="text"
                defaultValue={editingDependent.fullName}
                required
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="edit-dependent-username">Nome de usuário</Label>
              <ClearableInput
                id="edit-dependent-username"
                name="dependentUsername"
                type="text"
                autoComplete="off"
                defaultValue={editingDependent.username ?? ''}
                required
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label>Avatar</Label>
              <ImageUpload
                folder="avatars"
                ownerId={editingDependent.profileId}
                value={dependentAvatarUrl}
                onChange={setDependentAvatarUrl}
              />
              <input type="hidden" name="avatar_url" value={dependentAvatarUrl ?? ''} />
            </div>
            {depError ? (
              <p className="text-sm text-destructive" role="alert">
                {depError}
              </p>
            ) : null}
            <Button type="submit" disabled={editDependentPending}>
              {editDependentPending ? 'Salvando...' : 'Salvar alterações'}
            </Button>
          </form>
        ) : null}
      </Modal>

      <Modal
        open={!!passwordMember}
        onClose={() => {
          setPasswordMember(null)
          setPasswordError(null)
          setPasswordSuccess(null)
        }}
        title={`Redefinir senha — ${passwordMember?.fullName ?? ''}`}
      >
        {passwordMember ? (
          <form
            key={passwordMember.profileId}
            onSubmit={handleSavePassword}
            className="flex flex-col gap-3"
          >
            <p className="text-sm text-muted-foreground">
              Defina uma nova senha para{' '}
              <strong>{passwordMember.fullName}</strong>
              {passwordMember.username
                ? ` (@${passwordMember.username})`
                : ''}
              . Ela passa a valer no próximo login.
            </p>

            <div className="grid gap-2">
              <Label htmlFor="member-new-password">Nova senha / PIN</Label>
              <Input
                id="member-new-password"
                name="newPassword"
                type="password"
                autoComplete="new-password"
                placeholder="Mínimo de 6 caracteres"
                suppressHydrationWarning
                required
                minLength={6}
              />
            </div>

            {passwordError ? (
              <p className="text-sm text-destructive" role="alert">
                {passwordError}
              </p>
            ) : null}
            {passwordSuccess ? (
              <p className="text-sm font-medium text-emerald-600" role="status">
                {passwordSuccess}
              </p>
            ) : null}

            <Button type="submit" disabled={passwordPending}>
              {passwordPending ? 'Salvando...' : 'Salvar Nova Senha'}
            </Button>
          </form>
        ) : null}
      </Modal>

      <Modal
        open={!!pointsMember}
        onClose={() => {
          setPointsMember(null)
          setPointsError(null)
          setPointsSuccess(null)
        }}
        title={`Alterar pontos — ${pointsMember?.fullName ?? ''}`}
      >
        {pointsMember ? (
          <form
            key={pointsMember.profileId}
            onSubmit={handleSavePoints}
            className="flex flex-col gap-3"
          >
            <p className="text-sm text-muted-foreground">
              Saldo atual de <strong>{pointsMember.fullName}</strong>
              {pointsMember.username ? ` (@${pointsMember.username})` : ''}:{' '}
              <strong>{pointsMember.points} pts</strong>. Defina o novo total
              acumulado (pode ser negativo).
            </p>

            <div className="grid gap-2">
              <Label htmlFor="member-new-points">Novo total de pontos</Label>
              <Input
                id="member-new-points"
                name="newPoints"
                type="number"
                step={1}
                // Sem `inputMode="numeric"`: no celular o teclado só de dígitos
                // não tem o "-", então a penalização ficava impossível de digitar.
                defaultValue={pointsMember.points}
                onChange={(event) => setPointsInput(event.target.value)}
                required
              />
            </div>

            <div className="grid gap-2">
              <Label htmlFor="member-reason">Descrição do ajuste</Label>
               <RichTextEditor
                id="member-reason"
                name="reason"
                placeholder="Informe a descrição do ajuste"
                disabled={!pointsIsPenalty}
                limit={0}
                rows={2}
                className="min-h-12"
              />
               <p className="text-xs text-muted-foreground">
                Obrigatório apenas quando o novo total for menor que o saldo
                atual (penalização).
              </p>
            </div>

            <div className="grid gap-2">
              <Label htmlFor="member-pin-pts">PIN da casa</Label>
              <Input
                id="member-pin-pts"
                name="pinPts"
                type="password"
                autoComplete="off"
                placeholder="Informe o PIN da casa"
                suppressHydrationWarning
                required
              />
              <p className="text-xs text-muted-foreground">
                Confirme a alteração com o PIN da casa (o mesmo código exibido em
                &quot;Suas casas&quot;).
              </p>
            </div>

            {pointsError ? (
              <p className="text-sm text-destructive" role="alert">
                {pointsError}
              </p>
            ) : null}
            {pointsSuccess ? (
              <p className="text-sm font-medium text-emerald-600" role="status">
                {pointsSuccess}
              </p>
            ) : null}

            <Button type="submit" disabled={pointsPending}>
              {pointsPending ? 'Salvando...' : 'Salvar pontos'}
            </Button>
          </form>
        ) : null}
      </Modal>

      <Modal
        open={!!punishMember}
        onClose={() => {
          if (punishPending) return
          setPunishMember(null)
          setPunishError(null)
          setPunishSuccess(null)
        }}
        title={`Castigo - ${punishMember?.fullName ?? ''}`}
      >
        {punishMember ? (
          <form
            key={punishMember.profileId}
            onSubmit={handleSavePunishment}
            className="flex flex-col gap-3"
          >
            <div
              className={cn(
                'flex items-start gap-2 rounded-xl border p-3 text-sm',
                punishLevel === PUNISHMENT_LEVEL_WARNING
                  ? 'border-amber-200 bg-amber-50 text-amber-800'
                  : 'border-red-200 bg-red-50 text-red-800'
              )}
            >
              <TriangleAlert
                className={cn(
                  'mt-0.5 size-4 shrink-0',
                  punishLevel === PUNISHMENT_LEVEL_WARNING
                    ? 'text-amber-600'
                    : 'text-red-600'
                )}
              />
              <p>
                {punishLevel === PUNISHMENT_LEVEL_WARNING ? (
                  <>
                    O <strong>aviso</strong> é só um alerta de que o castigo está
                    próximo: o dependente verá um triângulo <strong>amarelo</strong>
                    {' '}no cabeçalho.
                  </>
                ) : (
                  <>
                    O <strong>castigo</strong> é <strong>só um aviso</strong>: o
                    dependente verá um triângulo <strong>vermelho</strong> no
                    cabeçalho do app. Nenhum ponto, tarefa ou recompensa é
                    alterado.
                  </>
                )}
                {currentPunishment
                  ? ' Salvar abaixo substitui o aviso atual.'
                  : ''}
              </p>
            </div>

            {/* Nível do aviso — 1 (aviso, amarelo) ou 2 (castigo, vermelho).
                Substituir o aviso atual por um nível diferente é só salvar de
                novo com o outro selecionado (`unique (profile_id)`). */}
            <div className="grid gap-2">
              <Label>Nível</Label>
              <div className="grid gap-2 sm:grid-cols-2">
                {PUNISHMENT_LEVELS.map((level) => {
                  const selected = punishLevel === level
                  const warning = level === PUNISHMENT_LEVEL_WARNING
                  return (
                    <button
                      key={level}
                      type="button"
                      onClick={() => setPunishLevel(level)}
                      aria-pressed={selected}
                      className={cn(
                        'flex flex-col gap-1 rounded-xl border p-3 text-left transition-colors active:scale-[0.99]',
                        selected
                          ? warning
                            ? 'border-amber-400 bg-amber-50 ring-2 ring-amber-200'
                            : 'border-red-400 bg-red-50 ring-2 ring-red-200'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      )}
                    >
                      <span className="flex items-center gap-2">
                        <TriangleAlert
                          className={cn(
                            'size-4 shrink-0',
                            warning ? 'text-amber-600' : 'text-red-600'
                          )}
                        />
                        <span className="text-sm font-semibold text-slate-800">
                          {punishmentLevelLabel(level)}
                        </span>
                      </span>
                      <span className="text-xs leading-relaxed text-slate-500">
                        {punishmentLevelHint(level)}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>

            {currentPunishment ? (
              <div className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                  {punishmentLevelLabel(currentPunishment.level)} atual
                </p>
                 <p className="text-sm whitespace-pre-wrap text-slate-800">
                   {currentPunishment.description
                     ? parseRichText(currentPunishment.description)
                     : 'Sem descrição — o dependente vê apenas o aviso.'}
                 </p>
                <dl className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
                  <div>
                    <dt className="text-slate-500">Duração</dt>
                    <dd className="font-medium text-slate-800">
                      {punishmentDurationLabel(currentPunishment.durationDays)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">
                      {currentPunishment.expiresAt ? 'Vence em' : 'Prazo'}
                    </dt>
                    <dd className="font-medium text-slate-800">
                      {currentPunishment.expiresAt ? (
                        <FormattedDateTime iso={currentPunishment.expiresAt} />
                      ) : (
                        'Sem prazo (sai só com "Remover castigo")'
                      )}
                    </dd>
                  </div>
                </dl>
                <p className="text-xs text-slate-500">
                  Aplicado em{' '}
                  <FormattedDateTime iso={currentPunishment.createdAt} />
                </p>
              </div>
            ) : null}

            <div className="grid gap-2">
              <Label htmlFor="punish-description">Descrição (opcional)</Label>
              <RichTextEditor
                id="punish-description"
                name="description"
                value={punishDescription}
                onChange={(value) => setPunishDescription(value)}
                placeholder="Explique ao dependente o motivo."
                limit={PUNISHMENT_MAX_DESCRIPTION}
                rows={3}
                className="min-h-12 text-base md:text-sm"
              />
              <p className="text-xs text-muted-foreground">
                Opcional. Sem texto, o dependente vê apenas o aviso de que há um{' '}
                {punishmentLevelLabel(punishLevel).toLowerCase()} ativo (até{' '}
                {PUNISHMENT_MAX_DESCRIPTION} caracteres).
              </p>
            </div>

            <div className="grid gap-2">
              <Label htmlFor="punish-duration">
                {punishLevel === PUNISHMENT_LEVEL_WARNING
                  ? 'Validade do aviso em dias (opcional)'
                  : 'Duração do castigo em dias (opcional)'}
              </Label>
              <Input
                id="punish-duration"
                name="durationDays"
                type="number"
                inputMode="numeric"
                min={PUNISHMENT_MIN_DURATION_DAYS}
                max={PUNISHMENT_MAX_DURATION_DAYS}
                step={1}
                value={punishDuration}
                onChange={(event) => setPunishDuration(event.target.value)}
                placeholder="Ex.: 7"
              />
              <p className="text-xs text-muted-foreground">
                Opcional. Deixe vazio para o aviso não ter prazo (ele só sai
                quando você remover). Com valor, expira sozinho depois de{' '}
                {PUNISHMENT_MIN_DURATION_DAYS} a {PUNISHMENT_MAX_DURATION_DAYS}{' '}
                dias.
              </p>
            </div>

            {punishError ? (
              <p className="text-sm text-destructive" role="alert">
                {punishError}
              </p>
            ) : null}
            {punishSuccess ? (
              <p className="text-sm font-medium text-emerald-600" role="status">
                {punishSuccess}
              </p>
            ) : null}

            <div className="flex flex-col gap-2">
              <Button type="submit" disabled={punishPending}>
                {punishPending
                  ? 'Salvando...'
                  : currentPunishment
                    ? `Substituir por ${punishmentLevelLabel(punishLevel).toLowerCase()}`
                    : `Aplicar ${punishmentLevelLabel(punishLevel).toLowerCase()}`}
              </Button>
              {currentPunishment ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={punishPending}
                  onClick={handleRemovePunishment}
                >
                  Remover aviso
                </Button>
              ) : null}
            </div>
          </form>
        ) : null}
      </Modal>

      <Modal
        open={!!confirmAction}
        onClose={() => {
          if (actionPending) return
          setConfirmAction(null)
          setConfirmError(null)
        }}
        title={
          confirmAction?.kind === 'deleteHouse'
            ? 'Excluir casa'
            : confirmAction?.kind === 'deleteDependent'
              ? `Excluir conta — ${confirmAction?.member?.fullName ?? ''}`
              : confirmAction?.kind === 'quitLoan'
                ? `Quitar empréstimo — ${confirmAction?.member?.fullName ?? ''}`
                : `Expulsar — ${confirmAction?.member?.fullName ?? ''}`
        }
      >
        {confirmAction ? (
          <div className="flex flex-col gap-3">
            {confirmAction.kind === 'deleteHouse' ? (
              <p className="text-sm text-muted-foreground">
                Excluir <strong>{confirmAction.house.name}</strong> remove a
                casa e todos os dados dela (tarefas, recompensas, resgates,
                sugestões, notificações e configurações). Só é possível quando
                você é o único membro restante. Esta ação não pode ser
                desfeita.
              </p>
            ) : confirmAction.kind === 'deleteDependent' ? (
              <p className="text-sm text-muted-foreground">
                Excluir a conta de{' '}
                <strong>{confirmAction.member.fullName}</strong> remove
                permanentemente o login, o perfil, os pontos e os dados ativos
                dele. O histórico da casa é preservado: tarefas
                concluídas/aprovadas ficam na casa, apenas sem a atribuição do
                dependente. Esta ação não pode ser desfeita.
              </p>
            ) : confirmAction.kind === 'quitLoan' ? (
              <p className="text-sm text-muted-foreground">
                Quitar o empréstimo de{' '}
                <strong>{confirmAction.member.fullName}</strong> desconta todo o
                restante (<strong>{confirmAction.member.activeLoanRemaining} pts</strong>)
                do saldo de uma vez. O saldo pode ficar negativo. O dependente
                será notificado.
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">
                Remover <strong>{confirmAction.member.fullName}</strong> da casa
                faz com que tarefas pendentes/ativas, resgates pendentes e
                sugestões sejam apagados. Tarefas concluídas/aprovadas, resgates
                resolvidos e os pontos do perfil ficam como histórico.
              </p>
            )}

            {confirmError ? (
              <p className="text-sm text-destructive" role="alert">
                {confirmError}
              </p>
            ) : null}

            <div className="flex flex-col gap-2 sm:flex-row">
              <Button
                type="button"
                variant="secondary"
                className="flex-1"
                disabled={actionPending}
                onClick={() => {
                  setConfirmAction(null)
                  setConfirmError(null)
                }}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                variant="destructive"
                className="flex-1"
                disabled={actionPending}
                onClick={() => void handleConfirmAction()}
              >
                {actionPending
                  ? confirmAction.kind === 'deleteHouse'
                    ? 'Excluindo casa...'
                    : confirmAction.kind === 'deleteDependent'
                      ? 'Excluindo conta...'
                      : confirmAction.kind === 'quitLoan'
                        ? 'Quitando...'
                        : 'Expulsando...'
                  : confirmAction.kind === 'deleteHouse'
                    ? 'Excluir casa'
                    : confirmAction.kind === 'deleteDependent'
                      ? 'Excluir conta'
                      : confirmAction.kind === 'quitLoan'
                        ? 'Quitar empréstimo'
                        : 'Expulsar'}
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  )
}