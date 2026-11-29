import { fireEvent, render, screen } from '@testing-library/react'
import { ErrorBoundary } from './ErrorBoundary'

function Bomb({ shouldThrow }) {
  if (shouldThrow) throw new Error('Panel exploded')
  return <div>Healthy panel</div>
}

describe('ErrorBoundary recovery', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  test('provides a working escape action and resets when resetKey changes', () => {
    const onGoBack = jest.fn()
    const { rerender } = render(
      <ErrorBoundary resetKey="broken" compact onGoBack={onGoBack} goBackLabel="Back to Entries">
        <Bomb shouldThrow />
      </ErrorBoundary>
    )

    expect(screen.getByText('Something went wrong')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Back to Entries/ }))
    expect(onGoBack).toHaveBeenCalledTimes(1)

    rerender(
      <ErrorBoundary resetKey="healthy" compact onGoBack={onGoBack} goBackLabel="Back to Entries">
        <Bomb shouldThrow={false} />
      </ErrorBoundary>
    )

    expect(screen.getByText('Healthy panel')).toBeInTheDocument()
  })
})
