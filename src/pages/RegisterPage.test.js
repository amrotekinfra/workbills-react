import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import RegisterPage from './RegisterPage'
import { supabase } from '../lib/supabase'
import { useToast } from '../components/Toast'

jest.mock('react-router-dom', () => ({
  useNavigate: () => jest.fn(),
  Link: ({ children }) => children,
}))

jest.mock('../lib/supabase', () => ({
  supabase: { from: jest.fn() },
}))

jest.mock('../components/Toast', () => ({
  useToast: jest.fn(),
}))

jest.mock('../hooks/useI18n', () => ({
  useI18n: () => ({
    t: (key, values = {}) => key.replace(/\{(\w+)\}/g, (match, name) =>
      Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match
    ),
  }),
}))

jest.mock('../components/LanguageSelect', () => ({
  __esModule: true,
  default: () => null,
}))

jest.mock('../lib/devLog', () => ({
  devLog: { error: jest.fn(), info: jest.fn(), warn: jest.fn() },
}))

jest.mock('../lib/rateLimiter', () => ({
  checkRateLimit: jest.fn(() => ({ limited: false })),
  recordFailedAttempt: jest.fn(),
  resetRateLimit: jest.fn(),
  getCountdownString: jest.fn(() => '1 minute'),
}))

describe('Company registration workflow', () => {
  const toast = jest.fn()
  const ownerId = 'company-uuid-1'
  const createdCompany = {
    id: ownerId,
    slug: 'sunshine-build',
    name: 'Sunshine Build',
    emoji: '🏗️',
    currency: 'INR',
    partners: [{ name: 'Raju', email: 'raju@example.com', role: 'partner' }],
  }
  let companyRow
  let lookupData
  let companyInsert
  let userInsert

  beforeEach(() => {
    jest.clearAllMocks()
    localStorage.clear()
    companyRow = null
    lookupData = null
    useToast.mockReturnValue(toast)

    const companyQuery = {}
    companyQuery.select = jest.fn(() => companyQuery)
    companyQuery.eq = jest.fn(() => companyQuery)
    companyQuery.maybeSingle = jest.fn(async () => ({ data: lookupData, error: null }))
    companyInsert = jest.fn(rows => {
      companyRow = rows[0]
      return companyQuery
    })
    companyQuery.insert = companyInsert
    companyQuery.single = jest.fn().mockResolvedValue({ data: createdCompany, error: null })
    userInsert = jest.fn().mockResolvedValue({ error: null })

    supabase.from.mockImplementation(table => table === 'companies'
      ? companyQuery
      : { insert: userInsert })
  })

  const renderPage = () => render(<RegisterPage />)

  const enterCompany = () => {
    fireEvent.change(screen.getByPlaceholderText('e.g. Amrotek Infra'), {
      target: { value: 'Sunshine Build' },
    })
    fireEvent.change(screen.getByPlaceholderText('you@gmail.com'), {
      target: { value: 'owner@example.com' },
    })
  }

  test('creates a unique company URL and links owner and partner users to its UUID', async () => {
    renderPage()
    enterCompany()
    await waitFor(() => expect(
      screen.getByText(/✓\s+workbills\.app\/sunshine-build/)
    ).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: '+ Add another partner' }))
    fireEvent.change(screen.getAllByPlaceholderText('Partner name')[1], {
      target: { value: 'Raju' },
    })
    fireEvent.change(screen.getAllByPlaceholderText('Email (optional)')[1], {
      target: { value: 'raju@example.com' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Create Company Workspace →' }))

    await waitFor(() => expect(
      screen.getByText('Your workspace is ready!')
    ).toBeInTheDocument())
    expect(companyRow).toEqual(expect.objectContaining({
      name: 'Sunshine Build',
      slug: 'sunshine-build',
      partners: [{ name: 'Raju', email: 'raju@example.com', role: 'partner' }],
    }))
    expect(userInsert).toHaveBeenNthCalledWith(1, [{
      company_id: ownerId,
      email: 'owner@example.com',
      role: 'owner',
    }])
    expect(userInsert).toHaveBeenNthCalledWith(2, [{
      company_id: ownerId,
      email: 'raju@example.com',
      role: 'partner',
    }])
    expect(JSON.parse(localStorage.getItem('wb_companies'))[0]).toEqual(expect.objectContaining({
      id: ownerId,
      slug: 'sunshine-build',
      ownerEmail: 'owner@example.com',
    }))
  })

  test('blocks registration when the requested URL is already taken', async () => {
    lookupData = { id: 'existing-company' }
    renderPage()
    enterCompany()
    fireEvent.click(screen.getByRole('button', { name: 'Create Company Workspace →' }))

    await waitFor(() => expect(toast).toHaveBeenCalledWith('Fix the URL before continuing'))
    expect(companyInsert).not.toHaveBeenCalled()
    expect(userInsert).not.toHaveBeenCalled()
  })
})
