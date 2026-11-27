import { fireEvent, render, screen } from '@testing-library/react'
import { useRef, useState } from 'react'
import { useDialogAccessibility } from './useDialogAccessibility'

function DialogHarness({ onClose }) {
  const [isOpen, setIsOpen] = useState(true)
  const dialogRef = useRef(null)
  useDialogAccessibility(isOpen, dialogRef, onClose)

  return isOpen ? (
    <div ref={dialogRef} role="dialog" tabIndex={-1}>
      <button>First</button>
      <button onClick={() => setIsOpen(false)}>Last</button>
    </div>
  ) : null
}

describe('useDialogAccessibility', () => {
  test('focuses the first control and traps Tab navigation', () => {
    render(<DialogHarness onClose={jest.fn()} />)
    const first = screen.getByRole('button', { name: 'First' })
    const last = screen.getByRole('button', { name: 'Last' })

    expect(first).toHaveFocus()
    fireEvent.keyDown(last, { key: 'Tab' })
    expect(first).toHaveFocus()
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true })
    expect(last).toHaveFocus()
  })

  test('calls close on Escape and returns focus to the opener', () => {
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    opener.focus()
    const onClose = jest.fn()
    const { unmount } = render(<DialogHarness onClose={onClose} />)

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)

    unmount()
    expect(opener).toHaveFocus()
    opener.remove()
  })
})