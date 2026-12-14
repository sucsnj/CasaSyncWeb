export type LoanRewardInput = {
  type?: 'loan' | null
  loanAmount?: number | null
  loanInstallment?: number | null
  loanInterest?: number | null
  /** Percentual mínimo de juros configurado na casa (default 20). */
  interestPercent?: number
}

/** Resumo do andamento de um empréstimo ativo (navbar, visão geral etc.). */
export type LoanProgressSummary = {
  initial_amount: number
  remaining_amount: number
  installment_amount: number
}

/** Progresso do empréstimo em pts pagos e percentual (0–100). */
export function loanProgress(loan: LoanProgressSummary): {
  total: number
  remaining: number
  paid: number
  percent: number
} {
  const total = Math.max(0, Math.trunc(loan.initial_amount))
  const remaining = Math.max(0, Math.min(total, Math.trunc(loan.remaining_amount)))
  const paid = Math.max(0, total - remaining)
  const percent = total > 0 ? Math.min(100, Math.round((paid / total) * 100)) : 0
  return { total, remaining, paid, percent }
}

export function isLoanRewardType(type: unknown): type is 'loan' {
  return type === 'loan'
}

/** Total que o dependente paga: valor recebido + juros. */
export function loanTotalRepayment(amount: number, interest: number): number {
  return Math.max(0, Math.trunc(amount)) + Math.max(0, Math.trunc(interest))
}

/** Piso absoluto do percentual de juros (configurável pela casa). */
export const LOAN_MIN_INTEREST_PERCENT = 5

/** Percentual padrão de juros quando a casa não configurou nada. */
export const DEFAULT_LOAN_INTEREST_PERCENT = 20

/** Normaliza o percentual configurado: inteiro e nunca abaixo do piso (5%). */
export function sanitizeLoanInterestPercent(value: unknown): number {
  if (value === null || value === undefined || value === '') {
    return DEFAULT_LOAN_INTEREST_PERCENT
  }
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return DEFAULT_LOAN_INTEREST_PERCENT
  return Math.max(LOAN_MIN_INTEREST_PERCENT, Math.trunc(parsed))
}

/** Juros mínimo: percentual configurado, arredondado PARA CIMA (inteiro). */
export function minLoanInterest(
  amount: number,
  interestPercent: number = DEFAULT_LOAN_INTEREST_PERCENT
): number {
  const value = Number.isFinite(amount) ? Math.max(0, Math.trunc(amount)) : 0
  const percent = Number.isFinite(interestPercent)
    ? Math.max(0, interestPercent)
    : DEFAULT_LOAN_INTEREST_PERCENT
  return Math.ceil((value * percent) / 100)
}

/**
 * Juros efetivos: nunca abaixo do mínimo configurado. Valor omitido, inválido
 * ou menor que o mínimo é elevado automaticamente.
 */
export function normalizeLoanInterest(
  amount: number,
  interest: number | null | undefined,
  interestPercent: number = DEFAULT_LOAN_INTEREST_PERCENT
): number {
  const raw = Number(interest ?? 0)
  const value = Number.isFinite(raw) ? Math.max(0, Math.trunc(raw)) : 0
  return Math.max(value, minLoanInterest(amount, interestPercent))
}

export function validateLoanRewardInput(input: LoanRewardInput): string | null {
  if (input.type !== 'loan') return null
  const amount = Number(input.loanAmount)
  const installment = Number(input.loanInstallment)
  const interest = Number(input.loanInterest ?? 0)
  const percent = input.interestPercent ?? DEFAULT_LOAN_INTEREST_PERCENT
  if (!Number.isInteger(amount) || amount < 1) {
    return 'Informe o valor do empréstimo (mínimo 1).'
  }
  if (!Number.isInteger(interest) || interest < minLoanInterest(amount, percent)) {
    return `Os juros devem ser no mínimo ${percent}% do valor (${minLoanInterest(amount, percent)} pts).`
  }
  if (!Number.isInteger(installment) || installment < 1) {
    return 'Informe a parcela por tarefa (mínimo 1).'
  }
  if (installment > loanTotalRepayment(amount, interest)) {
    return 'A parcela não pode ser maior que o total (valor + juros).'
  }
  return null
}

export function computeLoanDeduction(remaining: number, installment: number): number {
  if (remaining <= 0) return 0
  const inst = Math.max(1, Math.trunc(installment))
  return Math.min(inst, Math.trunc(remaining))
}

export function applyLoanAmortization(params: {
  balance: number
  taskPoints: number
  remainingAmount: number
  installmentAmount: number
}): { newBalance: number; newRemaining: number; deduction: number; paid: boolean } {
  const deduction = computeLoanDeduction(params.remainingAmount, params.installmentAmount)
  const newRemaining = Math.max(0, Math.trunc(params.remainingAmount) - deduction)
  const newBalance = Math.trunc(params.balance) + Math.trunc(params.taskPoints) - deduction
  return { newBalance, newRemaining, deduction, paid: newRemaining === 0 }
}
