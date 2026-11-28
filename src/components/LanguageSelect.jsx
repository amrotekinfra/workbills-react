import { useI18n } from '../hooks/useI18n'
import { LOCALES, LOCALE_NAMES } from '../i18n/locales'
import s from './LanguageSelect.module.css'

export default function LanguageSelect() {
  const { locale, setLocale, t } = useI18n()

  return (
    <select
      className={s.select}
      aria-label={t('Language')}
      value={locale}
      onChange={event => setLocale(event.target.value)}
    >
      {LOCALES.map(language => (
        <option key={language} value={language}>{LOCALE_NAMES[language]}</option>
      ))}
    </select>
  )
}
