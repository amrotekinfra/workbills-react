import { useState, useEffect } from 'react'
import { useStore, usePersistedStore } from '../store'
import { SYS_CATS, getCatInfo, fmt } from '../lib/supabase'
import { useToast } from '../components/Toast'
import s from './Templates.module.css'
import { getRecurrences, saveRecurrences, isRecurrenceDue, advanceRecurrenceDate } from '../lib/businessTools'
import { readLocalSlice, syncWorkspaceSlice } from '../lib/companySync'
import { useEntries } from '../hooks/useEntries'
import { useI18n } from '../hooks/useI18n'

const PAY_MODES = ['UPI', 'Cash', 'Bank Transfer', 'Cheque']

export default function Templates() {
  const { t } = useI18n()
  const toast  = useToast()
  const { entries, customCats, setPanel, setEditingId, user, isDemo } = useStore()
  const { activeCompany } = usePersistedStore()
  const { save: saveEntry } = useEntries()
  const sym    = activeCompany?.currency === 'USD' ? '$' : activeCompany?.currency === 'EUR' ? '€' : '₹'
  const cid    = activeCompany?.id || 'demo'

  const allCats = [...SYS_CATS, ...customCats.filter(c => !SYS_CATS.find(sc=>sc.n===c.n))]

  const [templates, setTemplates] = useState([])
  const [showForm,  setShowForm]  = useState(false)
  const [form, setForm] = useState({ name:'', person:'', description:'', amount:'', category: SYS_CATS[0]?.n || '', payMode:'UPI', notes:'' })
  const [recurrences, setRecurrences] = useState(() => getRecurrences(cid))
  const [schedule, setSchedule] = useState({ enabled:false, frequency:'monthly', nextDate:new Date().toISOString().slice(0,10) })

  useEffect(() => {
    setTemplates(readLocalSlice(cid, 'templates', []))
    setRecurrences(getRecurrences(cid))
    const onSync = event => {
      if (event.detail?.companyId !== cid) return
      if (event.detail.namespaces?.includes('templates')) setTemplates(readLocalSlice(cid, 'templates', []))
      if (event.detail.namespaces?.includes('recurrences')) setRecurrences(getRecurrences(cid))
    }
    window.addEventListener('wb-workspace-sync', onSync)
    return () => window.removeEventListener('wb-workspace-sync', onSync)
  }, [cid])

  const save = () => {
    if (!form.name.trim()) { toast(t('Give this template a name')); return }
    if (!form.person.trim() && !form.description.trim()) { toast(t('Add at least a person or description')); return }
    const tpl = { id: Date.now(), ...form, amount: parseFloat(form.amount) || 0, createdAt: new Date().toISOString() }
    const next = [...templates, tpl]
    setTemplates(next)
    syncWorkspaceSlice(cid, 'templates', next, { userId: user?.id, isDemo })
    if (schedule.enabled) {
      const item = { id:String(Date.now()), templateId:tpl.id, name:tpl.name, frequency:schedule.frequency, nextDate:schedule.nextDate, active:true }
      const nextR = [...recurrences, item]
      setRecurrences(nextR)
      saveRecurrences(cid, nextR, { userId: user?.id, isDemo })
    }
    setShowForm(false)
    setForm({ name:'', person:'', description:'', amount:'', category:SYS_CATS[0]?.n||'', payMode:'UPI', notes:'' })
    setSchedule({ enabled:false, frequency:'monthly', nextDate:new Date().toISOString().slice(0,10) })
    toast(t('✓ Template saved'))
  }

  const remove = (id) => {
    if (!confirm(t('Delete this template?'))) return
    const next = templates.filter(tpl => tpl.id !== id)
    setTemplates(next)
    syncWorkspaceSlice(cid, 'templates', next, { userId: user?.id, isDemo })
  }

  const useTemplate = (tpl) => {
    // Normalise person name — templates from "SATISH PENUGINDA" entries
    // arrive in uppercase; store as-is, AddEntry will use it directly
    const prefill = {
      person:      tpl.person      || '',
      description: tpl.description || '',
      amount:      tpl.amount      || 0,
      category:    tpl.category    || '',
      notes:       tpl.notes       || '',
      payMode:     tpl.payMode     || 'UPI',
    }
    sessionStorage.setItem('wb_prefill', JSON.stringify(prefill))
    setEditingId(null)   // make sure we're NOT in edit mode
    setPanel('add')
    toast(t('📋 Template loaded — review & save'))
  }

  // Quick-save from recent entries
  const saveFromEntry = (entry) => {
    const tpl = {
      id: Date.now(),
      name: `${entry.person} — ${entry.category}`,
      person: entry.person, description: entry.description,
      amount: entry.amount, category: entry.category,
      payMode: entry.payMode || 'UPI', notes: entry.notes || '',
      createdAt: new Date().toISOString()
    }
    const next = [...templates, tpl]
    setTemplates(next)
    syncWorkspaceSlice(cid, 'templates', next, { userId: user?.id, isDemo })
    toast(t('✓ Saved as template'))
  }

  const recentEntries = entries.slice(0, 10)

  const runDueRecurrences = async () => {
    let count = 0
    let nextR = [...recurrences]
    for (const item of recurrences) {
      if (!item.active || !isRecurrenceDue(item)) continue
      const template = templates.find(tpl => String(tpl.id) === String(item.templateId))
      if (!template) continue
      await saveEntry({
        date: new Date().toISOString().slice(0, 10),
        person: template.person,
        description: template.description,
        amount: template.amount,
        category: template.category,
        notes: template.notes,
        payMode: template.payMode,
        existingPhotoUrl: null,
        partnerCode: null,
        editingId: null,
      })
      nextR = nextR.map(r => r.id === item.id
        ? { ...r, nextDate: advanceRecurrenceDate(r.nextDate, r.frequency), lastRun:new Date().toISOString() }
        : r)
      count++
    }
    setRecurrences(nextR)
    saveRecurrences(cid, nextR, { userId: user?.id, isDemo })
    if (count) toast(t(count === 1 ? '✓ Created {count} recurring entry' : '✓ Created {count} recurring entries', { count }))
  }

  return (
    <div className={s.panel}>
      <div className={s.topBar}>
        <h2 className={s.title}>{t('Quick Templates')}</h2>
        <button className="btn-prim" style={{padding:'8px 14px',fontSize:13}} onClick={() => setShowForm(v=>!v)}>
          {showForm ? t('Cancel') : t('＋ New')}
        </button>
      </div>

      {/* Create form */}
      {showForm && (
        <div className="card" style={{margin:'0 14px 12px'}}>
          <div className="card-hdr">{t('New Template')}</div>
          <div className={s.form}>
            <label className={s.lbl}>{t('Template name *')}</label>
            <input className="inp" placeholder={t('e.g. JCB Fuel, Daily Labour…')} value={form.name} onChange={e=>setForm(f=>({...f,name:e.target.value}))} />
            <label className={s.lbl}>{t('Person')}</label>
            <input className="inp" placeholder={t('Who gets paid')} value={form.person} onChange={e=>setForm(f=>({...f,person:e.target.value}))} />
            <label className={s.lbl}>{t('Description')}</label>
            <input className="inp" placeholder={t('What for')} value={form.description} onChange={e=>setForm(f=>({...f,description:e.target.value}))} />
            <div className={s.row2}>
              <div>
                <label className={s.lbl}>{t('Default amount')}</label>
                <input className="inp" type="number" placeholder={t('0')} value={form.amount} onChange={e=>setForm(f=>({...f,amount:e.target.value}))} />
              </div>
              <div>
                <label className={s.lbl}>{t('Pay mode')}</label>
                <select className="inp" value={form.payMode} onChange={e=>setForm(f=>({...f,payMode:e.target.value}))}>
                  {PAY_MODES.map(m=><option key={m} value={m}>{t(m)}</option>)}
                </select>
              </div>
            </div>
            <label className={s.lbl}>{t('Category')}</label>
            <select className="inp" value={form.category} onChange={e=>setForm(f=>({...f,category:e.target.value}))}>
              {allCats.map(c=><option key={c.n} value={c.n}>{c.e} {t(c.n)}</option>)}
            </select>
            <label className={s.lbl}>{t('Notes')}</label>
            <input className="inp" placeholder={t('Optional notes')} value={form.notes} onChange={e=>setForm(f=>({...f,notes:e.target.value}))} />
            <label className={s.lbl}>
              <input type="checkbox" checked={schedule.enabled} onChange={e=>setSchedule(v=>({...v,enabled:e.target.checked}))} /> {t('Repeat this entry')}
            </label>
            {schedule.enabled && (
              <div className={s.row2}>
                <select className="inp" value={schedule.frequency} onChange={e=>setSchedule(v=>({...v,frequency:e.target.value}))}>
                  <option value="weekly">{t('Weekly')}</option>
                  <option value="monthly">{t('Monthly')}</option>
                  <option value="quarterly">{t('Quarterly')}</option>
                </select>
                <input className="inp" type="date" value={schedule.nextDate} onChange={e=>setSchedule(v=>({...v,nextDate:e.target.value}))} />
              </div>
            )}
            <button className="btn-prim" style={{marginTop:4}} onClick={save}>{t('Save Template')}</button>
          </div>
        </div>
      )}

      {recurrences.length > 0 && (
        <div className="card" style={{margin:'0 14px 12px'}}>
          <div className="card-hdr">{t('Recurring Entries')}</div>
          {recurrences.map(r => (
            <div key={r.id} className={s.tRow}>
              <div className={s.tInfo}>
                <div className={s.tName}>{r.name}</div>
                <div className={s.tMeta}>{t(r.frequency)} · {t('next')} {r.nextDate}</div>
              </div>
              {isRecurrenceDue(r)
                ? <button className={s.useBtn} onClick={runDueRecurrences}>{t('Create now')}</button>
                : <button className={s.savedBtn} disabled>{t('Scheduled')}</button>}
            </div>
          ))}
        </div>
      )}

      {/* Saved templates */}
      {templates.length > 0 ? (
        <div className="card" style={{margin:'0 14px 12px'}}>
          <div className="card-hdr">{t('{count} Saved Templates', { count: templates.length })}</div>
          {templates.map(tpl => {
            const info = getCatInfo(tpl.category, customCats)
            return (
              <div key={tpl.id} className={s.tRow}>
                <div className={s.tCat} style={{background:info.c+'18'}}>{info.e}</div>
                <div className={s.tInfo}>
                  <div className={s.tName}>{tpl.name}</div>
                  <div className={s.tMeta}>
                    {tpl.person && <span>{tpl.person}</span>}
                    {tpl.description && <span>· {tpl.description}</span>}
                    {tpl.amount > 0 && <span className={s.tAmt}>· {fmt(tpl.amount, sym)}</span>}
                  </div>
                </div>
                <div className={s.tActions}>
                  <button className={s.useBtn} onClick={() => useTemplate(tpl)}>{t('Use')}</button>
                  <button className={s.delBtn} onClick={() => remove(tpl.id)} aria-label={t('Delete template')}>✕</button>
                </div>
              </div>
            )
          })}
        </div>
      ) : !showForm && (
        <div className={s.empty}>
          <div className={s.emptyIcon}>🔁</div>
          <p>{t('Save common expenses as templates to add them in one tap')}</p>
        </div>
      )}

      {/* Save from recent entries */}
      {recentEntries.length > 0 && (
        <div className="card" style={{margin:'0 14px 12px'}}>
          <div className="card-hdr">{t('Save from recent entries')}</div>
          {recentEntries.map(e => {
            const info  = getCatInfo(e.category, customCats)
            const saved = templates.some(t => t.person===e.person && t.description===e.description && t.category===e.category)
            return (
              <div key={e.id} className={s.tRow}>
                <div className={s.tCat} style={{background:info.c+'18'}}>{info.e}</div>
                <div className={s.tInfo}>
                  <div className={s.tName}>{e.person}</div>
                  <div className={s.tMeta}>
                    {e.description && <span>{e.description}</span>}
                    <span className={s.tAmt}>· {fmt(e.amount, sym)}</span>
                  </div>
                </div>
                <button
                  className={saved ? s.savedBtn : s.saveBtn}
                  disabled={saved}
                  onClick={() => saveFromEntry(e)}
                >{saved ? t('✓ Saved') : t('＋ Save')}</button>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
