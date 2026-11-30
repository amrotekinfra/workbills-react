import { readLocalSlice, syncWorkspaceSlice } from './companySync'

export const csvDownload = (filename, columns, rows) => {
  const escape = value => `"${String(value ?? '').replace(/"/g, '""')}"`
  const csv = [
    columns.map(escape).join(','),
    ...rows.map(row => row.map(escape).join(',')),
  ].join('\n')
  const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

export const auditKey = companyId => `wb_audit_${companyId || 'demo'}`

export const addAuditEvent = (companyId, event, syncOpts) => {
  const cid = companyId || 'demo'
  const items = getAuditEvents(cid)
  items.unshift({
    id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
    at: new Date().toISOString(),
    ...event,
  })
  const trimmed = items.slice(0, 500)
  syncWorkspaceSlice(cid, 'audit', trimmed, syncOpts)
  return trimmed[0]
}

export const getAuditEvents = companyId => {
  const rows = readLocalSlice(companyId || 'demo', 'audit', [])
  return Array.isArray(rows) ? rows : []
}

export const recurrenceKey = companyId => `wb_recurrences_${companyId || 'demo'}`

export const getRecurrences = companyId => {
  const rows = readLocalSlice(companyId || 'demo', 'recurrences', [])
  return Array.isArray(rows) ? rows : []
}

export const saveRecurrences = (companyId, items, syncOpts) =>
  syncWorkspaceSlice(companyId || 'demo', 'recurrences', items, syncOpts)

export const isRecurrenceDue = item => {
  if (!item?.nextDate) return false
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const due = new Date(item.nextDate + 'T00:00:00')
  return due <= today
}

export const advanceRecurrenceDate = (nextDate, frequency) => {
  const d = new Date(nextDate + 'T00:00:00')
  if (frequency === 'weekly') d.setDate(d.getDate() + 7)
  else if (frequency === 'quarterly') d.setMonth(d.getMonth() + 3)
  else d.setMonth(d.getMonth() + 1)
  return d.toISOString().slice(0, 10)
}
