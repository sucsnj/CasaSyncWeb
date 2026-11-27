import { describe, it, expect } from 'vitest'
import {
  attachmentExtension,
  attachmentTypeFromName,
  isAllowedAttachmentType,
  attachmentKind,
  isLinkAttachmentType,
  attachmentLinkHost,
  formatAttachmentSize,
  TASK_ATTACHMENT_MAX_BYTES,
  LINK_ATTACHMENT_TYPE,
} from '@/utils/task-attachment'

describe('task-attachment', () => {
  it('attachmentExtension extrai extensão lowercase', () => {
    expect(attachmentExtension('Foo.PDF')).toBe('pdf')
    expect(attachmentExtension('noext')).toBe('noext')
  })
  it('attachmentTypeFromName resolve MIME conhecido ou vazio', () => {
    expect(attachmentTypeFromName('a.png')).toBe('image/png')
    expect(attachmentTypeFromName('a.xyz')).toBe('')
  })
  it('isAllowedAttachmentType', () => {
    expect(isAllowedAttachmentType('image/png')).toBe(true)
    expect(isAllowedAttachmentType('text/html')).toBe(true)
    expect(isAllowedAttachmentType('application/x-evil')).toBe(false)
    expect(isAllowedAttachmentType(null)).toBe(false)
  })
  it('attachmentKind', () => {
    expect(attachmentKind('image/png')).toBe('image')
    expect(attachmentKind('text/html')).toBe('html')
    expect(attachmentKind('text/url')).toBe('link')
    expect(attachmentKind(null)).toBe('image')
  })
  it('isLinkAttachmentType', () => {
    expect(isLinkAttachmentType('text/url')).toBe(true)
    expect(isLinkAttachmentType('image/png')).toBe(false)
  })
  it('attachmentLinkHost extrai host', () => {
    expect(attachmentLinkHost('https://example.com/path')).toBe('example.com')
  })
  it('formatAttachmentSize', () => {
    expect(formatAttachmentSize(1024)).toBe('1 KB')
  })
  it('constantes', () => {
    expect(TASK_ATTACHMENT_MAX_BYTES).toBeGreaterThan(0)
    expect(LINK_ATTACHMENT_TYPE).toBe('text/url')
  })
})
