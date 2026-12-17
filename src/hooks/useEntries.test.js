import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import { registerToast, useEntries } from './useEntries'
import { supabase } from '../lib/supabase'
import { useStore, usePersistedStore } from '../store'

jest.mock('../lib/supabase', () => ({
  supabase: { from: jest.fn(), channel: jest.fn(), rpc: jest.fn(), storage: { from: jest.fn() } },
  decodeEntry: row => ({ ...row, decoded: true }),
  encodeDesc: (description, { payMode } = {}) => `${description} | 💳 ${payMode || 'UPI'}`,
  fmtDate: date => date,
}))

jest.mock('../store', () => ({
  useStore: jest.fn(),
  usePersistedStore: jest.fn(),
}))
useStore.getState = jest.fn()

jest.mock('../lib/businessTools', () => ({
  addAuditEvent: jest.fn(),
}))

const makeReadQuery = responseForOffset => {
  let offset = 0
  const query = {}
  for (const method of ['select', 'eq', 'order', 'in', 'is']) {
    query[method] = jest.fn(() => query)
  }
  query.range = jest.fn((start) => {
    offset = start
    return query
  })
  query.then = (resolve, reject) => Promise.resolve(responseForOffset(offset)).then(resolve, reject)
  return query
}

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
  let alertToast

  beforeEach(() => {
    jest.clearAllMocks()
    alertToast = jest.fn()
    registerToast(alertToast)
    useStore.getState.mockReturnValue({ entries: [] })
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
    supabase.rpc.mockReset()
    supabase.storage.from.mockReset()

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

  test('loads all expense history across API pages', async () => {
    const firstPage = Array.from({ length: 500 }, (_, index) => ({ id: `expense-${index}` }))
    const secondPage = [{ id: 'expense-500' }]
    const expenseQuery = makeReadQuery(offset => ({
      data: offset === 0 ? firstPage : secondPage,
      error: null,
    }))
    const categoriesQuery = makeReadQuery(() => ({ data: [], error: null }))
    const setEntries = jest.fn()
    useStore.mockReturnValue({
      user: { id: 'owner-1' },
      role: 'owner',
      projectIds: ['project-7'],
      setEntries,
      setCustomCats: jest.fn(),
      addEntry,
      patchEntry: jest.fn(),
      dropEntry: jest.fn(),
      setSyncStatus,
    })
    supabase.from.mockImplementation(table =>
      table === 'expenses' ? expenseQuery : categoriesQuery
    )

    renderHook(() => useEntries(), { wrapper: makeWrapper() })

    await waitFor(() => expect(setEntries).toHaveBeenCalledWith(
      expect.arrayContaining([{ id: 'expense-500', decoded: true }])
    ))
    expect(expenseQuery.range.mock.calls).toEqual([[0, 499], [500, 999]])
    expect(expenseQuery.in).toHaveBeenCalledWith('project_id', ['project-7'])
  })

  test('notifies owners and partners when a pending expense arrives in realtime', () => {
    const channel = {
      on: jest.fn(),
      subscribe: jest.fn(),
    }
    channel.on.mockReturnValue(channel)
    channel.subscribe.mockReturnValue(channel)
    supabase.channel.mockReturnValue(channel)
    useStore.mockReturnValue({
      user: null,
      role: 'owner',
      projectIds: [],
      setEntries: jest.fn(),
      setCustomCats: jest.fn(),
      addEntry,
      patchEntry: jest.fn(),
      dropEntry: jest.fn(),
      setSyncStatus,
    })
    usePersistedStore.mockReturnValue({
      activeCompany: { id: 'company-1' },
      locale: 'te',
      offlineQueue: [],
    })
    const { result } = renderHook(() => useEntries(), { wrapper: makeWrapper() })
    act(() => result.current.startRealtime())
    const onChange = channel.on.mock.calls[0][2]

    act(() => onChange({
      eventType: 'INSERT',
      new: { id: 'expense-new', person: 'Ravi', amount: 35000, status: 'pending' },
    }))

    expect(addEntry).toHaveBeenCalledWith(expect.objectContaining({ id: 'expense-new' }))
    expect(alertToast).toHaveBeenCalledWith('🔔 Ravi యొక్క కొత్త ఖర్చు ఆమోదం కోసం వేచి ఉంది')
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
      status: 'pending',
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

  test('preserves a linked cash advance when an expense is queued offline', async () => {
    const addToOfflineQueue = jest.fn()
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
    useStore.mockReturnValue({
      user: null,
      role: 'employee',
      projectIds: [],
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
      addToOfflineQueue,
      removeFromOfflineQueue: jest.fn(),
      updateOfflineQueueRow: jest.fn(),
    })
    const { result } = renderHook(() => useEntries(), { wrapper: makeWrapper() })

    await act(async () => {
      await result.current.save({
        date: '29/11/2026',
        person: 'Murali',
        description: 'Daily wages',
        amount: 500,
        category: 'Labour & Wages',
        advanceId: 'advance-1',
      })
    })

    expect(addToOfflineQueue).toHaveBeenCalledWith(expect.objectContaining({
      advanceId: 'advance-1',
    }))
    expect(addEntry).toHaveBeenCalledWith(expect.objectContaining({
      advance_id: 'advance-1',
    }))
  })

  test('uploads receipt photos under the authenticated company and user path', async () => {
    const databaseRow = {
      id: 'expense-photo',
      company_id: 'company-1',
      project_id: 'project-7',
      person: 'Murali',
      amount: 1000,
      category: 'Labour & Wages',
    }
    select.mockResolvedValue({ data: [databaseRow], error: null })
    const upload = jest.fn().mockResolvedValue({ error: null })
    const getPublicUrl = jest.fn(path => ({
      data: { publicUrl: `https://storage.example/receipts/${path}` },
    }))
    supabase.storage.from.mockReturnValue({ upload, getPublicUrl })
    useStore.mockReturnValue({
      user: { id: 'owner-1', email: 'owner@example.com' },
      role: 'owner',
      projectIds: ['project-7'],
      setEntries: jest.fn(),
      setCustomCats: jest.fn(),
      addEntry,
      patchEntry: jest.fn(),
      dropEntry: jest.fn(),
      setSyncStatus,
    })
    const photoFile = new Blob(['receipt image'], { type: 'image/jpeg' })
    const { result } = renderHook(() => useEntries(), { wrapper: makeWrapper() })

    await act(async () => {
      await result.current.save({
        date: '29/11/2026',
        person: 'Murali',
        description: 'Daily wages',
        amount: 1000,
        category: 'Labour & Wages',
        projectId: 'project-7',
        photoFile,
      })
    })

    const uploadedPath = upload.mock.calls[0][0]
    expect(uploadedPath).toMatch(/^company-1\/owner-1\/.+\.jpg$/)
    expect(upload).toHaveBeenCalledWith(uploadedPath, photoFile)
    expect(getPublicUrl).toHaveBeenCalledWith(uploadedPath)
    expect(insert).toHaveBeenCalledWith([expect.objectContaining({
      photo_url: `https://storage.example/receipts/${uploadedPath}`,
    })])
  })

  test('rejects saves outside assigned projects before making an API request', async () => {
    const { result } = renderHook(() => useEntries(), { wrapper: makeWrapper() })

    await expect(result.current.save({
      date: '29/11/2026',
      person: 'Murali',
      amount: 1000,
      category: 'Labour & Wages',
    })).rejects.toThrow('You can only add entries to your assigned project.')

    expect(supabase.from).not.toHaveBeenCalledWith('expenses')
    expect(setSyncStatus).toHaveBeenCalledWith('err')
  })

  test('blocks partners from editing or deleting an expense created by another user', async () => {
    useStore.mockReturnValue({
      user: { id: 'partner-1' },
      role: 'partner',
      projectIds: [],
      setEntries: jest.fn(),
      setCustomCats: jest.fn(),
      addEntry,
      patchEntry: jest.fn(),
      dropEntry: jest.fn(),
      setSyncStatus,
    })
    useStore.getState.mockReturnValue({
      entries: [{ id: 'expense-other', status: 'approved', created_by: 'partner-2' }],
    })
    const { result } = renderHook(() => useEntries(), { wrapper: makeWrapper() })

    await expect(result.current.save({
      editingId: 'expense-other',
      date: '29/11/2026',
      person: 'Murali',
      amount: 1000,
      category: 'Labour & Wages',
    })).rejects.toThrow('Partners can only edit expenses they created.')

    await expect(result.current.remove({ id: 'expense-other', reason: 'duplicate record' }))
      .rejects.toThrow('Partners can only delete expenses they created.')
  })

  test('voids an eligible expense through the audited server action', async () => {
    const dropEntry = jest.fn()
    useStore.mockReturnValue({
      user: { id: 'owner-1', email: 'owner@example.com' },
      role: 'owner',
      projectIds: [],
      setEntries: jest.fn(),
      setCustomCats: jest.fn(),
      addEntry,
      patchEntry: jest.fn(),
      dropEntry,
      setSyncStatus,
    })
    useStore.getState.mockReturnValue({
      entries: [{ id: 'expense-1', person: 'Supplier', status: 'approved', version: 3 }],
    })
    supabase.rpc.mockResolvedValue({ data: 4, error: null })
    const { result } = renderHook(() => useEntries(), { wrapper: makeWrapper() })

    await act(async () => {
      await result.current.remove({ id: 'expense-1', reason: 'Entered in error' })
    })

    expect(supabase.rpc).toHaveBeenCalledWith('void_expense', {
      p_expense_id: 'expense-1',
      p_reason: 'Entered in error',
    })
    expect(dropEntry).toHaveBeenCalledWith('expense-1')
  })

  test('blocks employees from editing another employee approved entry', async () => {
    useStore.mockReturnValue({
      user: { id: 'employee-1' },
      role: 'employee',
      projectIds: [],
      setEntries: jest.fn(),
      setCustomCats: jest.fn(),
      addEntry,
      patchEntry: jest.fn(),
      dropEntry: jest.fn(),
      setSyncStatus,
    })
    useStore.getState.mockReturnValue({
      entries: [{ id: 'expense-approved', status: 'approved', created_by: 'employee-2' }],
    })
    const { result } = renderHook(() => useEntries(), { wrapper: makeWrapper() })

    await expect(result.current.save({
      editingId: 'expense-approved',
      date: '29/11/2026',
      person: 'Murali',
      amount: 1000,
      category: 'Labour & Wages',
    })).rejects.toThrow('You can only edit your own pending expenses or request corrections to your approved expenses.')

    expect(supabase.from).not.toHaveBeenCalledWith('expenses')
  })

  test('submits an employee own auto-approved expense as a correction request', async () => {
    const patchEntry = jest.fn()
    useStore.mockReturnValue({
      user: { id: 'employee-1', email: 'employee@example.com' },
      role: 'employee',
      projectIds: [],
      setEntries: jest.fn(),
      setCustomCats: jest.fn(),
      addEntry,
      patchEntry,
      dropEntry: jest.fn(),
      setSyncStatus,
    })
    useStore.getState.mockReturnValue({
      entries: [{
        id: 'expense-auto-approved',
        status: 'approved',
        created_by: 'employee-1',
        version: 2,
      }],
    })
    supabase.rpc.mockResolvedValue({ data: 'correction-employee-1', error: null })
    const { result } = renderHook(() => useEntries(), { wrapper: makeWrapper() })

    await act(async () => {
      await result.current.save({
        editingId: 'expense-auto-approved',
        date: '29/11/2026',
        person: 'Murali',
        description: 'Corrected wages',
        amount: 1100,
        category: 'Labour & Wages',
        correctionReason: 'Receipt amount was entered incorrectly',
      })
    })

    expect(supabase.rpc).toHaveBeenCalledWith('request_expense_correction', expect.objectContaining({
      p_expense_id: 'expense-auto-approved',
      p_expected_version: 2,
    }))
    expect(patchEntry).not.toHaveBeenCalled()
  })

  test('allows an employee to update their own pending expense', async () => {
    const pendingRow = {
      id: 'expense-pending',
      company_id: 'company-1',
      project_id: null,
      date: '29/11/2026',
      person: 'Murali',
      description: 'Updated wages | 💳 Cash',
      amount: 35000,
      category: 'Labour & Wages',
      status: 'pending',
      approval_required: true,
      created_by: 'employee-1',
      version: 2,
      updated_at: '2026-12-01T10:00:00Z',
    }
    const updateBuilder = {
      update: jest.fn(),
      eq: jest.fn(),
      select: jest.fn(),
      maybeSingle: jest.fn().mockResolvedValue({ data: pendingRow, error: null }),
    }
    updateBuilder.update.mockReturnValue(updateBuilder)
    updateBuilder.eq.mockReturnValue(updateBuilder)
    updateBuilder.select.mockReturnValue(updateBuilder)
    const categoriesQuery = makeReadQuery(() => ({ data: [], error: null }))
    const patchEntry = jest.fn()
    const setEntries = jest.fn()
    useStore.mockReturnValue({
      user: { id: 'employee-1' },
      role: 'employee',
      projectIds: [],
      setEntries,
      setCustomCats: jest.fn(),
      addEntry,
      patchEntry,
      dropEntry: jest.fn(),
      setSyncStatus,
    })
    useStore.getState.mockReturnValue({
      entries: [{ id: 'expense-pending', status: 'pending', created_by: 'employee-1', version: 1 }],
    })
    usePersistedStore.mockReturnValue({
      activeCompany: { id: 'company-1' },
      offlineQueue: [],
      addToOfflineQueue: jest.fn(),
      removeFromOfflineQueue: jest.fn(),
      updateOfflineQueueRow: jest.fn(),
    })
    supabase.from.mockImplementation(table =>
      table === 'expenses' ? updateBuilder : categoriesQuery
    )
    const { result } = renderHook(() => useEntries(), { wrapper: makeWrapper() })

    await act(async () => {
      await result.current.save({
        editingId: 'expense-pending',
        date: '29/11/2026',
        person: 'Murali',
        description: 'Updated wages',
        amount: 35000,
        category: 'Labour & Wages',
        payMode: 'Cash',
      })
    })

    expect(updateBuilder.update).toHaveBeenCalledWith(expect.objectContaining({
      created_by: 'employee-1',
      amount: 35000,
      status: 'pending',
      approval_required: true,
    }))
    expect(updateBuilder.eq).toHaveBeenCalledWith('id', 'expense-pending')
    expect(updateBuilder.eq).toHaveBeenCalledWith('version', 1)
    expect(patchEntry).toHaveBeenCalledWith('expense-pending', expect.objectContaining({
      amount: 35000,
      status: 'pending',
      approval_required: true,
      version: 2,
    }))
  })

  test('submits approved expense changes for a different approver', async () => {
    const requestId = 'correction-1'
    const patchEntry = jest.fn()
    useStore.mockReturnValue({
      user: { id: 'owner-1', email: 'owner@example.com' },
      role: 'owner',
      projectIds: [],
      setEntries: jest.fn(),
      setCustomCats: jest.fn(),
      addEntry,
      patchEntry,
      dropEntry: jest.fn(),
      setSyncStatus,
    })
    useStore.getState.mockReturnValue({
      entries: [{
        id: 'expense-approved',
        status: 'approved',
        created_by: 'owner-1',
        version: 7,
      }],
    })
    supabase.rpc.mockResolvedValue({ data: requestId, error: null })
    const expenseQuery = makeReadQuery(() => ({ data: [], error: null }))
    const categoriesQuery = makeReadQuery(() => ({ data: [], error: null }))
    supabase.from.mockImplementation(table =>
      table === 'expenses' ? expenseQuery : categoriesQuery
    )
    const { result } = renderHook(() => useEntries(), { wrapper: makeWrapper() })

    await act(async () => {
      await result.current.save({
        editingId: 'expense-approved',
        date: '29/11/2026',
        person: 'Murali',
        description: 'Corrected wages',
        amount: 1200,
        category: 'Labour & Wages',
        correctionReason: 'Receipt amount was entered incorrectly',
      })
    })

    expect(supabase.rpc).toHaveBeenCalledWith('request_expense_correction', expect.objectContaining({
      p_expense_id: 'expense-approved',
      p_reason: 'Receipt amount was entered incorrectly',
      p_expected_version: 7,
      p_proposed_data: expect.objectContaining({ amount: 1200, person: 'Murali' }),
    }))
    expect(patchEntry).not.toHaveBeenCalled()
  })

  test('directly updates an approved expense when price stays unchanged and screenshot is not deleted', async () => {
    const updatedRow = {
      id: 'expense-approved-direct',
      company_id: 'company-1',
      project_id: null,
      date: '29/11/2026',
      person: 'Murali',
      description: 'Updated description | 💳 Cash',
      amount: 1200,
      category: 'Labour & Wages',
      photo_url: 'https://example.com/receipt.jpg',
      status: 'approved',
      approval_required: false,
      created_by: 'owner-1',
      version: 8,
      updated_at: '2026-12-01T10:00:00Z',
    }
    const updateBuilder = {
      update: jest.fn(),
      eq: jest.fn(),
      select: jest.fn(),
      maybeSingle: jest.fn().mockResolvedValue({ data: updatedRow, error: null }),
    }
    updateBuilder.update.mockReturnValue(updateBuilder)
    updateBuilder.eq.mockReturnValue(updateBuilder)
    updateBuilder.select.mockReturnValue(updateBuilder)
    const categoriesQuery = makeReadQuery(() => ({ data: [], error: null }))
    const patchEntry = jest.fn()
    useStore.mockReturnValue({
      user: { id: 'owner-1', email: 'owner@example.com' },
      role: 'owner',
      projectIds: [],
      setEntries: jest.fn(),
      setCustomCats: jest.fn(),
      addEntry,
      patchEntry,
      dropEntry: jest.fn(),
      setSyncStatus,
    })
    useStore.getState.mockReturnValue({
      entries: [{
        id: 'expense-approved-direct',
        status: 'approved',
        approval_required: false,
        amount: 1200,
        photoUrl: 'https://example.com/receipt.jpg',
        created_by: 'owner-1',
        version: 7,
      }],
    })
    supabase.from.mockImplementation(table =>
      table === 'expenses' ? updateBuilder : categoriesQuery
    )
    const { result } = renderHook(() => useEntries(), { wrapper: makeWrapper() })

    await act(async () => {
      await result.current.save({
        editingId: 'expense-approved-direct',
        date: '29/11/2026',
        person: 'Murali',
        description: 'Updated description',
        amount: 1200,
        category: 'Labour & Wages',
        payMode: 'Cash',
        existingPhotoUrl: 'https://example.com/receipt.jpg',
      })
    })

    expect(supabase.rpc).not.toHaveBeenCalled()
    expect(updateBuilder.update).toHaveBeenCalledWith(expect.objectContaining({
      status: 'approved',
      approval_required: false,
      amount: 1200,
    }))
    expect(patchEntry).toHaveBeenCalledWith('expense-approved-direct', expect.objectContaining({
      status: 'approved',
      version: 8,
    }))
  })

  test('preserves original created_by when an owner edits another member pending expense', async () => {
    const updateBuilder = {
      update: jest.fn(),
      eq: jest.fn(),
      select: jest.fn(),
      maybeSingle: jest.fn().mockResolvedValue({
        data: {
          id: 'expense-emp-pending',
          company_id: 'company-1',
          date: '29/11/2026',
          person: 'Murali',
          description: 'Updated | 💳 Cash',
          amount: 1200,
          category: 'Labour & Wages',
          status: 'pending',
          approval_required: true,
          created_by: 'employee-1',
          version: 2,
          updated_at: '2026-12-01T10:00:00Z',
        },
        error: null,
      }),
    }
    updateBuilder.update.mockReturnValue(updateBuilder)
    updateBuilder.eq.mockReturnValue(updateBuilder)
    updateBuilder.select.mockReturnValue(updateBuilder)
    const categoriesQuery = makeReadQuery(() => ({ data: [], error: null }))
    supabase.from.mockImplementation(table =>
      table === 'expenses' ? updateBuilder : categoriesQuery
    )
    useStore.mockReturnValue({
      user: { id: 'owner-1', email: 'owner@example.com' },
      role: 'owner',
      projectIds: [],
      setEntries: jest.fn(),
      setCustomCats: jest.fn(),
      addEntry,
      patchEntry: jest.fn(),
      dropEntry: jest.fn(),
      setSyncStatus,
    })
    useStore.getState.mockReturnValue({
      entries: [{ id: 'expense-emp-pending', status: 'pending', created_by: 'employee-1', version: 1 }],
    })
    const { result } = renderHook(() => useEntries(), { wrapper: makeWrapper() })

    await act(async () => {
      await result.current.save({
        editingId: 'expense-emp-pending',
        date: '29/11/2026',
        person: 'Murali',
        description: 'Updated',
        amount: 1200,
        category: 'Labour & Wages',
        payMode: 'Cash',
      })
    })

    expect(updateBuilder.update).toHaveBeenCalledWith(expect.objectContaining({
      created_by: 'employee-1',
    }))
    expect(updateBuilder.update.mock.calls[0][0].company_id).toBeUndefined()
  })

  test('maps duplicate pending correction errors cleanly', async () => {
    useStore.mockReturnValue({
      user: { id: 'owner-1', email: 'owner@example.com' },
      role: 'owner',
      projectIds: [],
      setEntries: jest.fn(),
      setCustomCats: jest.fn(),
      addEntry,
      patchEntry: jest.fn(),
      dropEntry: jest.fn(),
      setSyncStatus,
    })
    useStore.getState.mockReturnValue({
      entries: [{ id: 'expense-approved', status: 'approved', created_by: 'owner-1', version: 7 }],
    })
    supabase.rpc.mockResolvedValue({
      data: null,
      error: { code: '23505', message: 'duplicate key value violates unique constraint "expense_change_requests_one_pending_per_expense_idx"' },
    })
    const { result } = renderHook(() => useEntries(), { wrapper: makeWrapper() })

    await expect(result.current.save({
      editingId: 'expense-approved',
      date: '29/11/2026',
      person: 'Murali',
      description: 'Corrected wages',
      amount: 1200,
      category: 'Labour & Wages',
      correctionReason: 'Added receipt screenshot',
    })).rejects.toThrow('A correction request is already pending review for this expense in Approvals.')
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
