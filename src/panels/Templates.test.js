import { fireEvent, render, screen } from '@testing-library/react'
import Templates from './Templates'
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
  useI18n: () => ({
    t: (key, values = {}) => String(key || '').replace(/\{(\w+)\}/g, (match, name) =>
      Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match
    ),
  }),
}))

jest.mock('../lib/supabase', () => ({
  SYS_CATS: [{ n: 'Labour & Wages', e: '👷', c: '#065f46' }],
  getCatInfo: () => ({ e: '👷', c: '#065f46' }),
  fmt: (amount, sym) => `${sym}${amount}`,
}))

describe('Templates panel', () => {
  const setPanel = jest.fn()
  const setEditingId = jest.fn()
  const toast = jest.fn()

  beforeEach(() => {
    jest.clearAllMocks()
    localStorage.clear()
    sessionStorage.clear()
    useStore.mockReturnValue({
      role: 'employee',
      entries: [{
        id: 'e-1',
        person: 'Raju',
        description: 'Day labour',
        amount: 900,
        category: 'Labour & Wages',
        payMode: 'Cash',
      }],
      customCats: [],
      setPanel,
      setEditingId,
    })
    usePersistedStore.mockReturnValue({
      activeCompany: { id: 'company-1', currency: 'INR' },
    })
    useEntries.mockReturnValue({ save: jest.fn() })
    useToast.mockReturnValue(toast)
  })

  test('renders saved templates, creates a template, and loads a template without crashing', () => {
    localStorage.setItem('wb_templates_company-1', JSON.stringify([{
      id: 1,
      name: 'Morning Gang',
      person: 'Sai Mestri',
      description: 'Masonry',
      amount: 1500,
      category: 'Labour & Wages',
      payMode: 'Cash',
      notes: '',
    }]))

    render(<Templates />)

    expect(screen.getByText('Morning Gang')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Use' }))
    expect(setEditingId).toHaveBeenCalledWith(null)
    expect(setPanel).toHaveBeenCalledWith('add')
    expect(toast).toHaveBeenCalledWith('📋 Template loaded — review & save')

    fireEvent.click(screen.getByRole('button', { name: '＋ Save' }))
    expect(toast).toHaveBeenCalledWith('✓ Saved as template')
  })
})
