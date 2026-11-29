import { FORMAT_LOCALES } from './locales'

export function formatLocalizedDate(locale, value, options, invalidDateLabel) {
  if (value == null || value === '') return invalidDateLabel

  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return invalidDateLabel

  return new Intl.DateTimeFormat(FORMAT_LOCALES[locale], options).format(date)
}
