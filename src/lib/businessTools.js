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

export const addAuditEvent = (companyId, event) => {
  const key = auditKey(companyId)
  let items = []
  try { items = JSON.parse(localStorage.getItem(key) || '[]') } catch { items = [] }
  items.unshift({
    id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
    at: new Date().toISOString(),
    ...event,
  })
  localStorage.setItem(key, JSON.stringify(items.slice(0, 500)))
  return items[0]
}

export const getAuditEvents = companyId => {
  try { return JSON.parse(localStorage.getItem(auditKey(companyId)) || '[]') } catch { return [] }
}

export const recurrenceKey = companyId => `wb_recurrences_${companyId || 'demo'}`

export const getRecurrences = companyId => {
  try { return JSON.parse(localStorage.getItem(recurrenceKey(companyId)) || '[]') } catch { return [] }
}

export const saveRecurrences = (companyId, items) =>
  localStorage.setItem(recurrenceKey(companyId), JSON.stringify(items))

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
