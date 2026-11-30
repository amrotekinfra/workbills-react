import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import Workers from './Workers'
import { useStore, usePersistedStore } from '../store'
import { useEntries } from '../hooks/useEntries'
import { useToast } from '../components/Toast'

jest.mock('../store', () => ({
  useStore: jest.fn(),
  usePersistedStore: jest.fn(),
}))

jest.mock('../hooks/useEntries', () => ({
  useEntries: jest.fn(),
}))

jest.mock('../components/Toast', () => ({
  useToast: jest.fn(),
}))

jest.mock('../hooks/useI18n', () => ({
  useI18n: () => ({ t: key => key }),
}))

jest.mock('../components/Money', () => ({
  __esModule: true,
  default: () => null,
}))

jest.mock('../lib/supabase', () => ({
  fmt: value => String(value),
  parseDate: value => new Date(value),
  getCatInfo: () => ({ e: '', c: '' }),
  todayISO: () => '2026-11-29',
}))

describe('Workers payment form', () => {
  const save = jest.fn()
  const toast = jest.fn()

  beforeEach(() => {
    jest.clearAllMocks()
    save.mockResolvedValue('inserted')
    useStore.mockReturnValue({ entries: [], customCats: [] })
    usePersistedStore.mockReturnValue({
      activeCompany: { id: 'company-1', currency: 'INR' },
      activeProjectId: 'project-7',
    })
    useEntries.mockReturnValue({ save, isSaving: false })
    useToast.mockReturnValue(toast)
  })

  test('records worker wages against the selected project', async () => {
    render(<Workers />)

    fireEvent.click(screen.getByRole('button', { name: '＋ Record Payment' }))
    fireEvent.change(screen.getByPlaceholderText('e.g. Raju Mestri, Suresh Labour'), {
      target: { value: 'Murali' },
    })
    fireEvent.change(screen.getByPlaceholderText('0'), {
      target: { value: '1000' },
    })
    fireEvent.click(screen.getByRole('button', { name: '✅ Record Payment' }))

    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({
      person: 'Murali',
      amount: 1000,
      category: 'Labour & Wages',
      projectId: 'project-7',
    })))
    expect(toast).toHaveBeenCalledWith('✅ Payment recorded')
    await waitFor(() => expect(
      screen.queryByPlaceholderText('e.g. Raju Mestri, Suresh Labour')
    ).not.toBeInTheDocument())
  })

  test('does not save a worker payment with an invalid amount', () => {
    render(<Workers />)
    fireEvent.click(screen.getByRole('button', { name: '＋ Record Payment' }))
    fireEvent.change(screen.getByPlaceholderText('e.g. Raju Mestri, Suresh Labour'), {
      target: { value: 'Murali' },
    })
    fireEvent.click(screen.getByRole('button', { name: '✅ Record Payment' }))

    expect(save).not.toHaveBeenCalled()
    expect(toast).toHaveBeenCalledWith('Enter a valid amount')
  })

  test('does not autofocus the worker name input on open so mobile Safari does not auto-zoom', () => {
    render(<Workers />)
    fireEvent.click(screen.getByRole('button', { name: '＋ Record Payment' }))
    const input = screen.getByPlaceholderText('e.g. Raju Mestri, Suresh Labour')
    expect(input).not.toHaveFocus()
    expect(input).not.toHaveAttribute('autofocus')
  })

  test('tracks half-day muster roll, daily rate, and settles net payable', async () => {
    localStorage.clear()
    useStore.mockReturnValue({
      user: { id: 'u1' },
      isDemo: false,
      entries: [
        {
          id: 'w1',
          person: 'Raju',
          category: 'Labour & Wages',
          amount: 200,
          date: '29/11/2026',
          status: 'approved',
          payMode: 'Cash',
        },
      ],
      customCats: [],
    })

    render(<Workers />)
    fireEvent.click(screen.getByText('Raju'))

    fireEvent.change(screen.getByLabelText(/Daily rate/i), { target: { value: '500' } })
    fireEvent.click(screen.getByRole('button', { name: /Half day/i }))

    const settleBtn = await screen.findByRole('button', { name: /Settle Net Payable/i })
    fireEvent.click(settleBtn)

    expect(screen.getByPlaceholderText('e.g. Raju Mestri, Suresh Labour')).toHaveValue('Raju')
    expect(screen.getByPlaceholderText('0')).toHaveValue(50)
  })
})
