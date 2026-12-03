import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useStore, usePersistedStore } from '../store'
import { useToast } from './Toast'
import { useI18n } from '../hooks/useI18n'

const currentMonth = () => {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

export default function ExpensePeriodClose() {
  const { t } = useI18n()
  const toast = useToast()
  const role = useStore(state => state.role)
  const activeCompany = usePersistedStore(state => state.activeCompany)
  const [month, setMonth] = useState(currentMonth)
  const [period, setPeriod] = useState(null)
  const [reason, setReason] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    let active = true
    const loadPeriod = async () => {
      if (role !== 'owner' || !activeCompany?.id || activeCompany.id === 'demo') return
      if (!/^\d{4}-\d{2}$/.test(month)) {
        setPeriod(null)
        return
      }
      setPeriod(null)
      const { data, error } = await supabase.from('expense_periods')
        .select('period_start, closed_at, reopened_at, reopen_reason')
        .eq('company_id', activeCompany.id)
        .eq('period_start', `${month}-01`)
        .maybeSingle()
      if (!active) return
      if (error) {
        toast(t('Could not load period status: {error}', { error: error.message }))
      } else {
        setPeriod(data)
      }
    }

    loadPeriod()
    return () => { active = false }
  }, [activeCompany?.id, month, role, t, toast])

  if (role !== 'owner' || !activeCompany?.id || activeCompany.id === 'demo') return null

  const runPeriodAction = async action => {
    if (!/^\d{4}-\d{2}$/.test(month)) {
      toast(t('Choose a valid month.'))
      return
    }
    setLoading(true)
    try {
      const { error } = action === 'close'
        ? await supabase.rpc('close_expense_period', {
          p_company_id: activeCompany.id,
          p_period_start: `${month}-01`,
        })
        : await supabase.rpc('reopen_expense_period', {
          p_company_id: activeCompany.id,
          p_period_start: `${month}-01`,
          p_reason: reason.trim(),
        })
      if (error) throw error
      setPeriod(action === 'close'
        ? { period_start: `${month}-01`, closed_at: new Date().toISOString() }
        : { period_start: `${month}-01`, closed_at: null, reopen_reason: reason.trim() })
      setReason('')
      toast(action === 'close' ? t('Expense period closed') : t('Expense period reopened'))
    } catch (error) {
      toast(t('Could not update period: {error}', { error: error.message || String(error) }))
    } finally {
      setLoading(false)
    }
  }

  const isClosed = Boolean(period?.closed_at)

  return (
    <section className="card" aria-labelledby="expense-period-close-title" style={{ margin: '12px 14px', padding: 16 }}>
      <h3 id="expense-period-close-title" style={{ margin: '0 0 6px' }}>{t('Close expense period')}</h3>
      <p style={{ margin: '0 0 12px', color: 'var(--txt3)', fontSize: 13 }}>
        {t('Closing prevents expense additions, edits, and voids for that month until it is reopened.')}
      </p>
      <label className="lbl" htmlFor="expense-period-month">{t('Month')}</label>
      <input
        id="expense-period-month"
        className="inp"
        type="month"
        max={currentMonth()}
        value={month}
        onChange={event => setMonth(event.target.value)}
        disabled={loading}
      />
      <div role="status" style={{ margin: '10px 0', fontSize: 13, fontWeight: 700 }}>
        {isClosed ? t('Period closed') : t('Period open')}
      </div>
      {isClosed ? (
        <div style={{ display: 'grid', gap: 8 }}>
          <label className="lbl" htmlFor="expense-period-reopen-reason">{t('Reason for reopening')}</label>
          <textarea
            id="expense-period-reopen-reason"
            className="inp"
            rows={2}
            value={reason}
            onChange={event => setReason(event.target.value)}
            placeholder={t('Explain why the period must be reopened')}
            disabled={loading}
          />
          <button
            type="button"
            className="btn-prim"
            disabled={loading || reason.trim().length < 4}
            onClick={() => runPeriodAction('reopen')}
          >{loading ? t('Saving…') : t('Reopen period')}</button>
        </div>
      ) : (
        <button
          type="button"
          className="btn-prim"
          disabled={loading}
          onClick={() => runPeriodAction('close')}
        >{loading ? t('Saving…') : t('Close period')}</button>
      )}
    </section>
  )
}
