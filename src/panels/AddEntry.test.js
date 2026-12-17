import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import AddEntry from './AddEntry'
import { supabase } from '../lib/supabase'
import { useStore, usePersistedStore } from '../store'
import { useEntries } from '../hooks/useEntries'
import { useCashAdvances } from '../hooks/useCashAdvances'
import { useToast } from '../components/Toast'
import { askAI } from '../lib/aiClient'
import { compressImage } from '../lib/imageCompression'
import { recordInventoryMovement } from '../lib/inventoryStore'

jest.mock('../store', () => ({
  useStore: jest.fn(),
  usePersistedStore: jest.fn(),
  partnerConfig: () => ({ partners: ['Owner'], count: 1, isSolo: true, isMulti: false }),
  ROLE: {},
}))

jest.mock('../hooks/useEntries', () => ({
  useEntries: jest.fn(),
}))

jest.mock('../hooks/useCashAdvances', () => ({
  useCashAdvances: jest.fn(),
}))

jest.mock('../components/Toast', () => ({
  useToast: jest.fn(),
}))

jest.mock('../hooks/useProjectOptions', () => ({
  useProjectOptions: () => ({ projects: [], error: null }),
}))

jest.mock('../lib/aiClient', () => ({
  askAI: jest.fn(),
}))

jest.mock('../lib/imageCompression', () => ({
  compressImage: jest.fn(),
}))

jest.mock('../lib/inventoryStore', () => ({
  ...jest.requireActual('../lib/inventoryStore'),
  recordInventoryMovement: jest.fn(),
}))

jest.mock('../hooks/useI18n', () => ({
  useI18n: () => ({
    t: (key, values = {}) => String(key || '').replace(/\{(\w+)\}/g, (match, name) =>
      Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match
    ),
  }),
}))

jest.mock('../lib/supabase', () => ({
  supabase: {
    from: jest.fn(),
  },
  SYS_CATS: [
    { n: 'Labour & Wages', e: '👷', c: '#065f46' },
    { n: 'Cement', e: '🧱', c: '#92400e' },
  ],
  pCode: index => ['S', 'R'][index] || `P${index + 1}`,
  pColor: () => '#3a6652',
  pBg: () => '#edf5f1',
  fmt: (amount, sym) => `${sym}${amount}`,
  todayISO: () => '2026-11-29',
}))

