import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import { useIncome, registerIncomeToast } from './useIncome'
import { useJournal } from './useJournal'
import { useVendors } from './useVendors'
import { useEquipment, registerEquipmentToast } from './useEquipment'
import { useGST, registerGSTToast } from './useGST'
import { useComplianceDocuments } from './useComplianceDocuments'
import { supabase } from '../lib/supabase'
import { useStore, usePersistedStore } from '../store'

jest.mock('../lib/supabase', () => ({
  supabase: { from: jest.fn(), storage: { from: jest.fn() } },
  fmtDate: value => value,
  normDate: value => value,
}))

jest.mock('../store', () => {
  const useStore = jest.fn()
  useStore.getState = jest.fn()
  return { useStore, usePersistedStore: jest.fn() }
})

const makeQuery = response => {
  const query = {}
  for (const method of ['select', 'eq', 'order', 'limit', 'range', 'in', 'insert', 'update', 'delete', 'upsert']) {
    query[method] = jest.fn(() => query)
  }
  query.then = (resolve, reject) => Promise.resolve(response).then(resolve, reject)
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

describe('remaining business data flows', () => {
  let state

  beforeEach(() => {
    jest.clearAllMocks()
    state = {
      user: null,
      role: 'owner',
      projectIds: ['project-1'],
      setSyncStatus: jest.fn(),
      setIncomes: jest.fn(),
      addIncome: jest.fn(),
      patchIncome: jest.fn(),
      dropIncome: jest.fn(),
      vendorLedger: [],
      setVendorLedger: jest.fn(),
      addVendorLedger: jest.fn(),
      dropVendorLedger: jest.fn(),
    }
    useStore.mockReturnValue(state)
    useStore.getState.mockReturnValue({ ...state, incomes: [] })
    usePersistedStore.mockReturnValue({ activeCompany: { id: 'company-1' } })
    supabase.from.mockReset()
    supabase.storage.from.mockReset()
  })

  test('records income for an assigned project and rejects other projects', async () => {
    const addToast = jest.fn()
    registerIncomeToast(addToast)
    const row = {
      id: 'income-1',
      company_id: 'company-1',
      project_id: 'project-1',
      client: 'Client A',
      amount: 5000,
      date: '29/11/2026',
      income_type: 'ra_bill',
    }
    const insertQuery = makeQuery({ data: [row], error: null })
    supabase.from.mockReturnValue(insertQuery)
    const { result } = renderHook(() => useIncome(), { wrapper: makeWrapper() })

    await act(async () => {
      await result.current.save({
        date: '29/11/2026',
        client: ' Client A ',
        amount: 5000,
        project_id: 'project-1',
      })
    })

    expect(supabase.from).toHaveBeenCalledWith('income')
    expect(insertQuery.insert).toHaveBeenCalledWith([expect.objectContaining({
      company_id: 'company-1',
      project_id: 'project-1',
      client: 'Client A',
      income_type: 'ra_bill',
      status: 'received',
    })])
    expect(state.addIncome).toHaveBeenCalledWith(expect.objectContaining(row))

    await expect(result.current.save({
      date: '29/11/2026',
      client: 'Client A',
      amount: 100,
      project_id: 'project-2',
    })).rejects.toThrow('You can only add income to your assigned project.')
    expect(addToast).toHaveBeenCalledWith(
      'Save failed: You can only add income to your assigned project.'
    )
  })

  test('upserts journal entries with the assigned project and refreshes the list', async () => {
    const savedRow = { id: 'journal-1', company_id: 'company-1', project_id: 'project-1' }
    const saveQuery = makeQuery({ data: [savedRow], error: null })
    const listQuery = makeQuery({ data: [], error: null })
    let requestCount = 0
    supabase.from.mockImplementation(() => {
      requestCount += 1
      return requestCount === 1 ? saveQuery : listQuery
    })
    const { result } = renderHook(() => useJournal(), { wrapper: makeWrapper() })

    await act(async () => {
      await result.current.save({
        date: '29/11/2026',
        project_id: 'project-1',
        activities: 'Foundation work',
      })
    })

    expect(supabase.from).toHaveBeenNthCalledWith(1, 'site_journal')
    expect(saveQuery.upsert).toHaveBeenCalledWith(
      [expect.objectContaining({
        company_id: 'company-1',
        project_id: 'project-1',
        activities: 'Foundation work',
        weather: 'sunny',
        progress: 'on_track',
      })],
      { onConflict: 'company_id,date,project_id' }
    )
    expect(supabase.from).toHaveBeenCalledTimes(2)
    expect(state.setSyncStatus).not.toHaveBeenCalledWith('err')
  })

  test('rejects journal entries outside the assigned project before writing', async () => {
    const { result } = renderHook(() => useJournal(), { wrapper: makeWrapper() })

    await expect(result.current.save({
      date: '29/11/2026',
      project_id: 'project-2',
      activities: 'Unassigned work',
    })).rejects.toThrow('You can only add journal entries to your assigned project.')

    expect(supabase.from).not.toHaveBeenCalled()
  })

  test('records vendor credits and payments in the active company ledger', async () => {
    const savedRow = {
      id: 'vendor-1',
      company_id: 'company-1',
      vendor_name: 'Cement Depot',
      type: 'payment',
      amount: 2500,
      date: '29/11/2026',
    }
    const insertQuery = makeQuery({ data: [savedRow], error: null })
    supabase.from.mockReturnValue(insertQuery)
    const { result } = renderHook(() => useVendors(), { wrapper: makeWrapper() })

    await act(async () => {
      await result.current.save({
        vendorName: 'Cement Depot',
        type: 'payment',
        date: '29/11/2026',
        amount: 2500,
      })
    })

    expect(insertQuery.insert).toHaveBeenCalledWith([expect.objectContaining({
      company_id: 'company-1',
      vendor_name: 'Cement Depot',
      type: 'payment',
      amount: 2500,
    })])
    expect(state.addVendorLedger).toHaveBeenCalledWith(savedRow)
  })

  test('loads vendor ledger history across pages beyond the API page limit', async () => {
    state.user = { id: 'owner-1' }
    useStore.mockReturnValue(state)
    const firstPage = Array.from({ length: 1000 }, (_, index) => ({ id: `vendor-${index}` }))
    const secondPage = [{ id: 'vendor-1000' }]
    const firstQuery = makeQuery({ data: firstPage, error: null })
    const secondQuery = makeQuery({ data: secondPage, error: null })
    supabase.from.mockReturnValueOnce(firstQuery).mockReturnValueOnce(secondQuery)

    renderHook(() => useVendors(), { wrapper: makeWrapper() })

    await waitFor(() => expect(state.setVendorLedger).toHaveBeenCalledWith([...firstPage, ...secondPage]))
    expect(firstQuery.range).toHaveBeenCalledWith(0, 999)
    expect(secondQuery.range).toHaveBeenCalledWith(1000, 1999)
  })

  test('records equipment payment with the correct partial-payment status', async () => {
    const updateQuery = makeQuery({ error: null })
    supabase.from.mockReturnValue(updateQuery)
    const showToast = jest.fn()
    registerEquipmentToast(showToast)
    const { result } = renderHook(() => useEquipment(), { wrapper: makeWrapper() })

    await act(async () => {
      await result.current.recordPay({ id: 'hire-1', newPaid: 4000, totalCost: 10000 })
    })

    expect(updateQuery.update).toHaveBeenCalledWith({
      paid_amount: 4000,
      payment_status: 'partial',
    })
    expect(updateQuery.eq).toHaveBeenCalledWith('id', 'hire-1')
    expect(showToast).toHaveBeenCalledWith('💸 Payment recorded')
  })

  test('saves GST entries with the company and creator attached', async () => {
    state.user = { id: 'user-1' }
    useStore.mockReturnValue(state)
    const insertQuery = makeQuery({ error: null })
    supabase.from.mockReturnValue(insertQuery)
    const showToast = jest.fn()
    registerGSTToast(showToast)
    const { result } = renderHook(() => useGST(), { wrapper: makeWrapper() })

    await act(async () => {
      await result.current.save({
        entry_type: 'purchase_itc',
        txn_date: '2026-11-29',
        base_amount: 1000,
        gst_amount: 180,
      })
    })

    expect(insertQuery.insert).toHaveBeenCalledWith([expect.objectContaining({
      company_id: 'company-1',
      created_by: 'user-1',
      entry_type: 'purchase_itc',
      base_amount: 1000,
      gst_amount: 180,
    })])
    expect(showToast).toHaveBeenCalledWith('✓ GST entry saved')
  })

  test('uploads a compliance file and stores its metadata', async () => {
    state.user = { id: 'user-1' }
    useStore.mockReturnValue(state)
    const readQuery = makeQuery({ data: [], error: null })
    const insertQuery = makeQuery({ error: null })
    let documentRead = false
    supabase.from.mockImplementation(table => {
      if (table !== 'compliance_documents') throw new Error(`Unexpected table: ${table}`)
      if (!documentRead) {
        documentRead = true
        return readQuery
      }
      return insertQuery
    })
    const upload = jest.fn().mockResolvedValue({ error: null })
    supabase.storage.from.mockReturnValue({ upload })
    const { result } = renderHook(() => useComplianceDocuments(), { wrapper: makeWrapper() })
    const file = new File(['permit'], 'work permit.pdf', { type: 'application/pdf' })

    await waitFor(() => expect(readQuery.order).toHaveBeenCalled())
    await act(async () => {
      await result.current.upload({
        file,
        title: '  Work permit  ',
        document_type: 'permit',
        authority: '  Labour Department  ',
        due_date: '2027-01-01',
      })
    })

    expect(upload).toHaveBeenCalledWith(
      expect.stringMatching(/^company-1\/.+-work_permit.pdf$/),
      file,
      { contentType: 'application/pdf', upsert: false }
    )
    expect(insertQuery.insert).toHaveBeenCalledWith([expect.objectContaining({
      company_id: 'company-1',
      uploaded_by: 'user-1',
      title: 'Work permit',
      authority: 'Labour Department',
      document_type: 'permit',
      file_name: 'work permit.pdf',
      mime_type: 'application/pdf',
      file_size: file.size,
    })])
  })

  test('removes an uploaded compliance file when its database record fails to save', async () => {
    state.user = { id: 'user-1' }
    useStore.mockReturnValue(state)
    const readQuery = makeQuery({ data: [], error: null })
    const insertQuery = makeQuery({ error: { message: 'record insert failed' } })
    let documentRead = false
    supabase.from.mockImplementation(() => {
      if (!documentRead) {
        documentRead = true
        return readQuery
      }
      return insertQuery
    })
    const upload = jest.fn().mockResolvedValue({ error: null })
    const remove = jest.fn().mockResolvedValue({ error: null })
    supabase.storage.from.mockReturnValue({ upload, remove })
    const { result } = renderHook(() => useComplianceDocuments(), { wrapper: makeWrapper() })
    const file = new File(['permit'], 'work permit.pdf', { type: 'application/pdf' })

    await waitFor(() => expect(readQuery.order).toHaveBeenCalled())
    const uploadPromise = result.current.upload({
      file,
      title: 'Work permit',
      document_type: 'permit',
    })
    const uploadRejection = expect(uploadPromise).rejects.toMatchObject({
      message: 'record insert failed',
    })
    await waitFor(() => expect(insertQuery.insert).toHaveBeenCalled())
    await uploadRejection

    expect(upload).toHaveBeenCalledTimes(1)
    expect(remove).toHaveBeenCalledWith([expect.stringMatching(/^company-1\/.+-work_permit.pdf$/)])
  })

  test('sets syncStatus to err when income, journal, or vendor queries fail', async () => {
    state.user = { id: 'user-1' }
    useStore.mockReturnValue(state)
    const failingQuery = makeQuery({ data: null, error: new Error('network down') })
    supabase.from.mockReturnValue(failingQuery)

    renderHook(() => useIncome(), { wrapper: makeWrapper() })
    renderHook(() => useJournal(), { wrapper: makeWrapper() })
    renderHook(() => useVendors(), { wrapper: makeWrapper() })

    await waitFor(() => expect(state.setSyncStatus).toHaveBeenCalledWith('err'))
  })
})
