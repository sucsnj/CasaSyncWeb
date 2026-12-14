'use client'

import Link from 'next/link'
import { GraduationCap, Gift, ListTodo, Package } from 'lucide-react'
import { useAppSession } from '@/components/session/app-session'
import { useShellBundle } from '@/hooks/queries/use-shell'
import { PageSkeleton } from '@/components/ui/page-skeleton'
import { QueryError } from '@/components/session/query-error'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { loanProgress } from '@/utils/loan'

const actions = [
  {
    href: '/tasks',
    title: 'Tarefas',
    description: 'Veja e conclua suas tarefas.',
    icon: ListTodo,
    accent: 'bg-blue-100 text-blue-700',
  },
  {
    href: '/rewards',
    title: 'Recompensas',
    description: 'Troque seus pontos por prêmios.',
    icon: Gift,
    accent: 'bg-amber-100 text-amber-700',
  },
  {
    href: '/chest',
    title: 'Baú',
    description: 'Arquivos que seu tutor deixou para você.',
    icon: Package,
    accent: 'bg-teal-100 text-teal-700',
  },
] as const

export function DependentOverviewScreen() {
  const { userId } = useAppSession()
  const { data, isPending, refetch } = useShellBundle(userId)

  if (isPending && !data) return <PageSkeleton cards={3} cols={2} />
  if (!data) return <QueryError onRetry={() => void refetch()} />

  const { profile, houseName, tutors, activeLoan } = data
  const firstName = profile.full_name?.split(' ')[0] ?? ''
  const loanInfo = activeLoan ? loanProgress(activeLoan) : null

  return (
    <div className="flex flex-col gap-6">
      <header className="rounded-3xl bg-gradient-to-r from-blue-600 to-indigo-600 p-6 text-white shadow-lg shadow-blue-500/25">
        <p className="text-sm font-medium text-white/80">
          {firstName ? `Bem-vindo(a), ${firstName}!` : 'Bem-vindo(a)!'}
        </p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">Visão geral</h1>
        <p className="mt-1 text-sm text-white/85">
          {houseName ? `Casa: ${houseName}` : 'Você ainda não foi vinculado a uma casa.'}
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="border-0 bg-gradient-to-r from-amber-500 via-yellow-500 to-amber-600 text-white shadow-lg shadow-amber-500/20">
          <CardHeader>
            <CardTitle className="text-white/90">Seu saldo</CardTitle>
            <CardDescription className="text-white/85">
              Pontos acumulados com tarefas aprovadas.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <p className="font-heading text-4xl font-bold tracking-tight text-white">
              {profile.points ?? 0} pts
            </p>
            {activeLoan && loanInfo ? (
              <div className="mt-3 flex flex-col gap-1.5">
                <div className="h-2 w-full overflow-hidden rounded-full bg-white/25">
                  <div
                    className="h-full rounded-full bg-white transition-all"
                    style={{ width: `${loanInfo.percent}%` }}
                  />
                </div>
                <p className="text-sm font-medium text-white/90">
                  Empréstimo: {loanInfo.paid} de {loanInfo.total} pts pagos (
                  {loanInfo.percent}%) · restam {loanInfo.remaining} pts
                </p>
                <p className="text-xs text-white/80">
                  Parcela de {activeLoan.installment_amount} pts por tarefa aprovada.
                </p>
              </div>
            ) : null}
          </CardContent>
        </Card>

        {tutors && tutors.length > 0 ? (
          <Card>
            <CardHeader className="gap-3">
              <CardTitle className="flex items-center gap-2">
                <GraduationCap className="size-5 text-blue-600" />
                {tutors.length > 1 ? 'Seus tutores' : 'Seu tutor'}
              </CardTitle>
              <CardDescription>
                Responsáveis da sua casa — aprovam suas tarefas e resgates.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {tutors.map((tutor) => (
                <div key={tutor.id} className="flex items-center gap-3">
                  {tutor.avatar_url ? (
                    <img
                      src={tutor.avatar_url}
                      alt=""
                      className="size-14 shrink-0 rounded-full border-2 border-blue-200 object-cover"
                    />
                  ) : (
                    <span className="flex size-14 shrink-0 items-center justify-center rounded-full bg-blue-100 text-xl font-bold text-blue-700">
                      {(tutor.full_name ?? '?').charAt(0).toUpperCase()}
                    </span>
                  )}
                  <p className="font-semibold text-slate-800">
                    {tutor.full_name ?? 'Administrador'}
                  </p>
                </div>
              ))}
            </CardContent>
          </Card>
        ) : null}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {actions.map((action) => (
          <Link key={action.href} href={action.href}>
            <Card className="h-full transition-all duration-200 hover:-translate-y-0.5 hover:border-blue-300 hover:shadow-md active:scale-[0.98]">
              <CardHeader className="gap-3">
                <span
                  className={`flex size-11 items-center justify-center rounded-xl ${action.accent}`}
                >
                  <action.icon className="size-5" />
                </span>
                <CardTitle>{action.title}</CardTitle>
                <CardDescription>{action.description}</CardDescription>
              </CardHeader>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  )
}
