import { translate } from './index'
import { isSupportedLocale } from './locales'

describe('localization', () => {
  test('uses English source text for English and missing translations', () => {
    expect(translate('en', 'Language')).toBe('Language')
    expect(translate('hi', 'Unknown message')).toBe('Unknown message')
    expect(translate('invalid', 'Language')).toBe('Language')
  })

  test('translates shared labels and interpolates values', () => {
    expect(translate('hi', 'Language')).toBe('भाषा')
    expect(translate('te', 'Offline — {count} queued entries will sync when connected', { count: 3 }))
      .toBe('ఆఫ్‌లైన్ — కనెక్షన్ వచ్చినప్పుడు క్యూలోని 3 ఎంట్రీలు సమకాలీకరించబడతాయి')
    expect(translate('te', 'New expense awaiting approval: {person}', { person: 'Ravi' }))
      .toBe('Ravi యొక్క కొత్త ఖర్చు ఆమోదం కోసం వేచి ఉంది')
  })

  test.each([
    'More insights',
    'Filter entries',
    'Reset filters',
    'Filter by month',
    'Filter by partner',
    'Search entries',
    'Clear search',
    'Refresh entries',
    'Dismiss demo banner',
  ])(
    'translates mobile summary and filter labels: %s',
    label => {
      expect(translate('hi', label)).not.toBe(label)
      expect(translate('te', label)).not.toBe(label)
    }
  )

  test.each([
    'Advance / Hand Loan',
    'Aggregates & Materials',
    'Cement',
    'Steel & Iron',
    'Labour & Wages',
    'Equipment / Machinery',
    'Food & Meals',
    'Water Supply',
    'Fuel',
    'Electrical & Plumbing',
    'Construction Supplies',
    'Civil / Admin',
    'Civil',
    'Cement & Sand',
    'Fuel & Transport',
    'Labour',
    'Electrical',
    'Equipment Hire',
    'Plumbing',
    'Tiles & Flooring',
    'Hardware & Tools',
    'Painting',
    'Other',
  ])('translates built-in category label: %s', category => {
    expect(translate('hi', category)).not.toBe(category)
    expect(translate('te', category)).not.toBe(category)
  })

  test('translates PWA install and offline queue messages', () => {
    expect(translate('hi', 'Install WorkBills for quick access')).not.toBe('Install WorkBills for quick access')
    expect(translate('hi', 'Updating WorkBills…')).not.toBe('Updating WorkBills…')
    expect(translate('te', '{count} offline entries', { count: 2 })).toContain('2')
    expect(translate('te', 'Retry {count} · {error}', { count: 3, error: 'Sync failed' })).toContain('3')
  })

  test.each(['Sand', 'Aggregate', 'Steel', 'Bricks', 'Bags', 'Loads', 'MT', 'Nos', 'Sqm', 'Cum', 'Rmt', 'Ltr', 'Kg', 'Sets'])(
    'translates inventory label: %s',
    label => {
      expect(translate('hi', label)).not.toBe(label)
      expect(translate('te', label)).not.toBe(label)
    }
  )

  test('preserves symbolic inventory units', () => {
    expect(translate('hi', '×1000')).toBe('×1000')
    expect(translate('te', '×1000')).toBe('×1000')
  })

  test.each(['Cash', 'Bank Transfer', 'Cheque', 'Stock In', 'Stock Out', 'Out of stock'])(
    'translates payment or stock status: %s',
    label => {
      expect(translate('hi', label)).not.toBe(label)
      expect(translate('te', label)).not.toBe(label)
    }
  )

  test('recognizes only supported locales', () => {
    expect(isSupportedLocale('en')).toBe(true)
    expect(isSupportedLocale('hi')).toBe(true)
    expect(isSupportedLocale('te')).toBe(true)
    expect(isSupportedLocale('fr')).toBe(false)
  })
})
