import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { CountBadge } from '@/components/ui/count-badge'

describe('CountBadge', () => {
  it('renderiza a contagem', () => {
    render(<CountBadge count={5} />)
    expect(screen.getByText('5')).toBeInTheDocument()
  })
  it('aceita className extra', () => {
    const { container } = render(<CountBadge count={0} className="custom" />)
    expect(container.firstChild).toHaveClass('custom')
  })
})
