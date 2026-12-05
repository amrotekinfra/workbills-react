import { getComplianceExpiry } from './compliance'
import { getMaterialStockMap } from './inventoryStore'

export const buildAlerts = ({
  role = 'owner',
  isDemo = false,
  entries = [],
  vendorLedger = [],
  hires = [],
  complianceDocs = [],
  cashAdvances = [],
  cashAdvancesError = null,
  inventoryData = { materials: [], movements: [] },
}) => {
  const alerts = []
  const isOwnerOrPartner = ['owner', 'partner'].includes(role)

  // 1. Pending approvals
  const pendingCount = entries.filter(e => e.status === 'pending').length
  if (pendingCount > 0) {
    alerts.push({
      id: 'pending-approvals',
      panel: 'approvals',
      severity: isOwnerOrPartner ? 'warn' : 'info',
      icon: '✅',
      title: `${pendingCount} pending approval${pendingCount === 1 ? '' : 's'}`,
      subtitle: isOwnerOrPartner ? 'Review and approve team expenses' : 'Awaiting owner/partner review',
    })
  }

  if (isOwnerOrPartner && !isDemo && cashAdvancesError) {
    alerts.push({
      id: 'cash-advances-unavailable',
      panel: 'advances',
      severity: 'danger',
      icon: '💵',
      title: 'Cash advance notifications unavailable',
      subtitle: 'Open Cash Advances to check the connection',
    })
  } else {
    const pendingAdvanceCount = isOwnerOrPartner && !isDemo
      ? cashAdvances.filter(advance => !advance.acknowledged_at).length
      : 0
    if (pendingAdvanceCount > 0) {
      alerts.push({
        id: 'cash-advances',
        panel: 'advances',
        severity: 'warn',
        icon: '💵',
        title: `${pendingAdvanceCount} cash advance${pendingAdvanceCount === 1 ? '' : 's'} to review`,
        subtitle: 'Review employee-reported cash advances',
      })
    }
  }

  // 2. Low or out-of-stock materials
  const stockMap = getMaterialStockMap(inventoryData, 'all')
  const lowMaterials = (inventoryData?.materials || []).filter(mat => {
    const qty = (stockMap[mat.id]?.in || 0) - (stockMap[mat.id]?.out || 0)
    return qty <= (Number(mat.threshold) || 0)
  })
  if (lowMaterials.length > 0) {
    alerts.push({
      id: 'low-inventory',
      panel: 'inventory',
      severity: 'warn',
      icon: '📦',
      title: `${lowMaterials.length} low-stock material${lowMaterials.length === 1 ? '' : 's'}`,
      subtitle: lowMaterials.slice(0, 3).map(m => m.name).join(', '),
    })
  }

  // 3. Outstanding vendor dues
  const vendorTotals = {}
  vendorLedger.forEach(row => {
    const name = row.vendor_name?.trim()
    if (!name) return
    vendorTotals[name] ||= { credit: 0, payment: 0 }
    if (row.type === 'credit') vendorTotals[name].credit += Number(row.amount) || 0
    if (row.type === 'payment') vendorTotals[name].payment += Number(row.amount) || 0
  })
  const overdueVendors = Object.entries(vendorTotals)
    .map(([name, t]) => ({ name, due: Math.max(0, t.credit - t.payment) }))
    .filter(v => v.due > 0)
  if (overdueVendors.length > 0) {
    const totalDue = overdueVendors.reduce((sum, v) => sum + v.due, 0)
    alerts.push({
      id: 'vendor-dues',
      panel: 'vendors',
      severity: 'warn',
      icon: '🏪',
      title: `${overdueVendors.length} vendor${overdueVendors.length === 1 ? '' : 's'} with dues`,
      subtitle: `Total outstanding: ${Math.round(totalDue).toLocaleString('en-IN')}`,
    })
  }

  // 4. Equipment unpaid / ongoing hires
  const unpaidHires = hires.filter(h => h.payment_status !== 'paid' && !h.is_ongoing && (h.total_cost || 0) > (h.paid_amount || 0))
  const ongoingHires = hires.filter(h => h.is_ongoing)
  if (unpaidHires.length > 0 || ongoingHires.length > 0) {
    alerts.push({
      id: 'equipment-hires',
      panel: 'equipment',
      severity: unpaidHires.length > 0 ? 'warn' : 'info',
      icon: '🚜',
      title: unpaidHires.length > 0
        ? `${unpaidHires.length} unpaid equipment hire${unpaidHires.length === 1 ? '' : 's'}`
        : `${ongoingHires.length} active equipment hire${ongoingHires.length === 1 ? '' : 's'} on site`,
      subtitle: 'Tap to review hire status and payments',
    })
  }

  // 5. Compliance document expiry (owner/partner, non-demo)
  if (isOwnerOrPartner && !isDemo) {
    const expiringDocs = complianceDocs.filter(doc => {
      const status = getComplianceExpiry(doc.due_date)
      return status === 'expired' || status === 'expiring'
    })
    if (expiringDocs.length > 0) {
      alerts.push({
        id: 'compliance-expiry',
        panel: 'compliance',
        severity: 'danger',
        icon: '📑',
        title: `${expiringDocs.length} compliance doc${expiringDocs.length === 1 ? '' : 's'} expiring/expired`,
        subtitle: expiringDocs.slice(0, 2).map(d => d.title).join(', '),
      })
    }
  }

  return alerts
}
