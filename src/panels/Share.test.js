import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import SharePanel from './Share'
import { useStore, usePersistedStore } from '../store'
import { csvDownload } from '../lib/businessTools'
import { shareHtmlDocument } from '../lib/shareUtils'

jest.mock('../store', () => ({
  useStore: jest.fn(),
  usePersistedStore: jest.fn(),
  partnerConfig: () => ({ count: 0, partners: [] }),
}))

jest.mock('../hooks/useI18n', () => ({
  useI18n: () => ({
    locale: 'en',
    t: (key, values = {}) => key.replace(/\{(\w+)\}/g, (match, name) =>
      Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match
    ),
  }),
}))

jest.mock('../components/Toast', () => ({
  useToast: () => jest.fn(),
}))

jest.mock('../hooks/useVendors', () => ({
  useVendors: () => ({ isLoading: false }),
}))

jest.mock('../lib/businessTools', () => ({
  csvDownload: jest.fn(),
}))

jest.mock('../lib/shareUtils', () => ({
  shareHtmlDocument: jest.fn().mockResolvedValue('downloaded'),
  printHtmlDocument: jest.fn(() => true),
  shareWhatsAppText: jest.fn().mockResolvedValue('shared'),
}))

jest.mock('../lib/supabase', () => ({
  fmt: (amount, symbol) => `${symbol}${Number(amount || 0).toLocaleString('en-IN')}`,
  fmtDate: value => {
    if (!value) return ''
    const [year, month, day] = value.split('-')
    return `${day}/${month}/${year}`
  },
  parseDate: value => {
    const [day, month, year] = value.split('/').map(Number)
    return new Date(year, month - 1, day)
  },
  pCode: () => 'S',
  getCatInfo: () => ({ e: '📦', c: '#000000' }),
}))

describe('Share payee statements', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    const payee = 'Acme & Co <script>'
    useStore.mockReturnValue({
      customCats: [],
      entries: [
        {
          date: '10/03/2024',
          person: payee,
          description: '<img src=x onerror=alert(1)>',
          category: 'Materials',
          amount: 1000,
          payMode: 'Cash',
          status: 'approved',
        },
        {
          date: '11/03/2024',
          person: payee,
          description: 'Pending invoice',
          category: 'Materials',
          amount: 500,
          status: 'pending',
        },
        {
          date: '10/03/2024',
          person: 'Another vendor',
          description: 'Other payee',
          category: 'Materials',
          amount: 9000,
          status: 'approved',
        },
      ],
      vendorLedger: [
        {
          date: '10/03/2024',
          vendor_name: payee,
          type: 'payment',
          description: 'Separate ledger payment',
          amount: 700,
        },
        {
          date: '10/03/2024',
          vendor_name: payee,
          type: 'credit',
          description: 'Materials on credit',
          amount: 250,
        },
        {
          date: '01/03/2024',
          vendor_name: payee,
          type: 'credit',
          description: 'Outside requested range',
          amount: 300,
        },
      ],
    })
    usePersistedStore.mockReturnValue({
      activeCompany: { name: 'Test Company', currency: 'INR' },
    })
  })

  test('filters custom-range transactions, separates totals, and escapes shared HTML', async () => {
    render(<SharePanel />)
    fireEvent.change(screen.getByLabelText('Individual payee / vendor'), {
      target: { value: 'Acme & Co <script>' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Custom range' }))
    fireEvent.change(screen.getByLabelText('From date'), { target: { value: '2024-03-10' } })
    fireEvent.change(screen.getByLabelText('To date'), { target: { value: '2024-03-12' } })

    fireEvent.click(screen.getByRole('button', { name: '📤 Share / Download Report (4)' }))
    await waitFor(() => expect(shareHtmlDocument).toHaveBeenCalledTimes(1))

    const html = shareHtmlDocument.mock.calls[0][0].html
    expect(html).toContain('Approved expenses')
    expect(html).toContain('₹1,000')
    expect(html).toContain('₹500')
    expect(html).toContain('₹700')
    expect(html).toContain('₹250')
    expect(html).toContain('Vendor ledger credits')
    expect(html).toContain('Vendor ledger payments')
    expect(html).not.toContain('₹9,000')
    expect(html).not.toContain('Outside requested range')
    expect(html).toContain('Acme &amp; Co &lt;script&gt;')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(html).not.toContain('<img src=x onerror=alert(1)>')

    fireEvent.click(screen.getByRole('button', { name: '⬇ Export CSV' }))
    expect(csvDownload).toHaveBeenCalledTimes(1)
    expect(csvDownload.mock.calls[0][2]).toHaveLength(4)
    expect(csvDownload.mock.calls[0][2].map(row => row[1])).toEqual([
      'Expense',
      'Expense',
      'Vendor ledger',
      'Vendor ledger',
    ])
    expect(csvDownload.mock.calls[0][2].some(row => row[3] === 'Outside requested range')).toBe(false)
  })

  test('shows a validation error and suppresses exports for a reversed date range', () => {
    render(<SharePanel />)
    fireEvent.click(screen.getByRole('button', { name: 'Custom range' }))
    fireEvent.change(screen.getByLabelText('From date'), { target: { value: '2024-03-12' } })
    fireEvent.change(screen.getByLabelText('To date'), { target: { value: '2024-03-10' } })

    expect(screen.getByText('Start date must be on or before end date')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Share \/ Download Report/ })).not.toBeInTheDocument()
    expect(shareHtmlDocument).not.toHaveBeenCalled()
  })
})
