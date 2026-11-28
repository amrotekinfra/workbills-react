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
  })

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
    'Other',
  ])('translates built-in category label: %s', category => {
    expect(translate('hi', category)).not.toBe(category)
    expect(translate('te', category)).not.toBe(category)
  })

  test('translates PWA install and offline queue messages', () => {
    expect(translate('hi', 'Install WorkBills for quick access')).not.toBe('Install WorkBills for quick access')
    expect(translate('te', '{count} offline entries', { count: 2 })).toContain('2')
    expect(translate('te', 'Retry {count} · {error}', { count: 3, error: 'Sync failed' })).toContain('3')
  })

  test('recognizes only supported locales', () => {
    expect(isSupportedLocale('en')).toBe(true)
    expect(isSupportedLocale('hi')).toBe(true)
    expect(isSupportedLocale('te')).toBe(true)
    expect(isSupportedLocale('fr')).toBe(false)
  })
})
