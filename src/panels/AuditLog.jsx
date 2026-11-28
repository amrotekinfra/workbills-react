import { useI18n } from '../hooks/useI18n'
import { useMemo, useState } from 'react'
import { usePersistedStore } from '../store'
import { getAuditEvents } from '../lib/businessTools'
import s from './Entries.module.css'

export default function AuditLog() {
  const { t } = useI18n()
  const { activeCompany } = usePersistedStore()
  const [search, setSearch] = useState('')
  const events = useMemo(() => getAuditEvents(activeCompany?.id), [activeCompany?.id])
  const filtered = events.filter(e =>
    !search || `${e.action} ${e.details || ''} ${e.actor || ''}`.toLowerCase().includes(search.toLowerCase()))

  return (
    <div className={s.panel}>
      <div className={s.search}>
        <span>🔍</span>
        <input className={s.searchIn} type="search" placeholder={t("Search audit log…")} value={search} onChange={e => setSearch(e.target.value)} />
      </div>
      {filtered.length === 0 ? (
        <div className="empty"><div className="icon">🛡️</div><p>{t("No audit activity found")}</p></div>
      ) : (
        <div className="card" style={{ margin: '12px 14px' }}>
          {filtered.map(event => (
            <div key={event.id} style={{ display: 'grid', gridTemplateColumns: '44px 1fr', gap: 10, padding: '12px 0', borderBottom: '1px solid var(--line)' }}>
              <span style={{ fontSize: 22 }}>{event.icon || '•'}</span>
              <div>
                <div style={{ fontWeight: 800 }}>{event.action}</div>
                {event.details && <div style={{ color: 'var(--txt3)', fontSize: 12, marginTop: 2 }}>{event.details}</div>}
                <div style={{ color: 'var(--txt4)', fontSize: 11, marginTop: 4 }}>
                  {event.actor || t('System')} · {new Date(event.at).toLocaleString('en-IN')}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
