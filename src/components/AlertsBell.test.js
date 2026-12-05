import { render, screen, fireEvent } from '@testing-library/react'
import AlertsBell from './AlertsBell'
import { useStore, usePersistedStore } from '../store'

jest.mock('../lib/supabase', () => ({
  supabase: null,
}))

jest.mock('../store', () => ({
  useStore: jest.fn(),
  usePersistedStore: jest.fn(),
}))

jest.mock('../hooks/useI18n', () => ({
  useI18n: () => ({
    t: (key, values = {}) => String(key || '').replace(/\{(\w+)\}/g, (match, name) =>
      Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match
    ),
  }),
}))

jest.mock('../hooks/useEquipment', () => ({
  useEquipment: () => ({
    hires: [{ id: 'h1', is_ongoing: true }],
  }),
}))

jest.mock('../hooks/useComplianceDocuments', () => ({
  useComplianceDocuments: () => ({
    documents: [],
  }),
}))

jest.mock('../hooks/useCashAdvances', () => ({
  useCashAdvances: () => ({ advances: [] }),
}))

describe('AlertsBell', () => {
  beforeEach(() => {
    localStorage.clear()
    usePersistedStore.mockReturnValue({ activeCompany: { id: 'c1' } })
    useStore.mockReturnValue({
      role: 'owner',
      isDemo: false,
      entries: [{ id: 'e1', status: 'pending' }],
      vendorLedger: [],
    })
  })

  test('shows badge count, opens popover, and navigates on alert click', () => {
    const onNavigate = jest.fn()
    render(<AlertsBell onNavigate={onNavigate} />)

    const bell = screen.getByRole('button', { name: /Alerts \(3\)/i })
    expect(bell).toHaveTextContent('3')

    fireEvent.click(bell)
    expect(screen.getByRole('dialog', { name: 'Actionable Alerts' })).toBeInTheDocument()

    fireEvent.click(screen.getByText('1 pending approval'))
    expect(onNavigate).toHaveBeenCalledWith('approvals')
  })
})
