import { useMemo, useState } from 'react'
import { useStore, usePersistedStore } from '../store'
import { useCashAdvances } from '../hooks/useCashAdvances'
import { useProjectOptions } from '../hooks/useProjectOptions'
import { useToast } from '../components/Toast'
import { fmt, todayISO } from '../lib/supabase'
import { useI18n } from '../hooks/useI18n'
import s from './CashAdvances.module.css'

const PAYMENT_METHODS = ['UPI', 'Cash', 'Bank Transfer', 'Cheque']

const displayDate = value => {
  if (!value) return ''
  return new Date(`${value}T00:00:00`).toLocaleDateString()
}

const paymentIcon = method => ({
  UPI: 'UPI',
  Cash: '₹',
  'Bank Transfer': '↗',
  Cheque: 'C',
}[method] || '•')

export default function CashAdvances() {
  const { t } = useI18n()
  const toast = useToast()
  const { role, projectIds, isDemo } = useStore()
  const { activeCompany, activeProjectId } = usePersistedStore()
  const { advances, isLoading, error, recordAdvance, isRecording, acknowledgeAdvance, isAcknowledging } = useCashAdvances()
  const { projects, error: projectsError } = useProjectOptions()
  const isEmployee = role === 'employee'
  const isManager = role === 'owner' || role === 'partner'
  const currencySymbol = activeCompany?.currency === 'USD' ? '$' : activeCompany?.currency === 'EUR' ? '€' : '₹'
  const projectRequired = isEmployee && projectIds.length > 0
  const [receivedDate, setReceivedDate] = useState(todayISO())
  const [amount, setAmount] = useState('')
  const [paymentMethod, setPaymentMethod] = useState('Cash')
  const [projectId, setProjectId] = useState(activeProjectId || '')
  const [note, setNote] = useState('')

  const projectNames = useMemo(
    () => new Map(projects.map(project => [String(project.id), project.name])),
    [projects]
  )

  const submit = async event => {
    event.preventDefault()
    try {
      await recordAdvance({
        receivedDate,
        amount: Number(amount),
        paymentMethod,
        projectId: projectId || null,
        note: note.trim(),
      })
      setAmount('')
      setNote('')
      toast(t('Cash advance receipt recorded and sent to management.'))
    } catch (saveError) {
      toast(t('Could not record cash advance: {error}', { error: saveError.message || t('Save failed') }))
    }
  }

  const acknowledge = async id => {
    try {
      await acknowledgeAdvance(id)
      toast(t('Cash advance marked as reviewed.'))
    } catch (acknowledgeError) {
      toast(t('Could not review cash advance: {error}', {
        error: acknowledgeError.message || t('Save failed'),
      }))
    }
  }

  return (
    <main className={s.panel}>
      <header className={s.header}>
        <h1>{t('Cash Advances')}</h1>
        <p>{t('Track money received from an owner or project manager. Advances are separate from income and expenses.')}</p>
      </header>

      {isEmployee && (
        <form className={s.form} onSubmit={submit}>
          <h2>{t('Record money received')}</h2>
          <p className={s.hint}>{t('Management will be notified in the app. Link later expenses to this advance to track the remaining balance.')}</p>
          <div className={s.grid}>
            <label>
              <span>{t('Date received')}</span>
              <input className="inp" type="date" required value={receivedDate} onChange={event => setReceivedDate(event.target.value)} />
            </label>
            <label>
              <span>{t('Amount ({currency})', { currency: currencySymbol })}</span>
              <input className="inp" type="number" min="0.01" step="0.01" required value={amount} onChange={event => setAmount(event.target.value)} />
            </label>
            <label>
              <span>{t('Payment mode')}</span>
              <select className="inp" value={paymentMethod} onChange={event => setPaymentMethod(event.target.value)}>
                {PAYMENT_METHODS.map(method => <option key={method} value={method}>{t(method)}</option>)}
              </select>
            </label>
            <label>
              <span>{t('Project / Site')}{projectRequired ? ' *' : ` (${t('optional')})`}</span>
              <select className="inp" required={projectRequired} value={projectId} onChange={event => setProjectId(event.target.value)}>
                {!projectRequired && <option value="">{t('Company-wide / Unassigned')}</option>}
                {projects.map(project => (
                  <option key={project.id} value={project.id}>{project.emoji || '📁'} {project.name}</option>
                ))}
              </select>
            </label>
            <label className={s.fullWidth}>
              <span>{t('Notes')}</span>
              <textarea className="inp" rows="2" maxLength="300" value={note} onChange={event => setNote(event.target.value)} />
            </label>
          </div>
          <div className={s.quickAmounts} aria-label={t('Quick amounts')}>
            {[500, 1000, 5000].map(value => (
              <button type="button" key={value} onClick={() => setAmount(String(value))}>
                {currencySymbol}{value.toLocaleString()}
              </button>
            ))}
          </div>
          {projectsError && <p className={s.error} role="alert">{t('Could not load projects: {error}', { error: projectsError.message })}</p>}
          <button type="submit" className="btn-prim" disabled={isRecording || isDemo}>
            {isRecording ? t('Saving…') : t('Record cash advance')}
          </button>
        </form>
      )}

      {error && (
        <div className={s.error} role="alert">
          {t('Could not load cash advances: {error}', { error: error.message || t('Unknown error') })}
        </div>
      )}

      <section className={s.listSection} aria-labelledby="cash-advance-list-title">
        <div className={s.listHeader}>
          <h2 id="cash-advance-list-title">{t('Advance history')}</h2>
          <span>{t('{count} advances', { count: advances.length })}</span>
        </div>
        {isLoading ? (
          <div className={s.empty}>{t('Loading…')}</div>
        ) : advances.length === 0 ? (
          <div className={s.empty}>{t('No cash advances recorded yet.')}</div>
        ) : (
          <div className={s.advanceList}>
            {advances.map(advance => (
              <article className={s.advanceCard} key={advance.id}>
                <div className={s.cardHead}>
                  <div className={s.advanceIdentity}>
                    <span className={s.paymentIcon} aria-hidden="true">
                      {paymentIcon(advance.payment_method)}
                    </span>
                    <div>
                      <h3>{isManager ? advance.employee_name : t('Cash advance')}</h3>
                      <p>{displayDate(advance.received_date)} · {t(advance.payment_method)}</p>
                    </div>
                  </div>
                  <strong className={s.amount}>{fmt(Number(advance.amount), currencySymbol)}</strong>
                </div>
                <div className={s.balance}>
                  <span>{t('Spent')}: {fmt(Number(advance.spent), currencySymbol)}</span>
                  <strong>{t('Remaining')}: {fmt(Number(advance.balance), currencySymbol)}</strong>
                </div>
                <div
                  className={s.advanceProgress}
                  role="progressbar"
                  aria-label={t('Spent')}
                  aria-valuemin="0"
                  aria-valuemax="100"
                  aria-valuenow={Math.round(Math.min(100, Math.max(0, Number(advance.amount) > 0 ? (Number(advance.spent) / Number(advance.amount)) * 100 : 0)))}
                >
                  <span style={{ width: `${Math.min(100, Math.max(0, Number(advance.amount) > 0 ? (Number(advance.spent) / Number(advance.amount)) * 100 : 0))}%` }} />
                </div>
                <div className={s.meta}>
                  {advance.project_id && <span>{projectNames.get(String(advance.project_id)) || t('Project')}</span>}
                  {advance.note && <span>{advance.note}</span>}
                </div>
                <footer className={s.cardFoot}>
                  {advance.acknowledged_at ? (
                    <span className={s.reviewed}>{t('Reviewed by management')}</span>
                  ) : (
                    <span className={s.pending}>{t('Awaiting management review')}</span>
                  )}
                  {isManager && !advance.acknowledged_at && (
                    <button
                      type="button"
                      className="btn-prim"
                      disabled={isAcknowledging}
                      onClick={() => acknowledge(advance.id)}
                    >
                      {t('Mark reviewed')}
                    </button>
                  )}
                </footer>
              </article>
            ))}
          </div>
        )}
      </section>
    </main>
  )
}
