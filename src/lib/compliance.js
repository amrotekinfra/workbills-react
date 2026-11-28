export const COMPLIANCE_FILE_LIMIT = 15 * 1024 * 1024

export const COMPLIANCE_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
]

export const getComplianceExpiry = (dueDate, now = new Date()) => {
  if (!dueDate) return 'no-expiry'
  const due = new Date(`${dueDate}T00:00:00`)
  if (Number.isNaN(due.getTime())) return 'invalid'
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const daysLeft = Math.ceil((due - today) / 86400000)
  if (daysLeft < 0) return 'expired'
  if (daysLeft <= 30) return 'expiring'
  return 'valid'
}

export const validateComplianceFile = file => {
  if (!file) return 'Choose a document file'
  if (!COMPLIANCE_MIME_TYPES.includes(file.type)) return 'Upload a PDF, JPG, PNG, or WebP file'
  if (file.size <= 0 || file.size > COMPLIANCE_FILE_LIMIT) return 'File must be smaller than 15 MB'
  return ''
}

export const getSafeComplianceFilename = filename =>
  filename.normalize('NFKD').replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(-120) || 'document'
