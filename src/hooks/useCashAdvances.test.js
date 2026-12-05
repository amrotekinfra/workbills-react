import { calculateCashAdvanceBalances } from './useCashAdvances'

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
      { id: 'advance-2', amount: 250, spent: 300, balance: 0 },
    ])
  })
})
