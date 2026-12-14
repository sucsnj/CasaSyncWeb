import { HandCoins } from 'lucide-react'
import { cn } from '@/lib/utils'

export function isLoanReward(reward?: { type?: string | null } | null): boolean {
  return reward?.type === 'loan'
}

/** Badge do catálogo/lista de recompensas: `+100 pts (Empréstimo)`. */
export function LoanRewardBadge({
  amount,
  className,
}: {
  amount?: number | null
  className?: string
}) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-sm font-semibold text-emerald-700',
        className
      )}
    >
      <HandCoins className="size-3.5" />+{amount ?? 0} pts (Empréstimo)
    </span>
  )
}

/** Badge da fila de aprovação: `Pedido de Empréstimo (+100 pts)`. */
export function LoanRequestBadge({
  amount,
  className,
}: {
  amount?: number | null
  className?: string
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-700',
        className
      )}
    >
      <HandCoins className="size-3.5" />
      Pedido de Empréstimo (+{amount ?? 0} pts)
    </span>
  )
}
