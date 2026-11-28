export const LOCALES = ['en', 'hi', 'te']

export const LOCALE_NAMES = {
  en: 'English',
  hi: 'हिन्दी',
  te: 'తెలుగు',
}

export const FORMAT_LOCALES = {
  en: 'en-IN',
  hi: 'hi-IN',
  te: 'te-IN',
}

export const isSupportedLocale = locale => LOCALES.includes(locale)
