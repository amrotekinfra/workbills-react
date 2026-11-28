import { getComplianceExpiry, validateComplianceFile, getSafeComplianceFilename } from './compliance'

describe('compliance document helpers', () => {
  test('classifies expiry dates with a 30-day warning window', () => {
    const now = new Date(2026, 0, 1, 12)
    expect(getComplianceExpiry('2025-12-31', now)).toBe('expired')
    expect(getComplianceExpiry('2026-01-31', now)).toBe('expiring')
    expect(getComplianceExpiry('2026-02-01', now)).toBe('valid')
    expect(getComplianceExpiry(null, now)).toBe('no-expiry')
  })

  test('accepts supported document formats within the size limit', () => {
    expect(validateComplianceFile({ type:'application/pdf', size:1024 })).toBe('')
    expect(validateComplianceFile({ type:'application/x-msdownload', size:1024 })).toContain('PDF')
    expect(validateComplianceFile({ type:'image/png', size:16 * 1024 * 1024 })).toContain('15 MB')
  })

  test('normalizes uploaded filenames for storage paths', () => {
    expect(getSafeComplianceFilename('GST Return #1.pdf')).toBe('GST_Return_1.pdf')
  })
})
