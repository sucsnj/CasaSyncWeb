import { describe, it, expect } from 'vitest'
import {
  normalizeAlertText,
  hasTypedAlertConfirmation,
  alertTargetWords,
  communicadoTargetWords,
} from '@/utils/alert-queue'
import {
  firstComunicadoOccurrence,
  nextComunicadoOccurrence,
  skipMissedComunicadoOccurrences,
  COMUNICADO_DEFAULT_WEEKDAYS,
} from '@/utils/comunicados'

describe('normalizeAlertText', () => {
  it('lowercase e remove acentos/não-letras', () => {
    expect(normalizeAlertText('Olá, Mundo! 123')).toBe('ola mundo')
  })
  it('colapsa espaços', () => {
    expect(normalizeAlertText('a   b')).toBe('a b')
  })
})

describe('hasTypedAlertConfirmation', () => {
  it('exige as palavras-alvo na ordem', () => {
    const title = 'recolher lixo antes jantar cozinha banheiro quintal'
    const description = ''
    const targets = communicadoTargetWords(title, description)
    expect(targets.length).toBeGreaterThan(0)
    expect(hasTypedAlertConfirmation(targets.join(' '), title, description)).toBe(true)
    expect(hasTypedAlertConfirmation(targets.slice(0, targets.length - 1).join(' '), title, description)).toBe(false)
  })
  it('ignora números/símbolos na digitação', () => {
    const title = 'recolher lixo antes jantar cozinha'
    const description = ''
    const targets = communicadoTargetWords(title, description)
    const typed = targets.map((w) => w + '123').join(' ')
    expect(hasTypedAlertConfirmation(typed, title, description)).toBe(true)
  })
})

describe('alertTargetWords', () => {
  it('retorna palavras com 4+ letras', () => {
    const words = alertTargetWords('recolher o lixo antes do jantar na cozinha')
    for (const w of words) expect(w.length).toBeGreaterThanOrEqual(4)
  })
})

describe('communicadoTargetWords', () => {
  it('retorna até 3 palavras-alvo', () => {
    const words = communicadoTargetWords('recolher o lixo antes do jantar na cozinha', '')
    expect(words.length).toBeLessThanOrEqual(3)
  })
})

describe('agendamento de comunicado (âncora por ocorrência)', () => {
  const tz = 'America/Recife'
  const schedule = {
    repeatsTotal: 3,
    repeatIntervalDays: 1,
    repeatWeekdays: COMUNICADO_DEFAULT_WEEKDAYS,
    repeatTime: '08:00',
  }

  it('firstComunicadoOccurrence: dia agendado com horário já passado retorna now', () => {
    const now = new Date('2026-06-10T12:00:00-03:00')
    const occ = firstComunicadoOccurrence(now, schedule, tz)
    expect(occ.getTime()).toBe(now.getTime())
  })

  it('atraso na confirmação não desloca a agenda (próxima a partir da ocorrência)', () => {
    const occurrence = new Date('2026-06-10T08:00:00-03:00')
    const next = nextComunicadoOccurrence(occurrence, schedule, tz)
    expect(next.getTime()).toBe(new Date('2026-06-11T08:00:00-03:00').getTime())
  })

  it('skipMissedComunicadoOccurrences pula ocorrências perdidas', () => {
    const occurrence = new Date('2026-06-10T08:00:00-03:00')
    const now = new Date('2026-06-13T12:00:00-03:00')
    const handled = skipMissedComunicadoOccurrences(occurrence, schedule, tz, now)
    expect(handled.getTime()).toBeLessThanOrEqual(now.getTime())
    const next = nextComunicadoOccurrence(handled, schedule, tz)
    expect(next.getTime()).toBeGreaterThan(now.getTime())
  })
})
