import { useState } from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { ColorPicker, IconPicker } from '@/components/ui/IconPicker'

afterEach(() => cleanup())

function Harness() {
  const [icon, setIcon] = useState('home')
  const [color, setColor] = useState('#DDE9F7')
  return (
    <div>
      <IconPicker label="Ikon uji" value={icon} onChange={setIcon} previewColor={color} />
      <ColorPicker label="Warna uji" value={color} onChange={setColor} />
      <output data-testid="picked-icon">{icon}</output>
      <output data-testid="picked-color">{color}</output>
    </div>
  )
}

describe('visual IconPicker and ColorPicker', () => {
  it('opens the visual icon grid, filters by search query, and selects a Lucide icon', async () => {
    const user = userEvent.setup()
    render(<Harness />)

    const trigger = screen.getByRole('button', { name: /Rumah/ })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    await user.click(trigger)

    const search = screen.getByPlaceholderText(/Cari ikon/)
    await user.type(search, 'kopi')
    const coffeeOption = screen.getByRole('option', { name: 'Kopi & Jajan' })
    await user.click(coffeeOption)

    expect(screen.getByTestId('picked-icon')).toHaveTextContent('coffee')
  })

  it('switches to Emoji tab and selects an emoji icon', async () => {
    const user = userEvent.setup()
    render(<Harness />)

    await user.click(screen.getByRole('button', { name: /Rumah/ }))
    await user.click(screen.getByRole('tab', { name: /Emoji/ }))
    await user.click(screen.getByRole('option', { name: /Emoji ☕/ }))

    expect(screen.getByTestId('picked-icon')).toHaveTextContent('emoji:☕')
  })

  it('selects a Warm Clay swatch in ColorPicker', async () => {
    const user = userEvent.setup()
    render(<Harness />)

    await user.click(screen.getByRole('radio', { name: 'Warna #DCEEE0' }))
    expect(screen.getByTestId('picked-color')).toHaveTextContent('#DCEEE0')
  })
})
