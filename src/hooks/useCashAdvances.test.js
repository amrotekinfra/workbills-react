import { calculateCashAdvanceBalances, summarizeEmployeeAdvances } from './useCashAdvances'

jest.mock('../lib/supabase', () => ({ supabase: null }))
jest.mock('../store', () => ({
  useStore: jest.fn(),
  usePersistedStore: jest.fn(),
}))

describe('calculateCashAdvanceBalances', () => {
  test('counts active expenses and releases rejected or voided amounts', () => {
    const advances = [
      { id: 'advance-1', amount: '1000' },
      { id: 'advance-2', amount: 250 },
    ]
    const expenses = [
      { advance_id: 'advance-1', amount: '300', status: 'approved', voided_at: null },
      { advance_id: 'advance-1', amount: 200, status: 'pending', voided_at: null },
      { advance_id: 'advance-1', amount: 400, status: 'rejected', voided_at: null },
      { advance_id: 'advance-1', amount: 300, status: 'approved', voided_at: '2026-01-02T00:00:00Z' },
      { advance_id: 'advance-2', amount: 300, status: 'approved', voided_at: null },
    ]

    expect(calculateCashAdvanceBalances(advances, expenses)).toEqual([
      { id: 'advance-1', amount: '1000', spent: 500, balance: 500 },
      { id: 'advance-2', amount: 250, spent: 300, balance: -50 },
    ])
  })

  test('automatically allocates unlinked expenses to the oldest employee advances', () => {
    const advances = [
      { id: 'advance-1', employee_id: 'employee-1', amount: 1000, received_date: '2026-01-01' },
      { id: 'advance-2', employee_id: 'employee-1', amount: 250, received_date: '2026-02-01' },
    ]
    const expenses = [
      { advance_id: null, created_by: 'employee-1', amount: 800, date: '03/01/2026', status: 'approved' },
      { advance_id: null, created_by: 'employee-1', amount: 700, date: '04/01/2026', status: 'pending' },
      { advance_id: null, created_by: 'employee-1', amount: 400, date: '05/01/2026', status: 'rejected' },
    ]

    expect(calculateCashAdvanceBalances(advances, expenses).map(({ id, spent, balance }) => ({
      id, spent, balance,
    }))).toEqual([
      { id: 'advance-1', spent: 1000, balance: 0 },
      { id: 'advance-2', spent: 500, balance: -250 },
    ])
    expect(summarizeEmployeeAdvances(advances, expenses)).toEqual([{
      employee_id: 'employee-1',
      employee_name: undefined,
      employee_email: undefined,
      received: 1250,
      spent: 1500,
      balance: -250,
    }])
  })
})
