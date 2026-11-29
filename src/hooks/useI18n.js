import { useCallback, useMemo } from 'react'
import { usePersistedStore } from '../store'
import { FORMAT_LOCALES, LOCALE_NAMES, isSupportedLocale, translate } from '../i18n'
import { formatLocalizedDate } from '../i18n/formatDate'

export function useI18n() {
  const storedLocale = usePersistedStore(state => state.locale)
  const setLocale = usePersistedStore(state => state.setLocale)
  const locale = isSupportedLocale(storedLocale) ? storedLocale : 'en'
  const t = useCallback(
    (source, values) => translate(locale, source, values),
    [locale]
  )
  const formatNumber = useCallback(
    (value, options) => new Intl.NumberFormat(FORMAT_LOCALES[locale], options).format(value),
    [locale]
  )
  const formatDate = useCallback(
    (value, options = { dateStyle: 'medium' }) =>
      formatLocalizedDate(locale, value, options, t('Invalid date')),
    [locale, t]
  )

  return useMemo(() => ({
    locale,
    setLocale,
    languageName: LOCALE_NAMES[locale],
    t,
    formatNumber,
    formatDate,
  }), [locale, setLocale, t, formatNumber, formatDate])
}
