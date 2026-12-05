import { buildAlerts } from './alerts'

jest.mock('./supabase', () => ({
  supabase: null,
}))

describe('buildAlerts', () => {
  const sampleInput = {
    entries: [{ id: 'e1', status: 'pending' }],
    vendorLedger: [
      { vendor_name: 'Cement Hub', type: 'credit', amount: 12000 },
      { vendor_name: 'Cement Hub', type: 'payment', amount: 2000 },
    ],
    hires: [
      { id: 'h1', payment_status: 'unpaid', is_ongoing: false, total_cost: 5000, paid_amount: 0 },
    ],
    complianceDocs: [
      { id: 'c1', title: 'GST Return', due_date: '2000-01-01' },
    ],
    inventoryData: {
      materials: [{ id: 'm1', name: 'Cement', threshold: 10 }],
      movements: [{ materialId: 'm1', type: 'in', qty: 5 }],
    },
  }

  test('includes compliance expiry alerts for owner/partner in live mode', () => {
    const alerts = buildAlerts({ ...sampleInput, role: 'owner', isDemo: false })
    expect(alerts.map(a => a.id)).toEqual([
      'pending-approvals',
      'low-inventory',
      'vendor-dues',
      'equipment-hires',
      'compliance-expiry',
    ])
  })

  test('hides compliance expiry alerts for employees or demo mode', () => {
    const empAlerts = buildAlerts({ ...sampleInput, role: 'employee', isDemo: false })
    expect(empAlerts.map(a => a.id)).not.toContain('compliance-expiry')

    const demoAlerts = buildAlerts({ ...sampleInput, role: 'owner', isDemo: true })
    expect(demoAlerts.map(a => a.id)).not.toContain('compliance-expiry')
  })

  test('notifies management about unreviewed employee cash advances only', () => {
    const cashAdvances = [{ id: 'a1', acknowledged_at: null }]
    const managerAlerts = buildAlerts({ ...sampleInput, cashAdvances, role: 'owner', isDemo: false })
    expect(managerAlerts.find(alert => alert.id === 'cash-advances')).toMatchObject({
      panel: 'advances',
      title: '1 cash advance to review',
    })

    const employeeAlerts = buildAlerts({ ...sampleInput, cashAdvances, role: 'employee', isDemo: false })
    expect(employeeAlerts.map(alert => alert.id)).not.toContain('cash-advances')
  })

  test('surfaces a cash advance query error to management', () => {
    const alerts = buildAlerts({
      ...sampleInput,
      role: 'owner',
      isDemo: false,
      cashAdvancesError: new Error('schema missing'),
    })
    expect(alerts.find(alert => alert.id === 'cash-advances-unavailable')).toMatchObject({
      panel: 'advances',
      severity: 'danger',
    })
  })
})
