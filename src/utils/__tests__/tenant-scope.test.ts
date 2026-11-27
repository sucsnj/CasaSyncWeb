import { describe, it, expect, vi, beforeEach } from 'vitest'

const getSessionProfileMock = vi.fn()
const createAdminClientMock = vi.fn()

vi.mock('@/utils/house', () => ({
  getSessionProfile: (...args: unknown[]) => getSessionProfileMock(...args),
}))

vi.mock('@/utils/supabase/admin', () => ({
  createAdminClient: () => createAdminClientMock(),
}))

import { assertHouseAccess } from '@/utils/tenant-scope'

describe('assertHouseAccess', () => {
  beforeEach(() => {
    getSessionProfileMock.mockReset()
    createAdminClientMock.mockReset()
  })

  it('bloqueia quando não há sessão', async () => {
    getSessionProfileMock.mockResolvedValue({ user: null, profile: null })
    const r = await assertHouseAccess('house-1')
    expect(r.ok).toBe(false)
  })

  it('bloqueia cross-tenant (não é membro)', async () => {
    getSessionProfileMock.mockResolvedValue({ user: { id: 'u1' }, profile: { user_role: 'ADMIN' } })
    createAdminClientMock.mockReturnValue({
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null }),
            }),
          }),
        }),
      }),
    })
    const r = await assertHouseAccess('house-2')
    expect(r.ok).toBe(false)
  })

  it('permite membro da casa', async () => {
    getSessionProfileMock.mockResolvedValue({ user: { id: 'u1' }, profile: { user_role: 'ADMIN' } })
    createAdminClientMock.mockReturnValue({
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: { role: 'ADMIN' } }),
            }),
          }),
        }),
      }),
    })
    const r = await assertHouseAccess('house-1')
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.role).toBe('ADMIN')
      expect(r.userId).toBe('u1')
      expect(r.houseId).toBe('house-1')
    }
  })

  it('bloqueia role mismatch', async () => {
    getSessionProfileMock.mockResolvedValue({ user: { id: 'u1' }, profile: { user_role: 'ADMIN' } })
    createAdminClientMock.mockReturnValue({
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: { role: 'DEPENDENT' } }),
            }),
          }),
        }),
      }),
    })
    const r = await assertHouseAccess('house-1')
    expect(r.ok).toBe(false)
  })
})