describe('AddEntry panel', () => {
  let save
  let toast

  beforeEach(() => {
    jest.clearAllMocks()
    sessionStorage.clear()
    localStorage.clear()
    global.URL.createObjectURL = jest.fn(() => 'blob:mock-preview')
    global.URL.revokeObjectURL = jest.fn()
    save = jest.fn().mockResolvedValue('inserted')
    toast = jest.fn()
    useStore.mockReturnValue({
      user: { id: 'u1' },
      role: 'employee',
      isDemo: false,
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
    useEntries.mockReturnValue({ save, isSaving: false })
    useCashAdvances.mockReturnValue({ advances: [], error: null })
    useToast.mockReturnValue(toast)
  })

  test('renders for an employee and updates approval button label as amount changes', () => {
    render(<AddEntry />)

    expect(screen.getByRole('button', { name: '💾 Save Entry' })).toBeInTheDocument()

    fireEvent.change(screen.getByPlaceholderText('0'), { target: { value: '35,000' } })
    expect(screen.getByRole('button', { name: '📤 Submit for Approval' })).toBeInTheDocument()

    fireEvent.change(screen.getByPlaceholderText('0'), { target: { value: '5000' } })
    expect(screen.getByRole('button', { name: '💾 Save Entry' })).toBeInTheDocument()
  })

  test('accepts and saves decimal expense amounts', async () => {
    render(<AddEntry />)

    const amountInput = screen.getByPlaceholderText('0')
    fireEvent.change(amountInput, { target: { value: '12.5.0' } })
    expect(amountInput).toHaveValue('12.50')

    fireEvent.change(screen.getByPlaceholderText('e.g. Sai Mestri, Raju Lorry'), { target: { value: 'Ravi Traders' } })
    fireEvent.change(screen.getByPlaceholderText('e.g. 50 bags OPC cement'), { target: { value: 'Cement bags' } })
    fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'Labour & Wages' } })
    fireEvent.click(screen.getByRole('button', { name: '💾 Save Entry' }))

    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ amount: 12.5 })))
  })

  test('warns before saving a duplicate entry and saves only after confirmation', async () => {
    useStore.mockReturnValue({
      user: { id: 'u1' },
      role: 'owner',
      isDemo: false,
      entries: [
        { id: 'e1', date: '29/11/2026', person: 'Ravi Traders', amount: 1200, status: 'approved' },
      ],
      selPartner: 'S',
      selPayMode: 'UPI',
      editingId: null,
      customCats: [],
      setSelPartner: jest.fn(),
      setSelPayMode: jest.fn(),
      setEditingId: jest.fn(),
      setPanel: jest.fn(),
    })

    render(<AddEntry />)

    fireEvent.change(screen.getByPlaceholderText('e.g. Sai Mestri, Raju Lorry'), { target: { value: 'Ravi Traders' } })
    fireEvent.change(screen.getByPlaceholderText('e.g. 50 bags OPC cement'), { target: { value: 'Cement bags' } })
    fireEvent.change(screen.getByPlaceholderText('0'), { target: { value: '1200' } })
    fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'Labour & Wages' } })

    fireEvent.click(screen.getByRole('button', { name: '📤 Submit for Approval' }))
    expect(save).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent(/Ravi Traders/)

    fireEvent.click(screen.getByRole('button', { name: '⚠️ Save Duplicate Anyway' }))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
  })

  test('links a new expense to a selected cash advance', async () => {
    useCashAdvances.mockReturnValue({
      advances: [{
        id: 'advance-1',
        balance: 900,
        project_id: null,
        received_date: '2026-11-28',
      }],
      error: null,
    })
    render(<AddEntry />)

    fireEvent.change(screen.getByPlaceholderText('e.g. Sai Mestri, Raju Lorry'), { target: { value: 'Ravi Traders' } })
    fireEvent.change(screen.getByPlaceholderText('e.g. 50 bags OPC cement'), { target: { value: 'Cement delivery' } })
    fireEvent.change(screen.getByPlaceholderText('0'), { target: { value: '500' } })
    fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'Labour & Wages' } })
    fireEvent.change(screen.getByLabelText(/Specific cash advance/), { target: { value: 'advance-1' } })

    fireEvent.click(screen.getByRole('button', { name: '💾 Save Entry' }))
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({
      advanceId: 'advance-1',
    })))
  })

  test('prompts and records inventory stock-in when saving a linked material expense', async () => {
    render(<AddEntry />)

    fireEvent.change(screen.getByPlaceholderText('e.g. Sai Mestri, Raju Lorry'), { target: { value: 'Shree Cement' } })
    fireEvent.change(screen.getByPlaceholderText('e.g. 50 bags OPC cement'), { target: { value: '40 bags OPC' } })
    fireEvent.change(screen.getByPlaceholderText('0'), { target: { value: '16000' } })

    const selects = screen.getAllByRole('combobox')
    fireEvent.change(selects[0], { target: { value: 'Cement' } })

    const stockCheckbox = screen.getByLabelText(/Also add delivery to Inventory/i)
    fireEvent.click(stockCheckbox)
    fireEvent.change(screen.getByPlaceholderText('Qty received'), { target: { value: '40' } })

    fireEvent.click(screen.getByRole('button', { name: '💾 Save Entry' }))

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(recordInventoryMovement).toHaveBeenCalledWith(
      'company-1',
      expect.objectContaining({
        materialId: 'mat_cement',
        type: 'in',
        qty: 40,
        source: 'expense',
      }),
      { userId: 'u1', isDemo: false },
    )
  })

  test('scans an attached receipt photo via AI and pre-fills entry fields', async () => {
    compressImage.mockResolvedValue({
      blob: new Blob(['img'], { type: 'image/jpeg' }),
      dataUrl: 'data:image/jpeg;base64,AQID',
      name: 'bill.jpg',
      type: 'image/jpeg',
    })
    askAI.mockResolvedValue(JSON.stringify({
      person: 'UltraTech Supply',
      description: '25 bags OPC',
      amount: 9750,
      category: 'Cement',
      date: '2026-11-28',
      payMode: 'UPI',
      notes: 'INV-442',
    }))

    const { container } = render(<AddEntry />)
    const fileInput = container.querySelectorAll('input[type="file"]')[1]
    const file = new File(['abc'], 'bill.jpg', { type: 'image/jpeg' })
    fireEvent.change(fileInput, { target: { files: [file] } })

    const scanBtn = await screen.findByRole('button', { name: /Scan Receipt/i })
    fireEvent.click(scanBtn)

    await waitFor(() => expect(askAI).toHaveBeenCalledWith(expect.objectContaining({
      imageDataUrl: 'data:image/jpeg;base64,AQID',
    })))
    expect(screen.getByPlaceholderText('e.g. Sai Mestri, Raju Lorry')).toHaveValue('UltraTech Supply')
    expect(screen.getByPlaceholderText('e.g. 50 bags OPC cement')).toHaveValue('25 bags OPC')
    expect(screen.getByPlaceholderText('0')).toHaveValue('9750')
  })

  test('awaits pasted screenshot while editing a pending entry and uploads it on save', async () => {
    compressImage.mockResolvedValue({
      blob: new Blob(['png-bytes'], { type: 'image/jpeg' }),
      dataUrl: 'data:image/jpeg;base64,AQID',
      name: 'pasted.jpg',
      type: 'image/jpeg',
    })
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        read: jest.fn().mockResolvedValue([
          {
            types: ['image/png'],
            getType: jest.fn().mockResolvedValue(new Blob(['raw-png'], { type: 'image/png' })),
          },
        ]),
      },
    })

    useStore.mockReturnValue({
      user: { id: 'u1' },
      role: 'owner',
      isDemo: false,
      entries: [
        {
          id: 'edit-pending-1',
          date: '29/11/2026',
          person: 'Cement Mart',
          description: '20 bags',
          amount: 7600,
          category: 'Cement',
          payMode: 'UPI',
          status: 'pending',
          version: 1,
        },
      ],
      selPartner: 'S',
      selPayMode: 'UPI',
      editingId: 'edit-pending-1',
      customCats: [],
      setSelPartner: jest.fn(),
      setSelPayMode: jest.fn(),
      setEditingId: jest.fn(),
      setPanel: jest.fn(),
    })

    render(<AddEntry />)

    fireEvent.click(screen.getByRole('button', { name: /Paste Screenshot/i }))

    await waitFor(() => expect(screen.getByRole('img', { name: 'receipt' })).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: '✓ Update Entry' }))

    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({
      editingId: 'edit-pending-1',
      photoFile: expect.any(Blob),
    })))
  })

  test('updates an approved entry directly when attaching a photo without changing price', async () => {
    compressImage.mockResolvedValue({
      blob: new Blob(['png-bytes'], { type: 'image/jpeg' }),
      dataUrl: 'data:image/jpeg;base64,AQID',
      name: 'pasted.jpg',
      type: 'image/jpeg',
    })

    useStore.mockReturnValue({
      user: { id: 'u1' },
      role: 'owner',
      isDemo: false,
      entries: [
        {
          id: 'edit-approved-1',
          date: '29/11/2026',
          person: 'Cement Mart',
          description: '20 bags',
          amount: 7600,
          category: 'Cement',
          payMode: 'UPI',
          status: 'approved',
          version: 2,
        },
      ],
      selPartner: 'S',
      selPayMode: 'UPI',
      editingId: 'edit-approved-1',
      customCats: [],
      setSelPartner: jest.fn(),
      setSelPayMode: jest.fn(),
      setEditingId: jest.fn(),
      setPanel: jest.fn(),
    })

    const { container } = render(<AddEntry />)
    const formEl = container.firstChild
    const imgFile = new File(['png-bytes'], 'screen.png', { type: 'image/png' })
    fireEvent.paste(formEl, {
      clipboardData: {
        items: [{ type: 'image/png', getAsFile: () => imgFile }],
        files: [imgFile],
      },
    })

    await waitFor(() => expect(screen.getByRole('img', { name: 'receipt' })).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: '✓ Update Entry' }))
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({
      editingId: 'edit-approved-1',
      amount: 7600,
      photoFile: expect.any(Blob),
    })))
  })

  test('requires correction approval when changing price or deleting screenshot on an approved entry', async () => {
    useStore.mockReturnValue({
      user: { id: 'u1' },
      role: 'owner',
      isDemo: false,
      entries: [
        {
          id: 'edit-approved-2',
          date: '29/11/2026',
          person: 'Cement Mart',
          description: '20 bags',
          amount: 7600,
          category: 'Cement',
          payMode: 'UPI',
          photoUrl: 'https://example.com/receipt.jpg',
          status: 'approved',
          version: 2,
        },
      ],
      selPartner: 'S',
      selPayMode: 'UPI',
      editingId: 'edit-approved-2',
      customCats: [],
      setSelPartner: jest.fn(),
      setSelPayMode: jest.fn(),
      setEditingId: jest.fn(),
      setPanel: jest.fn(),
    })

    render(<AddEntry />)

    // Same price + existing photo kept => direct update
    expect(screen.getByRole('button', { name: '✓ Update Entry' })).toBeInTheDocument()

    // Deleting existing screenshot => requires correction approval
    fireEvent.click(screen.getByRole('button', { name: '✕ Remove' }))
    fireEvent.click(screen.getByRole('button', { name: '📤 Submit Correction for Approval' }))
    expect(save).not.toHaveBeenCalled()
    expect(toast).toHaveBeenCalledWith('Enter a reason with at least four characters for this correction.')

    fireEvent.click(screen.getByRole('button', { name: /Added \/ updated receipt photo/i }))
    fireEvent.click(screen.getByRole('button', { name: '📤 Submit Correction for Approval' }))

    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({
      editingId: 'edit-approved-2',
      correctionReason: 'Added / updated receipt photo',
      existingPhotoUrl: null,
    })))
  })

  test('displays persistent inline error alert if saving an edit fails', async () => {
    save.mockRejectedValueOnce(new Error('Photo upload failed: bucket permission denied'))
    useStore.mockReturnValue({
      user: { id: 'u1' },
      role: 'owner',
      isDemo: false,
      entries: [
        {
          id: 'edit-pending-2',
          date: '29/11/2026',
          person: 'Cement Mart',
          description: '20 bags',
          amount: 7600,
          category: 'Cement',
          payMode: 'UPI',
          status: 'pending',
          version: 1,
        },
      ],
      selPartner: 'S',
      selPayMode: 'UPI',
      editingId: 'edit-pending-2',
      customCats: [],
      setSelPartner: jest.fn(),
      setSelPayMode: jest.fn(),
      setEditingId: jest.fn(),
      setPanel: jest.fn(),
    })

    render(<AddEntry />)
    fireEvent.click(screen.getByRole('button', { name: '✓ Update Entry' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Photo upload failed: bucket permission denied')
  })

  test('increments amount with quick amount chips', () => {
    render(<AddEntry />)
    fireEvent.click(screen.getByRole('button', { name: '+₹500' }))
    fireEvent.click(screen.getByRole('button', { name: '+₹1,000' }))
    expect(screen.getByPlaceholderText('0')).toHaveValue('1500')
  })

  test('lets an employee create a new category inline when entering a bill', async () => {
    const setCustomCats = jest.fn()
    const insertMock = jest.fn().mockResolvedValue({ error: null })
    supabase.from.mockReturnValue({ insert: insertMock })
    useStore.mockReturnValue({
      user: { id: 'emp-1' },
      role: 'employee',
      isDemo: false,
      entries: [],
      selPartner: 'S',
      selPayMode: 'UPI',
      editingId: null,
      customCats: [],
      setSelPartner: jest.fn(),
      setSelPayMode: jest.fn(),
      setEditingId: jest.fn(),
      setPanel: jest.fn(),
      setCustomCats,
    })

    render(<AddEntry />)
    fireEvent.click(screen.getByRole('button', { name: '+ New category' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'New category name' }), {
      target: { value: 'Scaffolding' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Add category' }))

    await waitFor(() => expect(insertMock).toHaveBeenCalledWith([{
      company_id: 'company-1',
      name: 'Scaffolding',
      emoji: '📦',
      color: '#0d7a5f',
    }]))
    expect(setCustomCats).toHaveBeenCalledWith([{ n: 'Scaffolding', e: '📦', c: '#0d7a5f' }])
    expect(toast).toHaveBeenCalledWith('✓ Category added')
  })

  test('lets an employee update a wrongly selected category on an approved entry without approval', async () => {
    useStore.mockReturnValue({
      user: { id: 'emp-1' },
      role: 'employee',
      isDemo: false,
      entries: [
        {
          id: 'emp-approved-1',
          date: '29/11/2026',
          person: 'Hardware Store',
          description: 'Bolts and washers',
          amount: 1200,
          category: 'Cement',
          payMode: 'UPI',
          status: 'approved',
          version: 1,
          created_by: 'emp-1',
        },
      ],
      selPartner: 'S',
      selPayMode: 'UPI',
      editingId: 'emp-approved-1',
      customCats: [],
      setSelPartner: jest.fn(),
      setSelPayMode: jest.fn(),
      setEditingId: jest.fn(),
      setPanel: jest.fn(),
      setCustomCats: jest.fn(),
    })

    render(<AddEntry />)
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'Labour & Wages' } })
    fireEvent.click(screen.getByRole('button', { name: '✓ Update Entry' }))

    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({
      editingId: 'emp-approved-1',
      category: 'Labour & Wages',
      amount: 1200,
    })))
  })
})
