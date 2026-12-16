import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import Entries from './Entries'
import { useStore, usePersistedStore } from '../store'
import { shareExpenseReportPdf } from '../lib/expenseReportPdf'

jest.mock('../store', () => ({
  useStore: jest.fn(),
  usePersistedStore: jest.fn(),
  partnerConfig: () => ({ isMulti: true, count: 2, partners: ['Subba Rao', 'Ramesh'] }),
}))

jest.mock('../hooks/useEntries', () => ({
  useEntries: () => ({
    remove: jest.fn(),
    bulkDelete: jest.fn(),
    refetch: jest.fn(),
  }),
}))

jest.mock('../components/Toast', () => ({
  useToast: () => jest.fn(),
}))

jest.mock('../lib/expenseReportPdf', () => ({
  shareExpenseReportPdf: jest.fn(),
}))

jest.mock('../hooks/useI18n', () => ({
  useI18n: () => ({
    locale: 'en',
    t: (key, values = {}) => key.replace(/\{(\w+)\}/g, (match, name) =>
      Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match
    ),
    formatNumber: value => Number(value).toLocaleString('en-IN'),
  }),
}))

jest.mock('../lib/supabase', () => ({
  fmt: (amount, symbol) => `${symbol}${Number(amount || 0).toLocaleString('en-IN')}`,
  parseDate: value => {
    const [day, month, year] = value.split('/').map(Number)
    return new Date(year, month - 1, day)
  },
  getCatInfo: () => ({ e: '📦', c: '#0369a1' }),
  pCode: index => ['S', 'R'][index],
  pName: () => 'Subba Rao',
  pColor: () => '#0369a1',
  pBg: () => '#e0f2fe',
}))

