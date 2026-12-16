import { act, render, screen } from '@testing-library/react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { useStore, usePersistedStore } from '../store'
import PwaStatus from './PwaStatus'

jest.mock('virtual:pwa-register/react', () => ({
  useRegisterSW: jest.fn(),
}), { virtual: true })

jest.mock('../store', () => ({
  useStore: jest.fn(),
  usePersistedStore: jest.fn(),
}))

jest.mock('../lib/sentry', () => ({
  captureMessage: jest.fn(),
}))

jest.mock('../hooks/useI18n', () => ({
  useI18n: () => ({ t: key => key }),
}))

describe('PwaStatus automatic updates', () => {
  let updateServiceWorker
  let storeState
  let registerOptions

  beforeEach(() => {
    jest.useFakeTimers()
    window.matchMedia = jest.fn(() => ({ matches: true }))
    updateServiceWorker = jest.fn()
    storeState = { editingId: null, editingIncomeId: null, panel: 'entries' }
    useStore.mockReturnValue(storeState)
    usePersistedStore.mockImplementation(selector => selector({
      offlineQueue: [],
      removeFromOfflineQueue: jest.fn(),
      resetOfflineQueueRetries: jest.fn(),
    }))
    useRegisterSW.mockImplementation(options => {
      registerOptions = options
      return {
        needRefresh: [true, jest.fn()],
        updateServiceWorker,
      }
    })
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  test('automatically updates from a safe panel', () => {
    render(<PwaStatus />)

    expect(screen.getByText('Updating WorkBills…')).toBeInTheDocument()
    act(() => jest.advanceTimersByTime(1200))

    expect(updateServiceWorker).toHaveBeenCalledWith(true)
  })

  test('waits until an open entry form is closed', () => {
    storeState.panel = 'add'
    const { rerender } = render(<PwaStatus />)

    expect(screen.queryByText('Update ready — finish your current task first')).not.toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    act(() => jest.advanceTimersByTime(2000))
    expect(updateServiceWorker).not.toHaveBeenCalled()

    storeState.panel = 'entries'
    rerender(<PwaStatus />)
    expect(screen.getByRole('status', { name: 'Updating WorkBills' })).toBeInTheDocument()
    act(() => jest.advanceTimersByTime(1200))

    expect(updateServiceWorker).toHaveBeenCalledWith(true)
  })

  test('checks for a new service worker on startup, periodically, and when returning to the app', async () => {
    const update = jest.fn().mockResolvedValue(undefined)
    render(<PwaStatus />)

    act(() => registerOptions.onRegisteredSW('/sw.js', { update }))
    expect(update).toHaveBeenCalledTimes(1)
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    update.mockClear()
    act(() => window.dispatchEvent(new Event('focus')))
    expect(update).toHaveBeenCalledTimes(1)
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    update.mockClear()
    act(() => jest.advanceTimersByTime(60_000))
    expect(update).toHaveBeenCalledTimes(1)
  })
})
