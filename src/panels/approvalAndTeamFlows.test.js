import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import Approvals from './Approvals'
import Team from './Team'
import { supabase } from '../lib/supabase'
import { useStore, usePersistedStore } from '../store'
import { useToast } from '../components/Toast'

jest.mock('../lib/supabase', () => ({
  supabase: { from: jest.fn(), rpc: jest.fn() },
  fmt: (amount, symbol) => `${symbol}${amount}`,
}))

jest.mock('../store', () => {
  const useStore = jest.fn()
  return {
    useStore,
    usePersistedStore: jest.fn(),
    ROLE: { canApprove: role => ['owner', 'partner'].includes(role) },
  }
})

jest.mock('../components/Toast', () => ({ useToast: jest.fn() }))
jest.mock('../hooks/useDialogAccessibility', () => ({ useDialogAccessibility: jest.fn() }))
jest.mock('../hooks/useI18n', () => {
  const t = (key, values = {}) => String(key || '').replace(/\{(\w+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match
  )
  return { useI18n: () => ({ t }) }
})
jest.mock('../hooks/useProjectOptions', () => ({
  useProjectOptions: () => ({
    projects: [{ id: 'project-1', name: 'North Site', emoji: '🏗️' }],
    isLoading: false,
  }),
}))

const renderWithQueryClient = ui => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      {ui}
    </QueryClientProvider>
  )
}

const makeQuery = response => {
  const query = {}
  for (const method of ['select', 'eq', 'insert', 'update', 'delete']) {
    query[method] = jest.fn(() => query)
  }
  query.then = (resolve, reject) => Promise.resolve(response).then(resolve, reject)
  return query
}

