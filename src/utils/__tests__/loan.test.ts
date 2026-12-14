import { describe, it, expect } from 'vitest'
import {
  applyLoanAmortization,
  computeLoanDeduction,
  loanProgress,
  loanTotalRepayment,
  minLoanInterest,
  normalizeLoanInterest,
  sanitizeLoanInterestPercent,
  validateLoanRewardInput,
  DEFAULT_LOAN_INTEREST_PERCENT,
  LOAN_MIN_INTEREST_PERCENT,
} from '@/utils/loan'

describe('minLoanInterest', () => {
  it('usa 20% por padrão, arredondando para cima', () => {
    expect(minLoanInterest(100)).toBe(20)
    expect(minLoanInterest(50)).toBe(10)
    expect(minLoanInterest(33)).toBe(7)
    expect(minLoanInterest(0)).toBe(0)
  })

  it('respeita o percentual configurado pela casa', () => {
    expect(minLoanInterest(100, 5)).toBe(5)
    expect(minLoanInterest(100, 50)).toBe(50)
    expect(minLoanInterest(33, 50)).toBe(17)
  })

  it('lida com valores inválidos', () => {
    expect(minLoanInterest(NaN)).toBe(0)
    expect(minLoanInterest(-10)).toBe(0)
  })
})

describe('normalizeLoanInterest', () => {
  it('eleva juros omitidos ou abaixo do mínimo e preserva acima', () => {
    expect(normalizeLoanInterest(100, undefined)).toBe(20)
    expect(normalizeLoanInterest(100, null)).toBe(20)
    expect(normalizeLoanInterest(100, 0)).toBe(20)
    expect(normalizeLoanInterest(100, 5)).toBe(20)
    expect(normalizeLoanInterest(100, 35)).toBe(35)
  })

  it('usa o percentual configurado', () => {
    expect(normalizeLoanInterest(100, 10, 50)).toBe(50)
    expect(normalizeLoanInterest(100, 60, 50)).toBe(60)
  })

  it('nunca gera juros negativo', () => {
    expect(normalizeLoanInterest(100, -30)).toBe(20)
  })
})

describe('sanitizeLoanInterestPercent', () => {
  it('nunca desce abaixo do piso de 5%', () => {
    expect(LOAN_MIN_INTEREST_PERCENT).toBe(5)
    expect(sanitizeLoanInterestPercent(0)).toBe(5)
    expect(sanitizeLoanInterestPercent(4)).toBe(5)
    expect(sanitizeLoanInterestPercent(20)).toBe(20)
  })

  it('cai no default quando ausente ou inválido', () => {
    expect(sanitizeLoanInterestPercent(null)).toBe(DEFAULT_LOAN_INTEREST_PERCENT)
    expect(sanitizeLoanInterestPercent(undefined)).toBe(DEFAULT_LOAN_INTEREST_PERCENT)
    expect(sanitizeLoanInterestPercent('abc')).toBe(DEFAULT_LOAN_INTEREST_PERCENT)
  })

  it('trunca decimais', () => {
    expect(sanitizeLoanInterestPercent(20.9)).toBe(20)
  })
})

describe('computeLoanDeduction', () => {
  it('abate a parcela até o restante', () => {
    expect(computeLoanDeduction(120, 20)).toBe(20)
    expect(computeLoanDeduction(10, 20)).toBe(10)
    expect(computeLoanDeduction(0, 20)).toBe(0)
  })

  it('parcela inválida vira no mínimo 1', () => {
    expect(computeLoanDeduction(10, 0)).toBe(1)
    expect(computeLoanDeduction(10, -5)).toBe(1)
  })

  it('quita uma dívida de 120 em 6 tarefas de 20', () => {
    let remaining = 120
    let count = 0
    while (remaining > 0 && count < 100) {
      remaining -= computeLoanDeduction(remaining, 20)
      count++
    }
    expect(remaining).toBe(0)
    expect(count).toBe(6)
  })
})

describe('validateLoanRewardInput', () => {
  it('aceita empréstimo válido', () => {
    expect(
      validateLoanRewardInput({
        type: 'loan',
        loanAmount: 100,
        loanInstallment: 20,
        loanInterest: 20,
      })
    ).toBeNull()
  })

  it('exige valor, parcela e juros mínimos', () => {
    expect(
      validateLoanRewardInput({ type: 'loan', loanAmount: 0, loanInstallment: 20, loanInterest: 20 })
    ).toMatch(/valor/)
    expect(
      validateLoanRewardInput({ type: 'loan', loanAmount: 100, loanInstallment: 0, loanInterest: 20 })
    ).toMatch(/parcela/)
    expect(
      validateLoanRewardInput({ type: 'loan', loanAmount: 100, loanInstallment: 20, loanInterest: 5 })
    ).toMatch(/juros/)
  })

  it('parcela não pode passar do total (valor + juros)', () => {
    expect(
      validateLoanRewardInput({ type: 'loan', loanAmount: 100, loanInstallment: 130, loanInterest: 20 })
    ).toMatch(/parcela/)
    expect(
      validateLoanRewardInput({ type: 'loan', loanAmount: 100, loanInstallment: 120, loanInterest: 20 })
    ).toBeNull()
  })

  it('respeita o percentual configurado', () => {
    expect(
      validateLoanRewardInput({
        type: 'loan',
        loanAmount: 100,
        loanInstallment: 20,
        loanInterest: 10,
        interestPercent: 5,
      })
    ).toBeNull()
    expect(
      validateLoanRewardInput({
        type: 'loan',
        loanAmount: 100,
        loanInstallment: 20,
        loanInterest: 10,
        interestPercent: 50,
      })
    ).toMatch(/juros/)
  })

  it('ignora recompensa comum', () => {
    expect(validateLoanRewardInput({ type: null })).toBeNull()
  })
})

describe('loanProgress', () => {
  it('calcula pts pagos e percentual', () => {
    expect(
      loanProgress({ initial_amount: 120, remaining_amount: 80, installment_amount: 20 })
    ).toEqual({ total: 120, remaining: 80, paid: 40, percent: 33 })
  })

  it('dívida zerada não divide por zero', () => {
    expect(
      loanProgress({ initial_amount: 0, remaining_amount: 0, installment_amount: 20 })
    ).toEqual({ total: 0, remaining: 0, paid: 0, percent: 0 })
  })

  it('quitação completa chega a 100%', () => {
    expect(
      loanProgress({ initial_amount: 120, remaining_amount: 0, installment_amount: 20 }).percent
    ).toBe(100)
  })
})

describe('loanTotalRepayment / applyLoanAmortization', () => {
  it('total = valor + juros', () => {
    expect(loanTotalRepayment(100, 20)).toBe(120)
  })

  it('aplica amortização permitindo saldo negativo', () => {
    const result = applyLoanAmortization({
      balance: 2,
      taskPoints: 5,
      remainingAmount: 120,
      installmentAmount: 20,
    })
    expect(result.deduction).toBe(20)
    expect(result.newRemaining).toBe(100)
    expect(result.newBalance).toBe(-13)
    expect(result.paid).toBe(false)
  })

  it('marca paid ao quitar', () => {
    const result = applyLoanAmortization({
      balance: 0,
      taskPoints: 10,
      remainingAmount: 15,
      installmentAmount: 20,
    })
    expect(result.deduction).toBe(15)
    expect(result.newRemaining).toBe(0)
    expect(result.paid).toBe(true)
  })
})
