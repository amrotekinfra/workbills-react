import { useI18n } from '../hooks/useI18n'
import { useState, useMemo, useRef, useEffect } from 'react'
import { useStore, usePersistedStore } from '../store'
import { fmt, SYS_CATS, getCatInfo } from '../lib/supabase'
import { useToast } from '../components/Toast'
import s from './Budget.module.css'
import Money from '../components/Money'
import { useDialogAccessibility } from '../hooks/useDialogAccessibility'
import { readLocalSlice, syncWorkspaceSlice } from '../lib/companySync'

const loadBudgets = id => readLocalSlice(id || 'demo', 'budgets', {})
const saveBudgets = (id, data, syncOpts) => syncWorkspaceSlice(id || 'demo', 'budgets', data, syncOpts)

export default function Budget() {
  const { t } = useI18n()
  const toast = useToast()
  const { entries, customCats, user, isDemo } = useStore()
  const { activeCompany } = usePersistedStore()
  const sym = activeCompany?.currency === 'USD' ? '$' : activeCompany?.currency === 'EUR' ? '€' : '₹'

  const [budgets, setBudgets] = useState(() => loadBudgets(activeCompany?.id))
  useEffect(() => {
    const cid = activeCompany?.id || 'demo'
    setBudgets(loadBudgets(cid))
    const onSync = event => {
      if (event.detail?.companyId === cid && event.detail.namespaces?.includes('budgets')) {
        setBudgets(loadBudgets(cid))
      }
    }
    window.addEventListener('wb-workspace-sync', onSync)
    return () => window.removeEventListener('wb-workspace-sync', onSync)
  }, [activeCompany?.id])
  const [editing, setEditing] = useState(null)   // category name
  const [draft,   setDraft]   = useState('')
  const budgetDialogRef = useRef(null)

  useDialogAccessibility(!!editing, budgetDialogRef, () => setEditing(null))

  // Current month totals by category
  const now = new Date()
  const monthTotals = useMemo(() => {
    const m = {}
    entries.forEach(e => {
      const p = e.date?.split('/')
      if (!p || p.length !== 3) return
      if (+p[1] !== now.getMonth()+1 || +p[2] !== now.getFullYear()) return
      m[e.category] = (m[e.category]||0) + (e.amount||0)
    })
    return m
  }, [entries])

  useEffect(() => {
    for (const [category, limit] of Object.entries(budgets)) {
      const spent = monthTotals[category] || 0
      if (spent <= limit) continue
      const alertKey = `wb_budget_alert_${activeCompany?.id}_${category}_${now.toISOString().slice(0,7)}`
      if (!sessionStorage.getItem(alertKey)) {
        toast(t('🔴 {category} is over budget by {amount}', { category: t(category), amount: fmt(spent-limit, sym) }))
        sessionStorage.setItem(alertKey, '1')
      }
    }
  }, [budgets, monthTotals, activeCompany?.id, sym, toast])

  const allCats = [...SYS_CATS, ...customCats.filter(c => !SYS_CATS.find(sc => sc.n === c.n))]

  const saveLimit = () => {
    const val = parseFloat(draft)
    if (isNaN(val) || val < 0) { toast(t('Enter a valid amount')); return }
    const next = { ...budgets, [editing]: val }
    setBudgets(next)
    saveBudgets(activeCompany?.id, next, { userId: user?.id, isDemo })
    setEditing(null); setDraft('')
    toast(t('✓ Budget limit saved'))
  }

  const clearLimit = (cat) => {
    const next = { ...budgets }
    delete next[cat]
    setBudgets(next)
    saveBudgets(activeCompany?.id, next, { userId: user?.id, isDemo })
    toast(t('Limit removed'))
  }

  // Separate: cats with a limit vs without
  const withLimit    = allCats.filter(c => budgets[c.n] !== undefined)
  const withoutLimit = allCats.filter(c => budgets[c.n] === undefined)
  const monthName    = now.toLocaleString('en-IN', { month:'long', year:'numeric' })

  const BudgetRow = ({ cat }) => {
    const limit   = budgets[cat.n]
    const spent   = monthTotals[cat.n] || 0
    const pct     = limit > 0 ? Math.min(spent / limit * 100, 100) : 0
    const status  = !limit ? 'none' : pct >= 100 ? 'over' : pct >= 75 ? 'warn' : 'ok'
    const info    = getCatInfo(cat.n, customCats)

    return (
      <div className={s.catRow}>
        <div className={s.catIcon} style={{ background: info.c + '18' }}>{info.e}</div>
        <div className={s.catBody}>
          <div className={s.catHead}>
            <span className={s.catName}>{t(cat.n)}</span>
            <span className={s.catSpent}>{spent > 0 ? fmt(spent, sym) : '—'}</span>
          </div>
          {limit > 0 ? (
            <>
              <div className={s.barWrap}>
                <div className={s.barFill + ' ' + s['bar_'+status]} style={{ width: pct+'%' }} />
              </div>
              <div className={s.catMeta}>
                <span className={s['status_'+status]}>
                  {status==='over' ? t('🔴 Over budget') : status==='warn' ? t('🟡 Getting close') : t('🟢 On track')}
                </span>
                <span style={{ fontSize:11, color:'var(--txt3)' }}>{t("Limit:")}{' '}<Money amount={limit} sym={sym} size='sm' /></span>
              </div>
            </>
          ) : (
            <div style={{ fontSize:11, color:'var(--txt4)', marginTop:2 }}>{t("No limit set")}</div>
          )}
        </div>
        <div className={s.catActions}>
          <button className={s.editBtn} onClick={() => { setEditing(cat.n); setDraft(limit > 0 ? String(limit) : '') }}>
            {limit > 0 ? '✏️' : '＋'}
          </button>
          {limit > 0 && <button className={s.clearBtn} onClick={() => clearLimit(cat.n)}>✕</button>}
        </div>
      </div>
    )
  }

  return (
    <div className={s.panel}>
      <div className={s.toolbar}>
        <h2 className={s.title}>{t("Budget Limits")}</h2>
        <span className={s.sub}>{monthName}</span>
      </div>
      <p className={s.hint}>{t("Set monthly spend limits per category. Saved on this device.")}</p>

      {withLimit.length > 0 && (
        <div className={s.section}>
          <div className={s.sectionLbl}>{t("With Limits (")}{withLimit.length})</div>
          <div className={s.sectionGrid}>{withLimit.map(c => <BudgetRow key={c.n} cat={c} />)}</div>
        </div>
      )}

      <div className={s.section}>
        <div className={s.sectionLbl}>{t("No Limit (")}{withoutLimit.length})</div>
        <div className={s.sectionGrid}>{withoutLimit.map(c => <BudgetRow key={c.n} cat={c} />)}</div>
      </div>

      {/* Edit modal */}
      {editing && (
        <>
          <div className={s.overlay} onClick={() => setEditing(null)} />
          <div ref={budgetDialogRef} className={s.modal + ' rise'} role="dialog" aria-modal="true" aria-labelledby="budget-limit-title" tabIndex={-1}>
            <div className={s.modalHdr}>
              <h3 id="budget-limit-title">{t("Set limit for")}{' '}{editing}</h3>
              <button className={s.closeBtn} aria-label={t("Close budget limit dialog")} onClick={() => setEditing(null)}>✕</button>
            </div>
            <div style={{ fontSize:13, color:'var(--txt3)', marginBottom:12 }}>{' '}{t("Current spend this month:")}{' '}<strong><Money amount={monthTotals[editing]||0} sym={sym} size='sm' /></strong>
            </div>
            <input
              className="inp"
              type="number"
              placeholder={t('Monthly limit in {currency}', { currency: activeCompany?.currency || 'INR' })}
              value={draft}
              onChange={e => setDraft(e.target.value)}
              autoFocus
            />
            <div style={{ display:'flex', gap:8, marginTop:12 }}>
              <button className="btn-ghost" onClick={() => setEditing(null)}>{t("Cancel")}</button>
              <button className="btn-amber" style={{ flex:1 }} onClick={saveLimit}>{t("Save Limit")}</button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