describe('approval and team access flows', () => {
  let toast
  let setActiveCompany

  beforeEach(() => {
    jest.clearAllMocks()
    toast = jest.fn()
    setActiveCompany = jest.fn()
    useToast.mockReturnValue(toast)
    usePersistedStore.mockReturnValue({
      activeCompany: {
        id: 'company-1',
        currency: 'INR',
        partners: [],
        employee_auto_approval_limit: 30000,
      },
      activeProjectId: 'project-1',
      setActiveCompany,
    })
  })

  test('lets only the owner save the company auto-approval limit', async () => {
    useStore.mockReturnValue({ entries: [], role: 'owner', patchEntry: jest.fn() })
    supabase.rpc.mockResolvedValue({ error: null })
    renderWithQueryClient(<Approvals />)

    fireEvent.change(screen.getByRole('spinbutton', {
      name: 'Employee auto-approval limit (INR)',
    }), { target: { value: '25000' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save approval limit' }))

    await waitFor(() => expect(supabase.rpc).toHaveBeenCalledWith(
      'set_employee_expense_auto_approval_limit',
      { p_company_id: 'company-1', p_limit: 25000 }
    ))
    expect(setActiveCompany).toHaveBeenCalledWith(expect.objectContaining({
      id: 'company-1',
      employee_auto_approval_limit: 25000,
    }))
    expect(toast).toHaveBeenCalledWith('✓ Approval limit updated')
  })

  test('approves a pending expense and updates local state', async () => {
    const patchEntry = jest.fn()
    const pendingEntry = {
      id: 'expense-1',
      status: 'pending',
      created_by: 'employee-1',
      version: 1,
      amount: 1250,
      date: '29/11/2026',
      person: 'Ravi',
      category: 'Labour & Wages',
    }
    useStore.mockReturnValue({
      entries: [pendingEntry],
      role: 'owner',
      user: { id: 'owner-1' },
      patchEntry,
    })
    const expenseBuilder = {}
    for (const method of ['update', 'eq', 'select']) {
      expenseBuilder[method] = jest.fn(() => expenseBuilder)
    }
    expenseBuilder.maybeSingle = jest.fn().mockResolvedValue({
      data: { id: 'expense-1' },
      error: null,
    })
    supabase.from.mockImplementation(table => table === 'expenses'
      ? expenseBuilder
      : makeQuery({ data: [], error: null }))

    renderWithQueryClient(<Approvals />)
    fireEvent.click(screen.getByRole('button', { name: /Approve/ }))

    await waitFor(() => expect(patchEntry).toHaveBeenCalledWith('expense-1', {
      status: 'approved',
      rejection_reason: null,
      version: 2,
    }))
    expect(supabase.from).toHaveBeenCalledWith('expenses')
    expect(expenseBuilder.update).toHaveBeenCalledWith({ status: 'approved', rejection_reason: null })
    expect(expenseBuilder.eq).toHaveBeenCalledWith('id', 'expense-1')
    expect(expenseBuilder.eq).toHaveBeenCalledWith('version', 1)
    expect(toast).toHaveBeenCalledWith('✅ Approved')
  })

  test('does not expose approval actions to employees', () => {
    useStore.mockReturnValue({
      entries: [{ id: 'expense-1', status: 'pending', amount: 100, person: 'Ravi' }],
      role: 'employee',
      patchEntry: jest.fn(),
    })

    renderWithQueryClient(<Approvals />)

    expect(screen.queryByRole('button', { name: /Approve/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Reject/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('spinbutton', { name: /auto-approval limit/i })).not.toBeInTheDocument()
    expect(supabase.from).not.toHaveBeenCalled()
  })

  test('does not let an owner approve their own expense', () => {
    useStore.mockReturnValue({
      entries: [{
        id: 'expense-own',
        status: 'pending',
        created_by: 'owner-1',
        version: 1,
        amount: 100,
        person: 'Ravi',
      }],
      role: 'owner',
      user: { id: 'owner-1' },
      patchEntry: jest.fn(),
    })
    supabase.from.mockReturnValue(makeQuery({ data: [], error: null }))

    renderWithQueryClient(<Approvals />)

    expect(screen.getByText('You cannot review an expense you submitted.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Approve/ })).not.toBeInTheDocument()
    expect(supabase.from).toHaveBeenCalledWith('expense_change_requests')
  })

  test('rejects a pending expense with the provided reason', async () => {
    const patchEntry = jest.fn()
    useStore.mockReturnValue({
      entries: [{
        id: 'expense-1',
        status: 'pending',
        created_by: 'employee-1',
        version: 1,
        amount: 100,
        person: 'Ravi',
      }],
      role: 'partner',
      user: { id: 'partner-1' },
      patchEntry,
    })
    const expenseBuilder = {}
    for (const method of ['update', 'eq', 'select']) {
      expenseBuilder[method] = jest.fn(() => expenseBuilder)
    }
    expenseBuilder.maybeSingle = jest.fn().mockResolvedValue({
      data: { id: 'expense-1' },
      error: null,
    })
    supabase.from.mockImplementation(table => table === 'expenses'
      ? expenseBuilder
      : makeQuery({ data: [], error: null }))

    renderWithQueryClient(<Approvals />)
    fireEvent.click(screen.getByRole('button', { name: /Reject/ }))
    fireEvent.change(screen.getByPlaceholderText(/Amount doesn't match receipt/), {
      target: { value: 'Receipt is missing' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Reject' }))

    await waitFor(() => expect(patchEntry).toHaveBeenCalledWith('expense-1', {
      status: 'rejected',
      rejection_reason: 'Receipt is missing',
      version: 2,
    }))
    expect(expenseBuilder.update).toHaveBeenCalledWith({
      status: 'rejected',
      rejection_reason: 'Receipt is missing',
    })
    expect(toast).toHaveBeenCalledWith('✕ Rejected')
  })

  test('invites a team member with only the selected project access', async () => {
    useStore.mockReturnValue({ user: { email: 'owner@example.com' }, role: 'owner' })
    const listQuery = makeQuery({ data: [], error: null })
    const insertQuery = makeQuery({ error: null })
    let requestCount = 0
    supabase.from.mockImplementation(() => {
      requestCount += 1
      return requestCount === 1 ? listQuery : insertQuery
    })

    render(<Team />)
    await waitFor(() => expect(listQuery.eq).toHaveBeenCalledWith('company_id', 'company-1'))
    fireEvent.click(screen.getByRole('button', { name: '+ Invite' }))
    fireEvent.change(screen.getByPlaceholderText('member@email.com'), {
      target: { value: 'New.Member@example.com' },
    })
    fireEvent.change(screen.getByPlaceholderText('Their name'), {
      target: { value: 'New Member' },
    })
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'project-1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send Invite' }))

    await waitFor(() => expect(insertQuery.insert).toHaveBeenCalled())
    expect(supabase.from).toHaveBeenLastCalledWith('users')
    expect(insertQuery.insert).toHaveBeenCalledWith([{
      company_id: 'company-1',
      email: 'new.member@example.com',
      role: 'employee',
      project_ids: ['project-1'],
    }])
    expect(await screen.findByText('new.member@example.com')).toBeInTheDocument()
    expect(await screen.findByText('New Member')).toBeInTheDocument()
  })

  test('batch approves selected pending expenses for owners', async () => {
    const patchEntry = jest.fn()
    useStore.mockReturnValue({
      entries: [
        { id: 'exp-1', status: 'pending', created_by: 'emp-1', version: 1, amount: 500, date: '01/12/2026', person: 'Ravi', category: 'Labour & Wages' },
        { id: 'exp-2', status: 'pending', created_by: 'emp-2', version: 2, amount: 900, date: '01/12/2026', person: 'Suresh', category: 'Transport' },
      ],
      role: 'owner',
      user: { id: 'owner-1' },
      patchEntry,
    })

    const expenseBuilder = {}
    for (const method of ['update', 'eq', 'select']) {
      expenseBuilder[method] = jest.fn(() => expenseBuilder)
    }
    expenseBuilder.maybeSingle = jest.fn()
      .mockResolvedValueOnce({ data: { id: 'exp-1' }, error: null })
      .mockResolvedValueOnce({ data: { id: 'exp-2' }, error: null })
    supabase.from.mockImplementation(table => table === 'expenses'
      ? expenseBuilder
      : makeQuery({ data: [], error: null }))

    renderWithQueryClient(<Approvals />)
    fireEvent.click(screen.getByRole('button', { name: 'Select all (2)' }))
    fireEvent.click(screen.getByRole('button', { name: '✅ Approve selected (2)' }))

    await waitFor(() => expect(patchEntry).toHaveBeenCalledTimes(2))
    expect(patchEntry).toHaveBeenCalledWith('exp-1', { status: 'approved', rejection_reason: null, version: 2 })
    expect(patchEntry).toHaveBeenCalledWith('exp-2', { status: 'approved', rejection_reason: null, version: 3 })
    expect(toast).toHaveBeenCalledWith('✅ Approved 2 entries')
  })
})
