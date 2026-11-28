import publicCatalog from './catalogs/public'
import operationsCatalog from './catalogs/operations'
import reportsCatalog from './catalogs/reports'
import shellCatalog from './catalogs/shell'
import { FORMAT_LOCALES, LOCALE_NAMES, isSupportedLocale } from './locales'

const mergeCatalogs = locale => Object.assign(
  {},
  publicCatalog[locale],
  operationsCatalog[locale],
  reportsCatalog[locale],
  shellCatalog[locale]
)

const catalogs = {
  hi: mergeCatalogs('hi'),
  te: mergeCatalogs('te'),
}

export { FORMAT_LOCALES, LOCALE_NAMES, isSupportedLocale }

export function translate(locale, source, values = {}) {
  const translated = isSupportedLocale(locale) && locale !== 'en'
    ? catalogs[locale][source] || source
    : source

  return translated.replace(/\{(\w+)\}/g, (match, key) =>
    Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match
  )
}
