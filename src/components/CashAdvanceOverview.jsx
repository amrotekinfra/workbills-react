import { useStore, usePersistedStore } from '../store'
import { useCashAdvances } from '../hooks/useCashAdvances'
import { fmt } from '../lib/supabase'
import { useI18n } from '../hooks/useI18n'
import s from './CashAdvanceOverview.module.css'

export default function CashAdvanceOverview() {
  const { t } = useI18n()
  const { role, user, setPanel } = useStore()
  const { activeCompany } = usePersistedStore()
  const { employeeSummaries, isLoading, error } = useCashAdvances()
  const isEmployee = role === 'employee'
  const isManager = role === 'owner' || role === 'partner'
  if ((!isEmployee && !isManager) || isLoading) return null

  const summaries = isEmployee
    ? employeeSummaries.filter(summary => summary.employee_id === user?.id)
    : employeeSummaries
  const currencySymbol = activeCompany?.currency === 'USD' ? '$' : activeCompany?.currency === 'EUR' ? '€' : '₹'
  const getInitials = (name, email) => {
    const source = name || email || ''
    const parts = source.trim().split(/\s+/).filter(Boolean)
    if (parts.length > 1) return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase()
    return source.slice(0, 2).toUpper() || '?'
  }

  if (error) {
    return (
      <section className={s.overview} role="alert">
        <p>{t('Could not load cash advances: {error}', { error: error.message || t('Unknown error') })}</p>
        <button type="button" onClick={() => setPanel('advances')}>{t('Open Cash Advances')}</button>
      </section>
    )
  }

  if (!summaries.length && isManager) return null

  return (
    <section className={s.overview} aria-label={t('Cash advance balance')}>
      <div className={s.header}>
        <div>
          <h2>{t('Cash advance balance')}</h2>
          <p>{t('All active employee expenses count automatically; rejected and voided entries are excluded.')}</p>
        </div>
        <button type="button" onClick={() => setPanel('advances')}>
          {t(isEmployee && !summaries.length ? 'Record cash advance' : 'View cash advances')}
        </button>
      </div>

      {summaries.length ? (
        <div className={s.summaryList}>
          {summaries.map(summary => {
            const received = Number(summary.received) || 0
            const spent = Number(summary.spent) || 0
            const balance = Number(summary.balance) || 0
            const spentPercent = received > 0 ? Math.min(100, Math.max(0, (spent / received) * 100)) : 0

            return (
              <div className={s.summary} key={summary.employee_id}>
                {isManager && (
                  <div className={s.employeeRow}>
                    <span className={s.avatar} aria-hidden="true">
                      {getInitials(summary.employee_name, summary.employee_email)}
                    </span>
                    <strong className={s.employee}>{summary.employee_name || summary.employee_email}</strong>
                  </div>
                )}
                <div className={s.metrics}>
                  <div><span>{t('Received')}</span><strong>{fmt(summary.received, currencySymbol)}</strong></div>
                  <div><span>{t('Spent')}</span><strong>{fmt(summary.spent, currencySymbol)}</strong></div>
                  <div className={balance < 0 ? s.overdrawn : s.remaining}>
                    <span>{t('Remaining')}</span><strong>{fmt(summary.balance, currencySymbol)}</strong>
                  </div>
                </div>
                <div className={s.progress} role="progressbar" aria-label={t('Spent')} aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(spentPercent)}>
                  <span
                    className={balance < 0 ? s.progressOverdrawn : s.progressSpent}
                    style={{ width: `${balance < 0 ? 100 : spentPercent}%` }}
                  />
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        <p className={s.empty}>{t('No cash advances recorded yet.')}</p>
      )}
    </section>
  )
}
