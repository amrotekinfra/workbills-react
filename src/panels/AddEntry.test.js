import { fireEvent, render, screen } from '@testing-library/react'
import AddEntry from './AddEntry'
import { useStore, usePersistedStore } from '../store'
import { useEntries } from '../hooks/useEntries'
import { useToast } from '../components/Toast'

jest.mock('../store', () => ({
  useStore: jest.fn(),
  usePersistedStore: jest.fn(),
  partnerConfig: () => ({ partners: ['Owner'], count: 1, isSolo: true, isMulti: false }),
  ROLE: {},
}))

jest.mock('../hooks/useEntries', () => ({
  useEntries: jest.fn(),
}))

jest.mock('../components/Toast', () => ({
  useToast: jest.fn(),
}))

jest.mock('../hooks/useProjectOptions', () => ({
  useProjectOptions: () => ({ projects: [], error: null }),
}))

jest.mock('../hooks/useI18n', () => ({
  useI18n: () => ({
    t: (key, values = {}) => String(key || '').replace(/\{(\w+)\}/g, (match, name) =>
      Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match
    ),
  }),
}))

jest.mock('../lib/supabase', () => ({
  SYS_CATS: [{ n: 'Labour & Wages', e: '👷', c: '#065f46' }],
  pCode: index => ['S', 'R'][index] || `P${index + 1}`,
  pColor: () => '#3a6652',
  pBg: () => '#edf5f1',
  fmt: (amount, sym) => `${sym}${amount}`,
  todayISO: () => '2026-11-29',
}))

describe('AddEntry panel', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    sessionStorage.clear()
    useStore.mockReturnValue({
      user: { id: 'u1' },
      role: 'employee',
      entries: [],
      selPartner: 'S',
      selPayMode: 'UPI',
      editingId: null,
      customCats: [],
      setSelPartner: jest.fn(),
      setSelPayMode: jest.fn(),
      setEditingId: jest.fn(),
      setPanel: jest.fn(),
    })
    usePersistedStore.mockReturnValue({
      activeCompany: {
        id: 'company-1',
        currency: 'INR',
        employee_auto_approval_limit: 30000,
      },
      activeProjectId: '',
    })
    useEntries.mockReturnValue({ save: jest.fn(), isSaving: false })
    useToast.mockReturnValue(jest.fn())
  })

  test('renders for an employee and updates approval button label as amount changes', () => {
    render(<AddEntry />)

    expect(screen.getByRole('button', { name: '💾 Save Entry' })).toBeInTheDocument()

    fireEvent.change(screen.getByPlaceholderText('0'), { target: { value: '35,000' } })
    expect(screen.getByRole('button', { name: '📤 Submit for Approval' })).toBeInTheDocument()

    fireEvent.change(screen.getByPlaceholderText('0'), { target: { value: '5000' } })
    expect(screen.getByRole('button', { name: '💾 Save Entry' })).toBeInTheDocument()
  })
})
