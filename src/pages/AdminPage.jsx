import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useStore } from '../store'
import { useAuth } from '../hooks/useAuth'
import { useI18n } from '../hooks/useI18n'
import s from './AdminPage.module.css'

export default function AdminPage() {
  const { user } = useStore()
  const { logout } = useAuth()
  const { t, formatDate } = useI18n()
  const navigate = useNavigate()

  const [companies, setCompanies] = useState([])
  const [loading,   setLoading]   = useState(true)
  const [loadError, setLoadError] = useState('')

  useEffect(() => {
    if (!user) { navigate('/', { replace: true }); return }
    const superAdminEmail = import.meta.env.VITE_SUPER_ADMIN || ''
    if (!superAdminEmail || user.email.trim().toLowerCase() !== superAdminEmail.toLowerCase()) {
      navigate('/', { replace: true }); return
    }
    load()
  }, [user])

  const load = async () => {
    setLoading(true)
    setLoadError('')
    try {
      const { data, error } = await supabase.from('companies').select('*').order('created_at', { ascending: false })
      if (error) throw error
      if (!data) throw new Error(t('No company data returned'))

      const list = data.map(c => {
        let partners = []
        try { partners = typeof c.partners === 'string' ? JSON.parse(c.partners || '[]') : (c.partners || []) } catch {}
        return {
          ...c, partners,
          date: c.created_at
            ? formatDate(c.created_at, { day: '2-digit', month: 'short', year: 'numeric' })
            : '—'
        }
      })
      setCompanies(list)
    } catch (error) {
      console.error('[AdminPage] Failed to load companies', error)
      setCompanies([])
      setLoadError(error?.message || String(error))
    } finally {
      setLoading(false)
    }
  }

  const del = async (id) => {
    if (!confirm(t('Delete this company permanently?'))) return
    await supabase.from('companies').delete().eq('id', id)
    setCompanies(prev => prev.filter(c => c.id !== id))
  }

  return (
    <div className={s.page}>
      <header className={s.hdr}>
        <div className={s.logo}><span className={s.badge}>💼</span> WorkBills {t('Admin')}</div>
        <div className={s.right}>
          <span className={s.email}>{user?.email}</span>
          <button className={s.logout} onClick={logout}>{t('Sign out')}</button>
        </div>
      </header>

      <div className={s.body}>
        <h1>{t('Company Registry')}</h1>

        <div className={s.kpis}>
          {[
            { icon: '🏢', label: 'Companies',  val: companies.length },
            { icon: '✅', label: 'Active',      val: companies.filter(c => c.status !== 'inactive').length },
          ].map(k => (
            <div key={k.label} className={s.kpi}>
              <div className={s.kpiIcon}>{k.icon}</div>
              <div className={s.kpiVal}>{loading ? '…' : k.val}</div>
              <div className={s.kpiLbl}>{t(k.label)}</div>
            </div>
          ))}
        </div>

        <div className={s.wrap}>
          {loading
            ? <div className={s.loading}>{t('Loading…')}</div>
            : loadError
            ? <div className={s.loading} role="alert">
                <p>{t('Unable to load companies: {error}', { error: loadError })}</p>
                <button className={s.del} onClick={load}>{t('Retry')}</button>
              </div>
            : (
              <table className={s.tbl}>
                <thead>
                  <tr><th>{t('Company')}</th><th>{t('URL')}</th><th>{t('Partners')}</th><th>{t('Currency')}</th><th>{t('Created')}</th><th></th></tr>
                </thead>
                <tbody>
                  {companies.map(c => (
                    <tr key={c.id}>
                      <td>
                        <div className={s.co}>
                          <span>{c.emoji || '🏢'}</span>
                          <div>
                            <div style={{ fontWeight: 700 }}>{c.name}</div>
                            <div style={{ fontSize: 11, color: 'var(--txt3)' }}>{c.owner_email || '—'}</div>
                          </div>
                        </div>
                      </td>
                      <td className={s.url}>{c.slug || c.id}</td>
                      <td style={{ fontSize: 12, color: 'var(--txt3)' }}>{c.partners.map(p => p.name || p).join(', ') || '—'}</td>
                      <td>{c.currency || 'INR'}</td>
                      <td style={{ fontSize: 12, color: 'var(--txt3)' }}>{c.date}</td>
                      <td><button className={s.del} onClick={() => del(c.id)}>{t('Delete')}</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          }
        </div>
      </div>
    </div>
  )
}