describe('Entries filters', () => {
  const setters = {
    setFilterPartner: jest.fn(),
    setFilterMonth: jest.fn(),
    setSearchQ: jest.fn(),
    setPanel: jest.fn(),
    setEditingId: jest.fn(),
  }

  beforeEach(() => {
    jest.clearAllMocks()
    useStore.mockReturnValue({
      entries: [
        { id: '1', date: '03/12/2026', person: 'Cement Depot', description: 'Cement', amount: 1000, category: 'Materials', partner: 'S', status: 'approved' },
        { id: '2', date: '20/12/2025', person: 'Reddy Tiles', description: 'Tiles', amount: 500, category: 'Materials', partner: 'R', status: 'approved' },
      ],
      role: 'owner',
      user: { id: 'owner-1' },
      customCats: [],
      filterPartner: 'S',
      filterMonth: '2026-12',
      searchQ: 'cement',
      isFetching: false,
      ...setters,
    })
    usePersistedStore.mockReturnValue({
      activeCompany: { currency: 'INR' },
    })
    shareExpenseReportPdf.mockResolvedValue('shared')
  })

  test('shows labeled month and partner filters with full years and reset action', () => {
    render(<Entries />)

    expect(screen.getByRole('group', { name: 'Filter by month' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Filter by partner' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Dec 2026' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Dec 2025' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }))

    expect(setters.setSearchQ).toHaveBeenCalledWith('')
    expect(setters.setFilterMonth).toHaveBeenCalledWith(null)
    expect(setters.setFilterPartner).toHaveBeenCalledWith('all')
  })

  test('opens entry details and displays the receipt image when a row is tapped', () => {
    useStore.mockReturnValue({
      entries: [
        {
          id: 'receipt-entry',
          date: '03/12/2026',
          person: 'Cement Depot',
          description: 'Cement bags',
          amount: 1000,
          category: 'Materials',
          partner: 'S',
          status: 'approved',
          photoUrl: 'https://storage.example/receipts/cement.jpg',
        },
      ],
      role: 'owner',
      user: { id: 'owner-1' },
      customCats: [],
      filterPartner: 'all',
      filterMonth: null,
      searchQ: '',
      isFetching: false,
      ...setters,
    })

    render(<Entries />)
    fireEvent.click(screen.getByText('Cement Depot'))

    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Receipt for Cement Depot' })).toHaveAttribute(
      'src',
      'https://storage.example/receipts/cement.jpg'
    )
    expect(screen.getByRole('dialog')).toHaveTextContent('Cement bags')

    fireEvent.click(screen.getByRole('button', { name: 'View receipt photo' }))
    expect(screen.getByRole('dialog', { name: 'Receipt image' })).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Receipt image' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'View receipt photo' }))
    const photoViewer = screen.getByRole('dialog', { name: 'Receipt image' })
    fireEvent.click(photoViewer.parentElement)
    expect(screen.queryByRole('dialog', { name: 'Receipt image' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'View receipt photo' }))
    fireEvent.click(screen.getByRole('button', { name: 'Close receipt image' }))
    expect(screen.getAllByRole('dialog')).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: 'View receipt photo' }))
    fireEvent.click(screen.getByRole('dialog', { name: 'Receipt image' }))
    expect(screen.queryByRole('dialog', { name: 'Receipt image' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'View receipt photo' }))
    fireEvent.click(screen.getByRole('button', { name: 'Close receipt' }))
    expect(screen.queryByRole('dialog', { name: 'Receipt image' })).not.toBeInTheDocument()
  })

  test('lets employees edit their own approved entries and edit/delete pending entries only', () => {
    useStore.mockReturnValue({
      entries: [
        { id: 'pending-own', date: '03/12/2026', person: 'Worker A', amount: 1000, category: 'Labour', status: 'pending', created_by: 'employee-1' },
        { id: 'approved-own', date: '03/12/2026', person: 'Worker B', amount: 2000, category: 'Labour', status: 'approved', created_by: 'employee-1' },
        { id: 'pending-other', date: '03/12/2026', person: 'Worker C', amount: 3000, category: 'Labour', status: 'pending', created_by: 'employee-2' },
      ],
      role: 'employee',
      user: { id: 'employee-1' },
      customCats: [],
      filterPartner: 'all',
      filterMonth: null,
      searchQ: '',
      isFetching: false,
      ...setters,
    })

    render(<Entries />)

    expect(screen.getAllByText('Edit')).toHaveLength(2)
    expect(screen.getAllByText('Void')).toHaveLength(1)
  })

  test('shares only the employee own filtered entries through the device share sheet', async () => {
    useStore.mockReturnValue({
      entries: [
        { id: 'own-entry', date: '03/12/2026', person: 'Cement Depot', description: 'Cement bags', amount: 1000, category: 'Materials', status: 'approved', created_by: 'employee-1' },
        { id: 'own-pending', date: '03/12/2026', person: 'Transport', description: 'Site delivery', amount: 500, category: 'Travel', status: 'pending', created_by: 'employee-1' },
        { id: 'other-entry', date: '03/12/2026', person: 'Reddy Tiles', amount: 500, category: 'Materials', status: 'approved', created_by: 'employee-2' },
      ],
      role: 'employee',
      user: { id: 'employee-1' },
      customCats: [],
      filterPartner: 'all',
      filterMonth: null,
      searchQ: '',
      isFetching: false,
      ...setters,
    })

    render(<Entries />)
    fireEvent.click(screen.getByRole('button', { name: 'Share my entries on WhatsApp' }))

    await waitFor(() => expect(shareExpenseReportPdf).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'My expense report',
        totalText: '₹1,500',
        breakdownLabel: 'Expenses by category',
        entries: expect.arrayContaining([
          expect.objectContaining({
            person: 'Cement Depot',
            category: 'Materials',
            description: 'Cement bags',
            amount: 1000,
            weekKey: '2026-11-30',
            statusLabel: 'Approved',
          }),
          expect.objectContaining({
            person: 'Transport',
            category: 'Travel',
            amount: 500,
            statusLabel: 'Pending',
          }),
        ]),
      })
    ))
    const report = shareExpenseReportPdf.mock.calls[0][0]
    expect(report.entries).toHaveLength(2)
    expect(report.entries.map(entry => entry.person)).not.toContain('Reddy Tiles')
  })

  test('lets employees regenerate a report for a past week', async () => {
    useStore.mockReturnValue({
      entries: [
        { id: 'week-one', date: '03/12/2026', person: 'Cement Depot', amount: 1000, category: 'Materials', status: 'approved', created_by: 'employee-1' },
        { id: 'week-two', date: '10/12/2026', person: 'Transport', amount: 500, category: 'Travel', status: 'approved', created_by: 'employee-1' },
      ],
      role: 'employee',
      user: { id: 'employee-1' },
      customCats: [],
      filterPartner: 'all',
      filterMonth: null,
      searchQ: '',
      isFetching: false,
      ...setters,
    })

    render(<Entries />)
    fireEvent.click(screen.getByRole('button', { name: 'Advanced filters' }))
    fireEvent.change(screen.getByRole('combobox', { name: 'Filter by week' }), {
      target: { value: '2026-11-30' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Share my entries on WhatsApp' }))

    await waitFor(() => expect(shareExpenseReportPdf).toHaveBeenCalledWith(
      expect.objectContaining({
        entries: [expect.objectContaining({
          person: 'Cement Depot',
          weekKey: '2026-11-30',
          weekLabel: '30 Nov 2026 – 6 Dec 2026',
        })],
      })
    ))
  })

  test('lets partners edit and delete only entries they created', () => {
    useStore.mockReturnValue({
      entries: [
        { id: 'own-entry', date: '03/12/2026', person: 'Supplier A', description: 'Materials', amount: 1000, category: 'Materials', partner: 'S', status: 'approved', created_by: 'partner-1' },
        { id: 'other-entry', date: '03/12/2026', person: 'Supplier B', description: 'Materials', amount: 2000, category: 'Materials', partner: 'R', status: 'approved', created_by: 'partner-2' },
      ],
      role: 'partner',
      user: { id: 'partner-1' },
      customCats: [],
      filterPartner: 'all',
      filterMonth: null,
      searchQ: '',
      isFetching: false,
      ...setters,
    })

    render(<Entries />)

    expect(screen.getAllByText('Edit')).toHaveLength(1)
    expect(screen.getAllByText('Void')).toHaveLength(1)
  })

  test('provides direct Edit and Void actions inside entry details modal', () => {
    useStore.mockReturnValue({
      entries: [
        { id: 'detail-1', date: '03/12/2026', person: 'Metro Hardware', description: 'Pipes', amount: 1500, category: 'Materials', stage: 'Plumbing', status: 'pending', created_by: 'owner-1' },
      ],
      role: 'owner',
      user: { id: 'owner-1' },
      customCats: [],
      filterPartner: 'all',
      filterMonth: null,
      searchQ: '',
      isFetching: false,
      ...setters,
    })

    render(<Entries />)
    expect(screen.getByText(/Pending/)).toBeInTheDocument()
    expect(screen.getByText(/Plumbing/)).toBeInTheDocument()

    fireEvent.click(screen.getByText('Metro Hardware'))
    const dialog = screen.getByRole('dialog')
    const editBtn = Array.from(dialog.querySelectorAll('button')).find(b => b.textContent.includes('Edit'))
    fireEvent.click(editBtn)
    expect(setters.setEditingId).toHaveBeenCalledWith('detail-1')
    expect(setters.setPanel).toHaveBeenCalledWith('add')

    fireEvent.click(screen.getByText('Metro Hardware'))
    const reopenedDialog = screen.getByRole('dialog')
    const voidBtn = Array.from(reopenedDialog.querySelectorAll('button')).find(b => b.textContent.includes('Void'))
    fireEvent.click(voidBtn)
    expect(screen.getByRole('dialog')).toHaveTextContent(/Void 1 expense/i)
  })

  test('shows quick Reset filters button inside empty state when filters return no results', () => {
    useStore.mockReturnValue({
      entries: [
        { id: '1', date: '03/12/2026', person: 'Cement Depot', amount: 1000, category: 'Materials', status: 'approved' },
      ],
      role: 'owner',
      user: { id: 'owner-1' },
      customCats: [],
      filterPartner: 'all',
      filterMonth: null,
      searchQ: 'nonexistent-query',
      isFetching: false,
      ...setters,
    })

    render(<Entries />)
    expect(screen.getByText('No results')).toBeInTheDocument()
    fireEvent.click(screen.getAllByRole('button', { name: 'Reset filters' }).at(-1))
    expect(setters.setSearchQ).toHaveBeenCalledWith('')
  })
})
