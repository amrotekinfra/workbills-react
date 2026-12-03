import { useI18n } from '../hooks/useI18n'
import { useEffect, useMemo, useState } from 'react'
import { usePersistedStore } from '../store'
import { getAuditEvents } from '../lib/businessTools'
import { supabase } from '../lib/supabase'
import s from './Entries.module.css'

export default function AuditLog() {
  const { t } = useI18n()
  const { activeCompany } = usePersistedStore()
  const [search, setSearch] = useState('')
  const [serverEvents, setServerEvents] = useState([])
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState(null)

  useEffect(() => {
    let active = true
    const loadHistory = async () => {
      setServerEvents([])
      setLoading(false)
      setLoadError(null)
      if (!activeCompany?.id || activeCompany.id === 'demo') {
        return
      }

      setLoading(true)
      setLoadError(null)
      const { data, error } = await supabase.from('expense_audit_log')
        .select('id, expense_id, actor_email, action, reason, before_data, after_data, created_at')
        .eq('company_id', activeCompany.id)
        .order('created_at', { ascending: false })
        .limit(500)
      if (!active) return
      if (error) {
        setLoadError(error.message)
      } else {
        setServerEvents((data || []).map(event => ({
          ...event,
          at: event.created_at,
          actor: event.actor_email,
          details: event.reason || event.expense_id || '',
          icon: event.action.includes('void') ? '🧾'
            : event.action.includes('correction') ? '✏️'
              : event.action.includes('period') ? '📅' : '🧾',
        })))
      }
      setLoading(false)
    }

    loadHistory()
    return () => { active = false }
  }, [activeCompany?.id])

  const events = useMemo(() => {
    const localEvents = getAuditEvents(activeCompany?.id).filter(event =>
      !/^(Entry |Expense |Expenses voided|Bulk entries deleted)/.test(event.action || '')
    )
    return [...serverEvents, ...localEvents]
      .sort((a, b) => new Date(b.at) - new Date(a.at))
  }, [activeCompany?.id, serverEvents])
  const filtered = events.filter(e =>
    !search || `${e.action} ${e.details || ''} ${e.actor || ''}`.toLowerCase().includes(search.toLowerCase()))

  return (
    <div className={s.panel}>
      {loadError && (
        <div role="alert" style={{ margin: 14, color: 'var(--red)' }}>
          {t('Could not load server audit history: {error}', { error: loadError })}
        </div>
      )}
      <div className={s.search}>
        <span>🔍</span>
        <input className={s.searchIn} type="search" placeholder={t("Search audit log…")} value={search} onChange={e => setSearch(e.target.value)} />
      </div>
      {loading ? (
        <div className="empty"><p>{t('Loading audit history…')}</p></div>
      ) : filtered.length === 0 ? (
        <div className="empty"><div className="icon">🛡️</div><p>{t("No audit activity found")}</p></div>
      ) : (
        <div className="card" style={{ margin: '12px 14px' }}>
          {filtered.map(event => (
            <div key={event.id} style={{ display: 'grid', gridTemplateColumns: '44px 1fr', gap: 10, padding: '12px 0', borderBottom: '1px solid var(--line)' }}>
              <span style={{ fontSize: 22 }}>{event.icon || '•'}</span>
              <div>
                <div style={{ fontWeight: 800 }}>{t(event.action)}</div>
                {event.details && <div style={{ color: 'var(--txt3)', fontSize: 12, marginTop: 2 }}>{event.details}</div>}
                <div style={{ color: 'var(--txt4)', fontSize: 11, marginTop: 4 }}>
                  {event.actor || t('System')} · {new Date(event.at).toLocaleString('en-IN')}
                </div>
                {(event.before_data || event.after_data) && (
                  <details style={{ marginTop: 8 }}>
                    <summary style={{ cursor: 'pointer', color: 'var(--brand)', fontSize: 12, fontWeight: 700 }}>
                      {t('View recorded changes')}
                    </summary>
                    <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 11 }}>
                      {JSON.stringify({ before: event.before_data, after: event.after_data }, null, 2)}
                    </pre>
                  </details>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
