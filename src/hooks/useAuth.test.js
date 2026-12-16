import { act, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useAuth } from './useAuth'
import { supabase } from '../lib/supabase'
import { findCompanyForUser } from '../lib/authCompany'
import { useStore, usePersistedStore } from '../store'

const mockNavigate = jest.fn()

jest.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
}))

jest.mock('../lib/supabase', () => ({
  SUPER_ADMIN_EMAIL: '',
  TEST_EMAIL: 'user@example.com',
  supabase: {
    auth: {
      getSession: jest.fn(),
      signOut: jest.fn().mockResolvedValue({}),
      onAuthStateChange: jest.fn(() => ({ data: { subscription: { unsubscribe: jest.fn() } } })),
    },
  },
}))

jest.mock('../lib/authCompany', () => ({
  findCompanyForUser: jest.fn(),
}))

jest.mock('../store', () => ({
  useStore: jest.fn(),
  usePersistedStore: jest.fn(),
}))

describe('useAuth session and logout handling', () => {
  let storeActions
  let persistedActions
  let queryClient

  beforeEach(() => {
    jest.clearAllMocks()
    storeActions = {
      setUser: jest.fn(),
      setRole: jest.fn(),
      setProjectIds: jest.fn(),
      setIsDemo: jest.fn(),
      setEntries: jest.fn(),
      setCustomCats: jest.fn(),
      setIncomes: jest.fn(),
      setVendorLedger: jest.fn(),
      setEditingId: jest.fn(),
      setEditingIncomeId: jest.fn(),
      setPanel: jest.fn(),
      setAuthReady: jest.fn(),
    }
    persistedActions = {
      setActiveCompany: jest.fn(),
      clearActiveCompany: jest.fn(),
    }
    useStore.mockReturnValue(storeActions)
    usePersistedStore.mockReturnValue(persistedActions)
    queryClient = new QueryClient()
    queryClient.setQueryData(['entries', 'co-1'], [{ id: '1' }])
  })

  const makeWrapper = () => ({ children }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )

  test('deduplicates concurrent initAuth/SIGNED_IN handling and does not log user emails', async () => {
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {})
    let authHandler
    supabase.auth.onAuthStateChange.mockImplementation(cb => {
      authHandler = cb
      return { data: { subscription: { unsubscribe: jest.fn() } } }
    })
    supabase.auth.getSession.mockResolvedValue({
      data: { session: { user: { id: 'u1', email: 'secret@example.com' } } },
    })
    findCompanyForUser.mockResolvedValue({ id: 'co-1', name: 'Co' })

    const { result } = renderHook(() => useAuth(), { wrapper: makeWrapper() })

    await act(async () => {
      jest.useFakeTimers()
      const initPromise = result.current.initAuth()
      authHandler('SIGNED_IN', { user: { id: 'u1', email: 'secret@example.com' } })
      jest.runAllTimers()
      await initPromise
      jest.useRealTimers()
    })

    expect(findCompanyForUser).toHaveBeenCalledTimes(1)
    expect(storeActions.setAuthReady).toHaveBeenCalledWith(false)
    expect(logSpy).not.toHaveBeenCalled()
    logSpy.mockRestore()
  })

  test('logout clears all store slices, active editing state, and React Query cache', () => {
    const clearSpy = jest.spyOn(queryClient, 'clear')
    const { result } = renderHook(() => useAuth(), { wrapper: makeWrapper() })

    act(() => {
      result.current.logout()
    })

    expect(storeActions.setEntries).toHaveBeenCalledWith([])
    expect(storeActions.setCustomCats).toHaveBeenCalledWith([])
    expect(storeActions.setIncomes).toHaveBeenCalledWith([])
    expect(storeActions.setVendorLedger).toHaveBeenCalledWith([])
    expect(storeActions.setEditingId).toHaveBeenCalledWith(null)
    expect(storeActions.setEditingIncomeId).toHaveBeenCalledWith(null)
    expect(storeActions.setPanel).toHaveBeenCalledWith('entries')
    expect(persistedActions.clearActiveCompany).toHaveBeenCalledTimes(1)
    expect(clearSpy).toHaveBeenCalledTimes(1)
    expect(mockNavigate).toHaveBeenCalledWith('/', { replace: true })
  })
})
