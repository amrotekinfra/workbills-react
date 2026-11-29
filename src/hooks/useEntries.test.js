import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import { useEntries } from './useEntries'
import { supabase } from '../lib/supabase'
import { useStore, usePersistedStore } from '../store'

jest.mock('../lib/supabase', () => ({
  supabase: { from: jest.fn() },
  decodeEntry: row => ({ ...row, decoded: true }),
  encodeDesc: (description, { payMode } = {}) => `${description} | 💳 ${payMode || 'UPI'}`,
  fmtDate: date => date,
}))

jest.mock('../store', () => ({
  useStore: jest.fn(),
  usePersistedStore: jest.fn(),
}))

jest.mock('../lib/businessTools', () => ({
  addAuditEvent: jest.fn(),
}))

const makeWrapper = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return ({ children }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
}

describe('useEntries project-scoped saves', () => {
  let insert
  let select
  let addEntry
  let setSyncStatus

  beforeEach(() => {
    jest.clearAllMocks()
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })

    insert = jest.fn()
    select = jest.fn()
    const insertBuilder = {
      insert,
      select,
    }
    insert.mockReturnValue(insertBuilder)

    addEntry = jest.fn()
    setSyncStatus = jest.fn()
    useStore.mockReturnValue({
      user: null,
      role: 'owner',
      projectIds: ['project-7'],
      setEntries: jest.fn(),
      setCustomCats: jest.fn(),
      addEntry,
      patchEntry: jest.fn(),
      dropEntry: jest.fn(),
      setSyncStatus,
    })
    usePersistedStore.mockReturnValue({
      activeCompany: { id: 'company-1' },
      offlineQueue: [],
      addToOfflineQueue: jest.fn(),
      removeFromOfflineQueue: jest.fn(),
      updateOfflineQueueRow: jest.fn(),
    })
    supabase.from.mockReturnValue(insertBuilder)
  })

  test('inserts an expense on the assigned project and updates local state', async () => {
    const databaseRow = {
      id: 'expense-1',
      company_id: 'company-1',
      project_id: 'project-7',
      date: '29/11/2026',
      person: 'Murali',
      description: 'Daily wages | 💳 Cash',
      amount: 1000,
      category: 'Labour & Wages',
      status: 'approved',
    }
    select.mockResolvedValue({ data: [databaseRow], error: null })
    const { result } = renderHook(() => useEntries(), { wrapper: makeWrapper() })

    await act(async () => {
      await result.current.save({
        date: '29/11/2026',
        person: 'Murali',
        description: 'Daily wages',
        amount: 1000,
        category: 'Labour & Wages',
        payMode: 'Cash',
        projectId: 'project-7',
        partnerCode: 'S',
      })
    })

    expect(supabase.from).toHaveBeenCalledWith('expenses')
    expect(insert).toHaveBeenCalledWith([expect.objectContaining({
      company_id: 'company-1',
      project_id: 'project-7',
      person: 'Murali',
      amount: 1000,
      category: 'Labour & Wages',
    })])
    expect(addEntry).toHaveBeenCalledWith({ ...databaseRow, decoded: true })
  })

  test('rejects saves outside assigned projects before making an API request', async () => {
    const { result } = renderHook(() => useEntries(), { wrapper: makeWrapper() })

    await expect(result.current.save({
      date: '29/11/2026',
      person: 'Murali',
      amount: 1000,
      category: 'Labour & Wages',
    })).rejects.toThrow('You can only add entries to your assigned project.')

    expect(supabase.from).not.toHaveBeenCalled()
    expect(setSyncStatus).toHaveBeenCalledWith('err')
  })

  test('submits employee expenses for approval without attributing them to a partner', async () => {
    useStore.mockReturnValue({
      user: { id: 'employee-1' },
      role: 'employee',
      projectIds: ['project-7'],
      setEntries: jest.fn(),
      setCustomCats: jest.fn(),
      addEntry,
      patchEntry: jest.fn(),
      dropEntry: jest.fn(),
      setSyncStatus,
    })
    select.mockResolvedValue({
      data: [{
        id: 'expense-2',
        company_id: 'company-1',
        project_id: 'project-7',
        date: '29/11/2026',
        person: 'Murali',
        description: 'Daily wages | 💳 Cash',
        amount: 35000,
        category: 'Labour & Wages',
        status: 'pending',
        approval_required: true,
        partner: null,
        created_by: 'employee-1',
      }],
      error: null,
    })
    const { result } = renderHook(() => useEntries(), { wrapper: makeWrapper() })

    await act(async () => {
      await result.current.save({
        date: '29/11/2026',
        person: 'Murali',
        description: 'Daily wages',
        amount: 35000,
        category: 'Labour & Wages',
        payMode: 'Cash',
        projectId: 'project-7',
        partnerCode: 'S',
      })
    })

    expect(insert).toHaveBeenCalledWith([expect.objectContaining({
      company_id: 'company-1',
      project_id: 'project-7',
      created_by: 'employee-1',
      status: 'pending',
      approval_required: true,
      partner: null,
    })])
  })

  test('auto-approves employee expenses at the configured company threshold', async () => {
    useStore.mockReturnValue({
      user: { id: 'employee-1' },
      role: 'employee',
      projectIds: ['project-7'],
      setEntries: jest.fn(),
      setCustomCats: jest.fn(),
      addEntry,
      patchEntry: jest.fn(),
      dropEntry: jest.fn(),
      setSyncStatus,
    })
    usePersistedStore.mockReturnValue({
      activeCompany: { id: 'company-1', employee_auto_approval_limit: 25000 },
      offlineQueue: [],
      addToOfflineQueue: jest.fn(),
      removeFromOfflineQueue: jest.fn(),
      updateOfflineQueueRow: jest.fn(),
    })
    select.mockResolvedValue({
      data: [{
        id: 'expense-3',
        company_id: 'company-1',
        project_id: 'project-7',
        date: '29/11/2026',
        person: 'Murali',
        description: 'Daily wages | 💳 Cash',
        amount: 25000,
        category: 'Labour & Wages',
        status: 'approved',
        approval_required: false,
        partner: null,
        created_by: 'employee-1',
      }],
      error: null,
    })
    const { result } = renderHook(() => useEntries(), { wrapper: makeWrapper() })

    await act(async () => {
      await result.current.save({
        date: '29/11/2026',
        person: 'Murali',
        description: 'Daily wages',
        amount: 25000,
        category: 'Labour & Wages',
        payMode: 'Cash',
        projectId: 'project-7',
        partnerCode: 'S',
      })
    })

    expect(insert).toHaveBeenCalledWith([expect.objectContaining({
      amount: 25000,
      status: 'approved',
      approval_required: false,
      partner: null,
    })])
  })
})
