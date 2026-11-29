import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import Projects from './Projects'
import { supabase } from '../lib/supabase'
import { useStore, usePersistedStore } from '../store'
import { useToast } from '../components/Toast'

jest.mock('../store', () => ({
  useStore: jest.fn(),
  usePersistedStore: jest.fn(),
  partnerConfig: () => ({ partners: ['Owner'] }),
  ROLE: { canEdit: role => role === 'owner' || role === 'partner' },
}))

jest.mock('../lib/supabase', () => ({
  supabase: { from: jest.fn() },
  fmt: value => String(value),
  pCode: index => ['S', 'R'][index],
}))

jest.mock('../components/Toast', () => ({
  useToast: jest.fn(),
}))

jest.mock('../hooks/useI18n', () => ({
  useI18n: () => ({ t: key => key }),
}))

jest.mock('../hooks/useDialogAccessibility', () => ({
  useDialogAccessibility: jest.fn(),
}))

const renderProjects = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <Projects />
    </QueryClientProvider>
  )
}

describe('Projects workflow', () => {
  const toast = jest.fn()
  let insert
  let selectInserted
  let insertedRow

  beforeEach(() => {
    jest.clearAllMocks()
    insertedRow = null
    useStore.mockReturnValue({
      entries: [],
      incomes: [],
      isDemo: false,
      role: 'owner',
      projectIds: [],
    })
    usePersistedStore.mockReturnValue({
      activeCompany: { id: 'company-1', currency: 'INR' },
    })
    useToast.mockReturnValue(toast)

    const listQuery = {}
    listQuery.select = jest.fn(() => listQuery)
    listQuery.eq = jest.fn(() => listQuery)
    listQuery.order = jest.fn().mockResolvedValue({ data: [], error: null })

    const insertQuery = {}
    insert = jest.fn(rows => {
      insertedRow = rows[0]
      return insertQuery
    })
    selectInserted = jest.fn().mockImplementation(async () => ({
      data: [{ id: 'project-1', ...insertedRow }],
      error: null,
    }))
    insertQuery.insert = insert
    insertQuery.select = selectInserted

    let callCount = 0
    supabase.from.mockImplementation(() => {
      callCount += 1
      return callCount === 1 ? listQuery : insertQuery
    })
  })

  test('creates a project with its company and share data', async () => {
    renderProjects()
    await waitFor(() => expect(
      screen.getByRole('button', { name: '+ New Project' })
    ).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: '+ New Project' }))
    fireEvent.change(screen.getByPlaceholderText('e.g. Block B Foundation'), {
      target: { value: 'Tufran Gas' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Create Project' }))

    await waitFor(() => expect(insert).toHaveBeenCalledWith([
      expect.objectContaining({
        company_id: 'company-1',
        name: 'Tufran Gas',
        partner_shares: {},
      }),
    ]))
    expect(toast).toHaveBeenCalledWith('✓ Project created')
    await waitFor(() => expect(
      screen.queryByPlaceholderText('e.g. Block B Foundation')
    ).not.toBeInTheDocument())
  })

  test('shows the migration instruction when partner shares are missing from the database schema', async () => {
    selectInserted.mockResolvedValue({
      data: null,
      error: {
        code: 'PGRST204',
        message: "Could not find the 'partner_shares' column of 'projects' in the schema cache",
      },
    })
    const errorSpy = jest.spyOn(console, 'error').mockImplementation()

    renderProjects()
    await waitFor(() => expect(
      screen.getByRole('button', { name: '+ New Project' })
    ).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: '+ New Project' }))
    fireEvent.change(screen.getByPlaceholderText('e.g. Block B Foundation'), {
      target: { value: 'Tufran Gas' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Create Project' }))

    await waitFor(() => expect(toast).toHaveBeenCalledWith(
      'Project database schema is out of date. Run supabase/project_access.sql in the Supabase SQL Editor, then try again.'
    ))
    expect(screen.getByPlaceholderText('e.g. Block B Foundation')).toBeInTheDocument()
    errorSpy.mockRestore()
  })
})
