import { Suspense } from 'react'
import { render, screen } from '@testing-library/react'
import { isChunkLoadError, lazyWithRetry } from './lazyWithRetry'

describe('lazyWithRetry', () => {
  test('detects dynamic chunk loading errors', () => {
    expect(isChunkLoadError(new Error('Failed to fetch dynamically imported module: /assets/AppShell.js'))).toBe(true)
    expect(isChunkLoadError(new Error('Importing a module script failed.'))).toBe(true)
    expect(isChunkLoadError(new Error('Regular runtime error'))).toBe(false)
  })

  test('retries a transient module import failure once and renders cleanly', async () => {
    const importer = jest.fn()
      .mockRejectedValueOnce(new Error('Failed to fetch dynamically imported module'))
      .mockResolvedValueOnce({ default: () => <div>Recovered screen</div> })

    const Recovered = lazyWithRetry(importer)
    render(
      <Suspense fallback={<div>Loading…</div>}>
        <Recovered />
      </Suspense>
    )

    expect(await screen.findByText('Recovered screen')).toBeInTheDocument()
    expect(importer).toHaveBeenCalledTimes(2)
  })
})
