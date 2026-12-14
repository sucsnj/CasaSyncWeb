export type LoanRewardInput = {
  type?: 'loan' | null
  loanAmount?: number | null
  loanInstallment?: number | null
}

export function isLoanRewardType(type: unknown): type is 'loan' {
  return type === 'loan'
}

export function validateLoanRewardInput(input: LoanRewardInput): string | null {
  if (input.type !== 'loan') return null
  const amount = Number(input.loanAmount)
  const installment = Number(input.loanInstallment)
  if (!Number.isInteger(amount) || amount < 1) {
    return 'Informe o valor do empréstimo (mínimo 1).'
  }
  if (!Number.isInteger(installment) || installment < 1) {
    return 'Informe a parcela por tarefa (mínimo 1).'
  }
  if (installment > amount) {
    return 'A parcela não pode ser maior que o valor do empréstimo.'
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
