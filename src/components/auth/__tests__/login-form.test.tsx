import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { LoginForm } from '@/components/auth/login-form'

vi.mock('@/actions/auth', () => ({
  login: vi.fn(async () => ({ ok: true, redirectTo: '/dashboard/admin', data: { userId: 'u1', loginIdentifier: 'admin', displayName: 'Admin', avatarUrl: null, role: 'ADMIN' } })),
}))

vi.mock('@/utils/recent-accounts', () => ({
  getRecentAccounts: vi.fn(async () => []),
  saveRecentAccount: vi.fn(async () => undefined),
  removeRecentAccount: vi.fn(async () => undefined),
}))

describe('LoginForm', () => {
  it('renderiza o formulário de login', () => {
    render(<LoginForm />)
    expect(screen.getByRole('button', { name: /entrar/i })).toBeInTheDocument()
    expect(screen.getByPlaceholderText(/nome de usuário/i)).toBeInTheDocument()
  })
})
