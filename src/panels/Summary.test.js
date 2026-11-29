import { render, screen, within } from '@testing-library/react'
import SummaryPanel from './Summary'
import { useStore, usePersistedStore } from '../store'

jest.mock('../store', () => ({
  useStore: jest.fn(),
  usePersistedStore: jest.fn(),
  partnerConfig: () => ({ isMulti: false, count: 1, partners: [] }),
}))

jest.mock('../hooks/useI18n', () => ({
  useI18n: () => ({
    t: (key, values = {}) => key.replace(/\{(\w+)\}/g, (match, name) =>
      Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match
    ),
    locale: 'en',
  }),
}))

jest.mock('../lib/supabase', () => ({
  pCode: index => ['S', 'R'][index],
  pColor: () => '#000000',
  pBg: () => '#ffffff',
  getCatInfo: () => ({ e: '📦', c: '#000000' }),
  parseDate: value => {
    const [day, month, year] = value.split('/').map(Number)
    return new Date(year, month - 1, day)
  },
}))

describe('Summary spending totals', () => {
  beforeEach(() => {
    useStore.mockReturnValue({
      entries: [
        {
          id: 'advance-1',
          date: '29/11/2026',
          person: 'Murali',
          category: 'Advance / Hand Loan',
          amount: 100000,
          pay_mode: 'Cash',
          status: 'approved',
        },
        {
          id: 'expense-1',
          date: '29/11/2026',
          person: 'Torrent',
          category: 'Other',
          amount: 34000,
          pay_mode: 'Cash',
          status: 'approved',
        },
        {
          id: 'expense-2',
          date: '29/11/2026',
          person: 'NHAI',
          category: 'Civil / Admin',
          amount: 25000,
          pay_mode: 'Cash',
          status: 'approved',
        },
      ],
      customCats: [],
    })
    usePersistedStore.mockReturnValue({
      activeCompany: { currency: 'INR' },
    })
  })

  test('includes worker advances in total spend, category breakdown, and payees', () => {
    const { container } = render(<SummaryPanel />)
    const totalSpend = container.querySelector('.heroAmt')
    const categoryPanel = screen.getByText('Spend by Category').parentElement.parentElement
    const advanceCategory = categoryPanel.querySelector('.catItem')
    const payeeList = screen.getByText('Top Payees').parentElement.nextElementSibling

    expect(totalSpend).toHaveTextContent('1,59,000')
    expect(advanceCategory).toHaveTextContent('Advance / Hand Loan')
    expect(advanceCategory).toHaveTextContent('1,00,000')
    expect(within(payeeList).getByText('Murali')).toBeInTheDocument()
    expect(payeeList).toHaveTextContent('1,00,000')
  })

  test('excludes rejected advances from summary totals', () => {
    useStore.mockReturnValue({
      entries: [{
        id: 'advance-rejected',
        date: '29/11/2026',
        person: 'Murali',
        category: 'Advance / Hand Loan',
        amount: 100000,
        status: 'rejected',
      }],
      customCats: [],
    })

    const { container } = render(<SummaryPanel />)
    expect(container.querySelector('.heroAmt')).toHaveTextContent('0')
    expect(screen.queryByText('Advance / Hand Loan')).not.toBeInTheDocument()
  })

  test('excludes pending entries from approved spend and reports them separately', () => {
    useStore.mockReturnValue({
      entries: [
        {
          id: 'approved-1',
          date: '29/11/2026',
          person: 'Supplier',
          category: 'Materials',
          amount: 10000,
          status: 'approved',
        },
        {
          id: 'pending-1',
          date: '29/11/2026',
          person: 'Worker',
          category: 'Labour',
          amount: 30000,
          status: 'pending',
        },
        {
          id: 'rejected-1',
          date: '29/11/2026',
          person: 'Other',
          category: 'Other',
          amount: 50000,
          status: 'rejected',
        },
      ],
      customCats: [],
    })

    const { container } = render(<SummaryPanel />)

    expect(container.querySelector('.heroAmt')).toHaveTextContent('10,000')
    expect(screen.getByText('Approved Spend')).toBeInTheDocument()
    const pendingSummary = container.querySelector('.pendingSummary')
    expect(pendingSummary).toHaveTextContent('Awaiting approval')
    expect(pendingSummary).toHaveTextContent('1 pending entries')
    expect(pendingSummary).toHaveTextContent('30,000')
    expect(pendingSummary).toHaveTextContent('Not included in approved spend')
    expect(pendingSummary).not.toHaveTextContent('50,000')
  })
})
