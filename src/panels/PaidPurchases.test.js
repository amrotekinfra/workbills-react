import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import PaidPurchases from './PaidPurchases'
import { supabase } from '../lib/supabase'
import { useStore, usePersistedStore } from '../store'
import { useToast } from '../components/Toast'
import { loadInventoryData, saveInventoryData } from '../lib/inventoryStore'

jest.mock('../lib/supabase', () => ({
  supabase: {
    from: jest.fn(),
    rpc: jest.fn(),
    storage: { from: jest.fn() },
  },
  fmt: (amount, symbol) => `${symbol}${amount}`,
  fmtDate: value => value,
  SYS_CATS: [{ n: 'Construction Supplies', e: '🔧' }],
  pCode: index => ['S', 'R'][index] || `P${index + 1}`,
  pName: code => code,
}))

jest.mock('../store', () => ({
  useStore: jest.fn(),
  usePersistedStore: jest.fn(),
  partnerConfig: company => ({
    partners: company?.partners || [],
    count: company?.partners?.length || 0,
    isSolo: (company?.partners?.length || 0) <= 1,
    isMulti: (company?.partners?.length || 0) >= 2,
  }),
}))

jest.mock('../components/Toast', () => ({ useToast: jest.fn() }))
jest.mock('../hooks/useDialogAccessibility', () => ({ useDialogAccessibility: jest.fn() }))
jest.mock('../hooks/useProjectOptions', () => ({
  useProjectOptions: () => ({ projects: [{ id: 'project-1', name: 'North Site' }], error: null }),
}))
jest.mock('../hooks/useI18n', () => {
  const t = (source, values = {}) => String(source || '').replace(/\{(\w+)\}/g, (match, key) =>
    Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match
  )
  return { useI18n: () => ({ t }) }
})
jest.mock('../lib/imageCompression', () => ({
  compressImage: jest.fn(async file => ({
    blob: file,
    dataUrl: 'data:image/png;base64,cGljdHVyZQ==',
    name: file.name,
    type: file.type,
  })),
}))
jest.mock('../lib/compliance', () => ({
  getSafeComplianceFilename: filename => filename.replace(/\s+/g, '_'),
}))
jest.mock('../lib/inventoryStore', () => ({
  loadInventoryData: jest.fn(),
  saveInventoryData: jest.fn(),
}))

const makeQuery = response => {
  const query = {}
  for (const method of ['select', 'eq', 'order', 'limit']) {
    query[method] = jest.fn(() => query)
  }
  query.then = (resolve, reject) => Promise.resolve(response).then(resolve, reject)
  return query
}

const renderWithQueryClient = ui => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>)
}

describe('Paid purchase invoices', () => {
  let toast
  let invoiceQuery
  let upload

  beforeEach(() => {
    jest.clearAllMocks()
    toast = jest.fn()
    upload = jest.fn().mockResolvedValue({ error: null })
    useToast.mockReturnValue(toast)
    useStore.mockReturnValue({
      entries: [],
      user: { id: 'owner-1' },
      role: 'owner',
      isDemo: false,
      projectIds: [],
      customCats: [],
      selPartner: null,
    })
    usePersistedStore.mockReturnValue({
      activeCompany: { id: 'company-1', currency: 'INR', partners: [] },
      activeProjectId: null,
    })
    invoiceQuery = makeQuery({ data: [], error: null })
    supabase.from.mockReturnValue(invoiceQuery)
    supabase.rpc.mockResolvedValue({ data: 'invoice-1', error: null })
    supabase.storage.from.mockReturnValue({
      upload,
      remove: jest.fn().mockResolvedValue({ error: null }),
      createSignedUrl: jest.fn(),
    })
    loadInventoryData.mockReturnValue({
      materials: [{ id: 'cement', name: 'Cement', unit: 'Bags', emoji: '🧱' }],
      movements: [],
    })
    saveInventoryData.mockResolvedValue({ synced: true })
  })

  const fillInvoice = () => {
    fireEvent.change(screen.getByLabelText('Invoice number'), { target: { value: 'INV-204' } })
    fireEvent.change(screen.getByLabelText('Supplier / Vendor'), { target: { value: 'Sai Traders' } })
    fireEvent.change(screen.getByLabelText('Amount (₹)'), { target: { value: '12500' } })
    fireEvent.change(screen.getByLabelText('What was purchased?'), {
      target: { value: 'Cement delivered to North Site' },
    })
  }

  test('records an already-paid invoice with a linked expense and attached photo', async () => {
    renderWithQueryClient(<PaidPurchases />)
    await waitFor(() => expect(invoiceQuery.order).toHaveBeenCalled())

    fillInvoice()
    const file = new File(['invoice image'], 'supplier-invoice.png', { type: 'image/png' })
    fireEvent.change(screen.getByLabelText(/Choose photo/), { target: { files: [file] } })
    await waitFor(() => expect(screen.getByAltText('Invoice photo preview')).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Save paid invoice' }))

    await waitFor(() => expect(supabase.rpc).toHaveBeenCalledWith(
      'record_paid_purchase_invoice',
      expect.objectContaining({
        p_invoice_number: 'INV-204',
        p_vendor: 'Sai Traders',
        p_amount: 12500,
        p_payment_method: 'UPI',
        p_photo_path: expect.stringMatching(/^company-1\/owner-1\/.+-supplier-invoice.png$/),
        p_add_to_inventory: false,
        p_inventory_items: [],
      })
    ))
    expect(upload).toHaveBeenCalledWith(
      expect.stringMatching(/^company-1\/owner-1\/.+-supplier-invoice.png$/),
      file,
      { contentType: 'image/png', upsert: false }
    )
    expect(toast).toHaveBeenCalledWith('✓ Paid invoice recorded and linked to expenses.')
  })

  test('optionally adds received material quantities to Inventory', async () => {
    renderWithQueryClient(<PaidPurchases />)
    await waitFor(() => expect(invoiceQuery.order).toHaveBeenCalled())
    fillInvoice()
    fireEvent.click(screen.getByLabelText('Also add received quantities to Inventory'))
    fireEvent.change(screen.getByLabelText('Quantity (Bags)'), { target: { value: '25' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save paid invoice' }))

    await waitFor(() => expect(supabase.rpc).toHaveBeenCalledWith(
      'record_paid_purchase_invoice',
      expect.objectContaining({
        p_add_to_inventory: true,
        p_inventory_items: [{
          materialId: 'cement',
          materialName: 'Cement',
          unit: 'Bags',
          quantity: 25,
        }],
      })
    ))
    await waitFor(() => expect(saveInventoryData).toHaveBeenCalledWith(
      'company-1',
      expect.objectContaining({
        movements: [expect.objectContaining({
          materialId: 'cement',
          type: 'in',
          qty: 25,
          source: 'paid_purchase_invoice',
          sourceId: 'invoice-1',
        })],
      }),
      { userId: 'owner-1', isDemo: false }
    ))
  })

  test('shows an error instead of success when invoice registration fails', async () => {
    supabase.rpc.mockResolvedValue({
      data: null,
      error: { code: '23505', message: 'This supplier invoice is already recorded.' },
    })
    renderWithQueryClient(<PaidPurchases />)
    await waitFor(() => expect(invoiceQuery.order).toHaveBeenCalled())

    fillInvoice()
    fireEvent.click(screen.getByRole('button', { name: 'Save paid invoice' }))

    await waitFor(() => expect(toast).toHaveBeenCalledWith(
      'Could not save paid invoice: This supplier invoice is already recorded.'
    ))
    expect(toast).not.toHaveBeenCalledWith('✓ Paid invoice recorded and linked to expenses.')
  })
})
