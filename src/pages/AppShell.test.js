import { act, fireEvent, render, screen } from '@testing-library/react'
import AppShell from './AppShell'
import { useStore, usePersistedStore } from '../store'

const mockNavigate = jest.fn()
const mockSetPanel = jest.fn()
const mockToast = jest.fn()

jest.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
}))

jest.mock('../store', () => {
  const actual = jest.requireActual('../store')
  return {
    ...actual,
    useStore: jest.fn(),
    usePersistedStore: jest.fn(),
  }
})

jest.mock('../lib/supabase', () => ({
  supabase: {
    auth: { getSession: jest.fn().mockResolvedValue({ data: { session: { user: { id: 'u1' } } } }) },
    removeChannel: jest.fn(),
  },
}))

jest.mock('../hooks/useEntries', () => ({
  useEntries: () => ({ refetch: jest.fn(), startRealtime: jest.fn(), syncOfflineQueue: jest.fn() }),
}))

jest.mock('../hooks/useVendors', () => ({
  useVendors: () => ({ refetch: jest.fn(), startRealtime: jest.fn() }),
}))

jest.mock('../hooks/useAuth', () => ({
  useAuth: () => ({ logout: jest.fn() }),
}))

jest.mock('../hooks/useProjectOptions', () => ({
  useProjectOptions: () => ({ projects: [], isLoading: false }),
}))

jest.mock('../components/Toast', () => ({
  useToast: () => mockToast,
}))

jest.mock('../hooks/useDialogAccessibility', () => ({
  useDialogAccessibility: jest.fn(),
}))

jest.mock('../hooks/useI18n', () => ({
  useI18n: () => ({
    t: key => key,
    formatNumber: n => String(n),
  }),
}))

jest.mock('../components/LanguageSelect', () => () => null)
jest.mock('../components/AlertsBell', () => () => null)
jest.mock('../components/DemoWelcome', () => () => null)

jest.mock('../panels/Entries', () => () => <div>Entries Panel</div>)
jest.mock('../components/CashAdvanceOverview', () => () => null)
jest.mock('../panels/AddEntry', () => () => <div>Add Entry Panel</div>)
jest.mock('../panels/Templates', () => () => {
  throw new Error('Unexpected panel crash')
})

describe('AppShell employee access and error recovery', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.spyOn(console, 'error').mockImplementation(() => {})
    usePersistedStore.mockReturnValue({
      activeCompany: { id: 'co-1', name: 'Site Co', currency: 'INR', partners: [] },
      activeProjectId: null,
      setActiveProjectId: jest.fn(),
      offlineQueue: [],
    })
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  const setupStore = panel => {
    const state = {
      user: { id: 'u1', email: 'emp@example.com' },
      role: 'employee',
      isDemo: false,
      authReady: true,
      projectIds: [],
      panel,
      setPanel: mockSetPanel,
      entries: [],
    }
    useStore.mockReturnValue(state)
    return state
  }

  test('waits for auth initialization before mounting a panel', async () => {
    const state = setupStore('entries')
    state.authReady = false
    const { rerender } = render(<AppShell />)

    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(screen.getByText('⏳')).toBeInTheDocument()

    state.authReady = true
    rerender(<AppShell />)
    expect(await screen.findByText('Entries Panel')).toBeInTheDocument()
  })

  test('renders a restricted screen with Back to Entries when an employee lands on a restricted panel', async () => {
    setupStore('summary')
    render(<AppShell />)

    expect(await screen.findByText('Restricted area')).toBeInTheDocument()
    expect(screen.getByLabelText(/^App version:/)).toBeInTheDocument()
    expect(screen.getByText('Not available for your role')).toBeInTheDocument()
    expect(screen.getByText('Employee access — expenses within your limit auto-approve.')).toBeInTheDocument()
    expect(screen.queryByText('Income')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /P&L/i })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Back to Entries/ }))
    expect(mockSetPanel).toHaveBeenCalledWith('entries')
  })

  test('gates financial panels such as PnL for employees', async () => {
    setupStore('pnl')
    render(<AppShell />)

    expect(await screen.findByText('Restricted area')).toBeInTheDocument()
    expect(screen.getByText('Not available for your role')).toBeInTheDocument()
  })

  test('keeps shell navigation intact and lets user return to Entries when a panel throws', async () => {
    setupStore('templates')
    render(<AppShell />)

    expect(await screen.findByText('Something went wrong')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /Entries/i }).length).toBeGreaterThanOrEqual(2)
    expect(screen.getByRole('button', { name: /More/i })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Back to Entries/ }))
    expect(mockSetPanel).toHaveBeenCalledWith('entries')
  })

  test('does not loop setActiveProjectId when projectIds are scoped but project list is empty', async () => {
    const setActiveProjectId = jest.fn()
    usePersistedStore.mockReturnValue({
      activeCompany: { id: 'co-1', name: 'Site Co', currency: 'INR', partners: [] },
      activeProjectId: null,
      setActiveProjectId,
      offlineQueue: [],
    })
    const state = setupStore('entries')
    state.projectIds = ['proj-1']

    render(<AppShell />)

    expect(await screen.findByText('Entries Panel')).toBeInTheDocument()
    expect(setActiveProjectId).not.toHaveBeenCalled()
  })

  test('provides balanced employee bottom navigation with Workers and Journal tabs', async () => {
    setupStore('entries')
    render(<AppShell />)

    expect(await screen.findByText('Entries Panel')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /Workers/i }).length).toBeGreaterThanOrEqual(2)
    expect(screen.getAllByRole('button', { name: /Journal/i }).length).toBeGreaterThanOrEqual(2)
  })

  test('filters navigation screens by quick search and cycles color theme', async () => {
    const setTheme = jest.fn()
    usePersistedStore.mockReturnValue({
      activeCompany: { id: 'co-1', name: 'Site Co', currency: 'INR', partners: [] },
      activeProjectId: null,
      setActiveProjectId: jest.fn(),
      offlineQueue: [],
      theme: 'system',
      setTheme,
    })
    const state = setupStore('entries')
    state.role = 'owner'
    render(<AppShell />)

    expect(await screen.findByText('Entries Panel')).toBeInTheDocument()
    const search = screen.getByRole('searchbox', { name: 'Quick jump to screen' })
    fireEvent.change(search, { target: { value: 'gst' } })
    expect(screen.getByRole('button', { name: /GST Ledger/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Workers/i })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Switch color theme' }))
    expect(setTheme).toHaveBeenCalledWith('light')
  })
})
