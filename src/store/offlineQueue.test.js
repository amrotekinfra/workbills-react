jest.mock('../lib/supabase', () => ({
  P_CODES: {},
}))

import { usePersistedStore } from './index'

describe('offline queue', () => {
  beforeEach(() => {
    localStorage.clear()
    usePersistedStore.setState({ offlineQueue: [] })
  })

  it('deduplicates queued entries by stable id', () => {
    const row = { id: 'offline-1', person: 'Raju', amount: 500 }
    usePersistedStore.getState().addToOfflineQueue(row)
    usePersistedStore.getState().addToOfflineQueue(row)

    expect(usePersistedStore.getState().offlineQueue).toHaveLength(1)
  })

  it('tracks retries and resets them for a manual retry', () => {
    usePersistedStore.getState().addToOfflineQueue({
      id: 'offline-2',
      person: 'Suresh',
      amount: 900,
    })
    usePersistedStore.getState().updateOfflineQueueRow('offline-2', {
      retryCount: 3,
      lastError: 'network',
    })
    expect(usePersistedStore.getState().offlineQueue[0]).toMatchObject({
      retryCount: 3,
      lastError: 'network',
    })

    usePersistedStore.getState().resetOfflineQueueRetries()
    expect(usePersistedStore.getState().offlineQueue[0]).toMatchObject({
      retryCount: 0,
      nextRetryAt: 0,
      lastError: null,
    })
  })

  it('can remove only the requested queued row', () => {
    usePersistedStore.getState().addToOfflineQueue({ id: 'offline-a', person: 'A' })
    usePersistedStore.getState().addToOfflineQueue({ id: 'offline-b', person: 'B' })
    usePersistedStore.getState().removeFromOfflineQueue('offline-a')

    expect(usePersistedStore.getState().offlineQueue.map(row => row.id)).toEqual(['offline-b'])
  })
})
