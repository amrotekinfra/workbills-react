import { act, fireEvent, render, screen } from '@testing-library/react'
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

  test('automatically updates across browse panels without waiting for sign-out', () => {
    storeState.panel = 'subs'
    render(<PwaStatus />)

    expect(screen.getByText('Updating WorkBills…')).toBeInTheDocument()
    act(() => jest.advanceTimersByTime(1200))

    expect(updateServiceWorker).toHaveBeenCalledWith(true)
  })

  test('shows an Update now banner during an open form and applies immediately when tapped', () => {
    storeState.panel = 'add'
    const { rerender } = render(<PwaStatus />)

    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Update available' })).toBeInTheDocument()
    act(() => jest.advanceTimersByTime(2000))
    expect(updateServiceWorker).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Update now' }))
    expect(updateServiceWorker).toHaveBeenCalledWith(true)

    updateServiceWorker.mockClear()
    storeState.panel = 'entries'
    rerender(<PwaStatus />)
    expect(screen.getByRole('status', { name: 'Updating WorkBills' })).toBeInTheDocument()
    act(() => jest.advanceTimersByTime(1200))

    expect(updateServiceWorker).toHaveBeenCalledWith(true)
  })

  test('checks for a new service worker on startup, periodically, pageshow, and focus', async () => {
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
    act(() => window.dispatchEvent(new Event('pageshow')))
    expect(update).toHaveBeenCalledTimes(1)
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    update.mockClear()
    act(() => jest.advanceTimersByTime(60_000))
    expect(update).toHaveBeenCalledTimes(1)
  })

  test('opens offline queue dialog when wb-open-offline-queue is dispatched', () => {
    usePersistedStore.mockImplementation(selector => selector({
      offlineQueue: [{ id: 'q-1', person: 'Ravi', retryCount: 0 }],
      removeFromOfflineQueue: jest.fn(),
      resetOfflineQueueRetries: jest.fn(),
    }))
    render(<PwaStatus />)

    expect(screen.queryByRole('dialog', { name: 'Offline queue' })).not.toBeInTheDocument()
    act(() => window.dispatchEvent(new Event('wb-open-offline-queue')))
    expect(screen.getByRole('dialog', { name: 'Offline queue' })).toBeInTheDocument()
    expect(screen.getByText('Ravi')).toBeInTheDocument()
  })
})
