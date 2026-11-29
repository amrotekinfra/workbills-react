import { formatLocalizedDate } from './formatDate'

describe('formatLocalizedDate', () => {
  const options = { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }

  test('formats ISO date strings and Date values', () => {
    expect(formatLocalizedDate('en', '2026-11-29T00:00:00.000Z', options, 'Invalid date'))
      .toContain('2026')
    expect(formatLocalizedDate('en', new Date('2026-11-29T00:00:00.000Z'), options, 'Invalid date'))
      .toContain('2026')
  })

  test.each([null, '', 'not-a-date', new Date(Number.NaN)])(
    'returns the fallback for invalid date values: %s',
    value => {
      expect(formatLocalizedDate('en', value, options, 'Invalid date')).toBe('Invalid date')
    }
  )
})
