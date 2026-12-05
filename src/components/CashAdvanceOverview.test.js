import { fireEvent, render, screen } from '@testing-library/react'
import CashAdvanceOverview from './CashAdvanceOverview'
import { useStore, usePersistedStore } from '../store'
import { useCashAdvances } from '../hooks/useCashAdvances'

jest.mock('../store', () => ({
  useStore: jest.fn(),
  usePersistedStore: jest.fn(),
}))

jest.mock('../hooks/useCashAdvances', () => ({
  useCashAdvances: jest.fn(),
}))

jest.mock('../hooks/useI18n', () => ({
  useI18n: () => ({ t: key => key }),
}))

jest.mock('../lib/supabase', () => ({
  fmt: (amount, symbol) => `${symbol}${amount}`,
}))

describe('CashAdvanceOverview', () => {
  const setPanel = jest.fn()

  beforeEach(() => {
    jest.clearAllMocks()
    usePersistedStore.mockReturnValue({
      activeCompany: { currency: 'INR' },
    })
    useCashAdvances.mockReturnValue({
      employeeSummaries: [{
        employee_id: 'employee-1',
        employee_name: 'Employee One',
        received: 30000,
        spent: 12000,
        balance: 18000,
      }],
      isLoading: false,
      error: null,
    })
  })

  test('shows received, all-entry spend and remaining balance on the home view', () => {
    useStore.mockReturnValue({
      role: 'employee',
      user: { id: 'employee-1' },
      setPanel,
    })
    render(<CashAdvanceOverview />)

    expect(screen.getByText('₹30000')).toBeInTheDocument()
    expect(screen.getByText('₹12000')).toBeInTheDocument()
    expect(screen.getByText('₹18000')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'View cash advances' }))
    expect(setPanel).toHaveBeenCalledWith('advances')
  })
})
