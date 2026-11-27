import { describe, it, expect, vi, beforeEach } from 'vitest'

const { nativeMock, credStore } = vi.hoisted(() => {
  const credStore = new Map<string, { username: string; password: string }>()
  const nativeMock = {
    isAvailable: vi.fn(async () => ({ isAvailable: true, biometryType: 3 })),
    setCredentials: vi.fn(async (opts: { server: string; username: string; password: string }) => {
      credStore.set(opts.server, { username: opts.username, password: opts.password })
    }),
    verifyIdentity: vi.fn(async () => undefined),
    getCredentials: vi.fn(async (opts: { server: string }) => {
      const c = credStore.get(opts.server)
      if (!c) throw new Error('No protected credentials found')
      return c
    }),
    deleteCredentials: vi.fn(async (opts: { server: string }) => {
      credStore.delete(opts.server)
    }),
  }
  return { nativeMock, credStore }
})

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' },
}))

vi.mock('@capgo/capacitor-native-biometric', () => ({
  NativeBiometric: nativeMock,
}))

import { biometricVault } from '@/utils/biometric-vault'

describe('biometricVault multi-conta (mapa JSON)', () => {
  beforeEach(() => {
    credStore.clear()
    vi.clearAllMocks()
    nativeMock.isAvailable.mockResolvedValue({ isAvailable: true, biometryType: 3 })
    nativeMock.verifyIdentity.mockResolvedValue(undefined)
  })

  it('isAvailable retorna ok quando nativo disponível', async () => {
    const r = await biometricVault.isAvailable()
    expect(r.ok).toBe(true)
  })

  it('saveToken de duas contas não sobrescreve a anterior', async () => {
    expect((await biometricVault.saveToken('u1', 'pwd1')).ok).toBe(true)
    expect((await biometricVault.saveToken('u2', 'pwd2')).ok).toBe(true)

    const creds = await nativeMock.getCredentials({ server: 'casasync:vault' })
    const map = JSON.parse(creds.password)
    expect(map).toEqual({ u1: 'pwd1', u2: 'pwd2' })
  })

  it('verifyAndGetToken retorna a senha do userId correto', async () => {
    await biometricVault.saveToken('u1', 'pwd1')
    await biometricVault.saveToken('u2', 'pwd2')

    const p1 = await biometricVault.verifyAndGetToken('u1')
    const p2 = await biometricVault.verifyAndGetToken('u2')
    expect(p1).toBe('pwd1')
    expect(p2).toBe('pwd2')
  })

  it('verifyAndGetToken retorna null para userId inexistente', async () => {
    await biometricVault.saveToken('u1', 'pwd1')
    const p = await biometricVault.verifyAndGetToken('ghost')
    expect(p).toBeNull()
  })

  it('deleteToken remove apenas a conta indicada', async () => {
    await biometricVault.saveToken('u1', 'pwd1')
    await biometricVault.saveToken('u2', 'pwd2')

    await biometricVault.deleteToken('u1')

    const creds = await nativeMock.getCredentials({ server: 'casasync:vault' })
    const map = JSON.parse(creds.password)
    expect(map).toEqual({ u2: 'pwd2' })
  })

  it('deleteToken esvazia o cofre quando última conta removida', async () => {
    await biometricVault.saveToken('u1', 'pwd1')
    await biometricVault.deleteToken('u1')

    await expect(nativeMock.getCredentials({ server: 'casasync:vault' })).rejects.toThrow()
    expect(nativeMock.deleteCredentials).toHaveBeenCalled()
  })

  it('verifyAndGetToken retorna null quando verifyIdentity lança', async () => {
    nativeMock.verifyIdentity.mockRejectedValueOnce(new Error('canceled'))
    await biometricVault.saveToken('u1', 'pwd1')
    const p = await biometricVault.verifyAndGetToken('u1')
    expect(p).toBeNull()
  })
})
