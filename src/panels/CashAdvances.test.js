import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import CashAdvances from './CashAdvances'
import { useStore, usePersistedStore } from '../store'
import { useCashAdvances } from '../hooks/useCashAdvances'
import { useToast } from '../components/Toast'

jest.mock('../store', () => ({
  useStore: jest.fn(),
  usePersistedStore: jest.fn(),
}))

jest.mock('../hooks/useCashAdvances', () => ({
  useCashAdvances: jest.fn(),
}))

jest.mock('../hooks/useProjectOptions', () => ({
  useProjectOptions: () => ({ projects: [], error: null }),
}))

jest.mock('../components/Toast', () => ({
  useToast: jest.fn(),
}))

jest.mock('../hooks/useI18n', () => ({
  useI18n: () => ({ t: (key, values = {}) => String(key).replace(/\{(\w+)\}/g, (_, name) => values[name] ?? `{${name}}`) }),
}))

jest.mock('../lib/supabase', () => ({
  fmt: (amount, symbol) => `${symbol}${amount}`,
  todayISO: () => '2026-11-29',
}))

describe('CashAdvances panel', () => {
  const recordAdvance = jest.fn()
  const acknowledgeAdvance = jest.fn()
  const toast = jest.fn()

  beforeEach(() => {
    jest.clearAllMocks()
    usePersistedStore.mockReturnValue({
      activeCompany: { id: 'company-1', currency: 'INR' },
      activeProjectId: '',
    })
    useToast.mockReturnValue(toast)
    useCashAdvances.mockReturnValue({
      advances: [],
      isLoading: false,
      error: null,
      recordAdvance,
      isRecording: false,
      acknowledgeAdvance,
      isAcknowledging: false,
    })
  })

  test('records an employee-reported advance', async () => {
    useStore.mockReturnValue({ role: 'employee', projectIds: [], isDemo: false })
    render(<CashAdvances />)

    fireEvent.change(screen.getByLabelText('Amount (₹)'), { target: { value: '12500' } })
    fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'Site cash' } })
    fireEvent.click(screen.getByRole('button', { name: 'Record cash advance' }))

    await waitFor(() => expect(recordAdvance).toHaveBeenCalledWith({
      receivedDate: '2026-11-29',
      amount: 12500,
      paymentMethod: 'Cash',
      projectId: null,
      note: 'Site cash',
    }))
  })

  test('lets management acknowledge an employee report', async () => {
    useStore.mockReturnValue({ role: 'owner', projectIds: [], isDemo: false })
    useCashAdvances.mockReturnValue({
      advances: [{
        id: 'advance-1',
        employee_name: 'Employee One',
        received_date: '2026-11-28',
        amount: 1000,
        spent: 200,
        balance: 800,
        payment_method: 'Cash',
        acknowledged_at: null,
        note: '',
      }],
      isLoading: false,
      error: null,
      recordAdvance,
      isRecording: false,
      acknowledgeAdvance,
      isAcknowledging: false,
    })
    render(<CashAdvances />)

    fireEvent.click(screen.getByRole('button', { name: 'Mark reviewed' }))
    await waitFor(() => expect(acknowledgeAdvance).toHaveBeenCalledWith('advance-1'))
  })
})
