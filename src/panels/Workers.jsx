import { useState, useMemo, useEffect } from 'react'
import { useStore, usePersistedStore }     from '../store'
import { parseDate, getCatInfo, todayISO } from '../lib/supabase'
import { useToast }                        from '../components/Toast'
import { useEntries }                      from '../hooks/useEntries'
import { readLocalSlice, syncWorkspaceSlice } from '../lib/companySync'
import { calculateWorkerMuster, formatWorkerSlipWhatsApp, getLast7DaysRange } from '../lib/musterRoll'
import { shareWhatsAppText }               from '../lib/shareUtils'
import s from './Workers.module.css'
import Money from '../components/Money'
import { useI18n } from '../hooks/useI18n'

const COLORS = ['#3a6652','#e8920a','#2563eb','#7c3aed','#0891b2','#dc2626','#16a34a','#9a3412']
const avatarColor = n => COLORS[(n?.charCodeAt(0)||0) % COLORS.length]

export default function Workers() {
  const { t } = useI18n()
  const toast = useToast()
  const { entries, customCats, user, isDemo } = useStore()
  const { activeCompany, activeProjectId } = usePersistedStore()
  const { save, isSaving }      = useEntries()
  const sym = activeCompany?.currency === 'USD' ? '$'
            : activeCompany?.currency === 'EUR' ? '€' : '₹'
  const cid = activeCompany?.id || 'demo'

  const [search,   setSearch]   = useState('')
  const [selected, setSelected] = useState(null)
  const [showForm, setShowForm] = useState(false)
  const [attendance, setAttendance] = useState(() => readLocalSlice(cid, 'attendance', {}))
  const [rates, setRates] = useState(() => readLocalSlice(cid, 'worker_rates', {}))

  useEffect(() => {
    setAttendance(readLocalSlice(cid, 'attendance', {}))
    setRates(readLocalSlice(cid, 'worker_rates', {}))
  }, [cid])

  useEffect(() => {
    const onSync = event => {
      if (event.detail?.companyId !== cid) return
      if (event.detail.namespaces?.includes('attendance')) setAttendance(readLocalSlice(cid, 'attendance', {}))
      if (event.detail.namespaces?.includes('worker_rates')) setRates(readLocalSlice(cid, 'worker_rates', {}))
    }
    window.addEventListener('wb-workspace-sync', onSync)
    return () => window.removeEventListener('wb-workspace-sync', onSync)
  }, [cid])

  // Record-payment form state
  const [fName, setFName]   = useState('')
  const [fCat,  setFCat]    = useState('Labour & Wages')
  const [fAmt,  setFAmt]    = useState('')
  const [fDate, setFDate]   = useState(todayISO())
  const [fDesc, setFDesc]   = useState('')
  const [fMode, setFMode]   = useState('Cash')
  const [fSug,  setFSug]    = useState(false)

  // Build person map from ALL entries
  const personMap = useMemo(() => {
    const map = {}
    entries.forEach(e => {
      const name = e.person?.trim()
      if (!name) return
      if (!map[name]) map[name] = { name, total:0, advances:0, wages:0, other:0, entries:[], cats:{}, lastDate:null }
      const v = map[name]
      v.total += e.amount||0
      if (e.category === 'Advance / Hand Loan') v.advances += e.amount||0
      else if (e.category === 'Labour & Wages')  v.wages    += e.amount||0
      else                                        v.other    += e.amount||0
      v.cats[e.category] = (v.cats[e.category]||0) + (e.amount||0)
      v.entries.push(e)
      if (!v.lastDate || parseDate(e.date) > parseDate(v.lastDate)) v.lastDate = e.date
    })
    return map
  }, [entries])

  const workers = Object.values(personMap)
    .filter(w => !search || w.name.toLowerCase().includes(search.toLowerCase()))
    .sort((a,b) => b.total - a.total)

  const sel    = selected ? personMap[selected] : null
  const ledger = sel ? [...sel.entries].sort((a,b)=>parseDate(b.date)-parseDate(a.date)) : []

  // Autocomplete suggestions from existing names
  const suggestions = useMemo(() => {
    if (!fName.trim() || !fSug) return []
    return Object.keys(personMap).filter(n => n.toLowerCase().includes(fName.toLowerCase())).slice(0,5)
  }, [fName, fSug, personMap])

  const openForm = (namePreset='', { amountPreset='', descPreset='', catPreset='Labour & Wages' } = {}) => {
    setFName(namePreset); setFCat(catPreset); setFAmt(amountPreset ? String(amountPreset) : '');
    setFDate(todayISO()); setFDesc(descPreset); setFMode('Cash')
    setShowForm(true)
  }

  const handleSave = async () => {
    if (!fName.trim())                          { toast(t('Enter worker name')); return }
    if (!fAmt || isNaN(+fAmt) || +fAmt <= 0)   { toast(t('Enter a valid amount')); return }

    const isoToDMY = iso => { const [y,m,d]=iso.split('-'); return `${d}/${m}/${y}` }
    await save({
      date:        isoToDMY(fDate),
      person:      fName.trim(),
      category:    fCat,
      description: fDesc.trim() || fCat,
      amount:      +fAmt,
      payMode:     fMode,
      projectId:   activeProjectId || null,
      status:      'approved',
    })
    toast(t('✅ Payment recorded'))
    setShowForm(false)
  }

  const todayKey = todayISO()
  const weekRange = useMemo(() => getLast7DaysRange(todayKey), [todayKey])
  const selectedMuster = useMemo(() => {
    if (!selected) return null
    return calculateWorkerMuster({
      workerName: selected,
      attendance,
      dailyRate: rates[selected] || 0,
      entries,
      fromISO: weekRange.fromISO,
      toISO: weekRange.toISO,
    })
  }, [selected, attendance, rates, entries, weekRange])

  const markAttendance = (status) => {
    if (!selected) return
    const next = { ...attendance, [todayKey]: { ...(attendance[todayKey] || {}), [selected]: status } }
    setAttendance(next)
    syncWorkspaceSlice(cid, 'attendance', next, { userId: user?.id, isDemo })
    toast(t(status === 'present' ? '✓ Marked present' : status === 'half' ? '✓ Marked half day' : '✓ Marked absent'))
  }

  const updateRate = value => {
    if (!selected) return
    const num = Math.max(0, Number(value) || 0)
    const next = { ...rates, [selected]: num }
    setRates(next)
    syncWorkspaceSlice(cid, 'worker_rates', next, { userId: user?.id, isDemo })
  }

  const shareSlip = async () => {
    if (!selected || !selectedMuster) return
    const text = formatWorkerSlipWhatsApp({
      companyName: activeCompany?.name,
      workerName: selected,
      sym,
      fromISO: weekRange.fromISO,
      toISO: weekRange.toISO,
      muster: selectedMuster,
    })
    const res = await shareWhatsAppText(text, { title: `${selected} — ${t('Weekly Wage Slip')}` })
    if (res === 'copied') toast(t('✓ Wage slip copied'))
  }

  // ── FORM VIEW ─────────────────────────────────────────────────────────────
  if (showForm) return (
    <div className={s.panel}>
      <div className={s.detailHdr}>
        <button className={s.backBtn} onClick={() => setShowForm(false)}>← {t('Back')}</button>
        <div className={s.detailName}>{t('Record Payment')}</div>
      </div>
      <div className={s.form}>
        <div>
          <label className="lbl">{t('Worker / Payee Name')}</label>
          <div style={{ position:'relative' }}>
            <input className="inp" value={fName}
              onChange={e => { setFName(e.target.value); setFSug(true) }}
              onBlur={() => setTimeout(()=>setFSug(false),150)}
              placeholder={t('e.g. Raju Mestri, Suresh Labour')}
            />
            {suggestions.length > 0 && (
              <div className={s.sug}>
                {suggestions.map(n => (
                  <button key={n} className={s.sugItem}
                    onMouseDown={() => { setFName(n); setFSug(false) }}>
                    {n}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div>
          <label className="lbl">{t('Payment Type')}</label>
          <div className={s.typeRow}>
            {[
              { v:'Labour & Wages',   l:'Wages', e:'💪' },
              { v:'Advance / Hand Loan', l:'Advance', e:'🤝' },
            ].map(type => (
              <button key={type.v}
                className={s.typeBtn + (fCat===type.v ? ' '+s.typeBtnOn : '')}
                onClick={() => setFCat(type.v)}>
                {type.e} {t(type.l)}
              </button>
            ))}
          </div>
        </div>

        <div className={s.row2}>
          <div>
            <label className="lbl">{t('Amount ({currency})', { currency: sym })}</label>
            <input className={'inp ' + s.bigAmt} type="number" inputMode="decimal"
              value={fAmt} onChange={e=>setFAmt(e.target.value)} placeholder={t('0')} />
          </div>
          <div>
            <label className="lbl">{t('Date')}</label>
            <input className="inp" type="date" value={fDate} onChange={e=>setFDate(e.target.value)} />
          </div>
        </div>

        <div>
          <label className="lbl">{t('Description')} <span className={s.opt}>({t('optional')})</span></label>
          <input className="inp" value={fDesc} onChange={e=>setFDesc(e.target.value)}
            placeholder={t('e.g. Foundation footing work, Day 3')} />
        </div>

        <div>
          <label className="lbl">{t('Pay Mode')}</label>
          <div className={s.modeRow}>
            {['Cash','UPI','Bank','Cheque'].map(m => (
              <button key={m} className={s.modeBtn+(fMode===m?' '+s.modeBtnOn:'')}
                onClick={() => setFMode(m)}>{t(m)}</button>
            ))}
          </div>
        </div>

        <button className="btn-amber" onClick={handleSave} disabled={isSaving}>
          {isSaving ? t('Saving…') : t('✅ Record Payment')}
        </button>
        <button className="btn-ghost" style={{marginTop:8}} onClick={() => setShowForm(false)}>{t('Cancel')}</button>
      </div>
    </div>
  )

  // ── DETAIL VIEW ───────────────────────────────────────────────────────────
  if (selected && sel) return (
    <div className={s.panel}>
      <div className={s.detailHdr}>
        <button className={s.backBtn} onClick={() => setSelected(null)}>← {t('Back')}</button>
        <h2 className={s.detailName}>{sel.name}</h2>
        <button className={s.recordBtn} onClick={() => openForm(sel.name)}>{t('+ Record')}</button>
      </div>

      <div className="card" style={{margin:'0 14px 12px',padding:12,display:'flex',flexDirection:'column',gap:10}}>
        <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',flexWrap:'wrap',gap:8}}>
          <div style={{minWidth:0}}>
            <strong>{t("Today's attendance")}</strong>
            <div style={{fontSize:11,color:'var(--txt3)'}}>{attendance[todayKey]?.[sel.name] ? t(attendance[todayKey][sel.name]) : t('Not marked')}</div>
          </div>
          <div style={{display:'flex',gap:6,flexWrap:'wrap'}}>
            <button className="btn-prim" onClick={()=>markAttendance('present')}>✓ {t('Present')}</button>
            <button className="btn-ghost" style={{width:'auto',minHeight:40,padding:'9px 12px'}} onClick={()=>markAttendance('half')}>½ {t('Half day')}</button>
            <button className="btn-ghost" style={{width:'auto',minHeight:40,padding:'9px 12px'}} onClick={()=>markAttendance('absent')}>{t('Absent')}</button>
          </div>
        </div>

        <div className={s.musterBar}>
          <div className={s.rateField}>
            <label htmlFor="worker-daily-rate" className={s.rateLbl}>{t('Daily rate ({currency})', { currency: sym })}</label>
            <input
              id="worker-daily-rate"
              className="inp"
              type="number"
              min="0"
              inputMode="decimal"
              placeholder="0"
              value={rates[sel.name] || ''}
              onChange={e => updateRate(e.target.value)}
            />
          </div>
          {selectedMuster && (
            <div className={s.musterStats}>
              <div className={s.musterRow}>
                <span>{t('Last 7 days ({days}d)', { days: selectedMuster.effectiveDays })}</span>
                <strong><Money amount={selectedMuster.earned} sym={sym} size='sm' /></strong>
              </div>
              <div className={s.musterRow}>
                <span>{t('Paid + Advances (7d)')}</span>
                <strong><Money amount={selectedMuster.wagesPaid + selectedMuster.advances} sym={sym} size='sm' /></strong>
              </div>
              <div className={s.musterRow}>
                <span>{t('Net payable')}</span>
                <strong className={selectedMuster.netPayable > 0 ? s.accent : ''}>
                  <Money amount={selectedMuster.netPayable} sym={sym} size='sm' />
                </strong>
              </div>
            </div>
          )}
        </div>

        {selectedMuster && (
          <div className={s.musterActions}>
            {selectedMuster.netPayable > 0 && (
              <button
                type="button"
                className="btn-amber"
                style={{ minHeight: 40, padding: '8px 14px', fontSize: 13 }}
                onClick={() => openForm(sel.name, {
                  amountPreset: Math.round(selectedMuster.netPayable),
                  descPreset: `Weekly wage settlement (${weekRange.fromISO} to ${weekRange.toISO})`,
                })}
              >
                💸 {t('Settle Net Payable')}
              </button>
            )}
            <button type="button" className="btn-ghost" style={{ minHeight: 40, padding: '8px 14px', fontSize: 13 }} onClick={shareSlip}>
              💬 {t('WhatsApp Slip')}
            </button>
          </div>
        )}
      </div>

      <div className={s.detailKpis}>
        <div className={s.dKpi}>
          <div className={s.dKpiVal}><Money amount={sel.wages} sym={sym} size='sm' /></div>
          <div className={s.dKpiLbl}>{t('Wages Paid')}</div>
        </div>
        <div className={s.dKpi}>
          <div className={s.dKpiVal + ' ' + s.red}><Money amount={sel.advances} sym={sym} size='sm' /></div>
          <div className={s.dKpiLbl}>{t('Advances')}</div>
        </div>
        <div className={s.dKpi}>
          <div className={s.dKpiVal + ' ' + s.accent}><Money amount={sel.total} sym={sym} size='sm' /></div>
          <div className={s.dKpiLbl}>{t('Total Paid')}</div>
        </div>
      </div>

      {/* Category chips */}
      <div className={s.catChips}>
        {Object.entries(sel.cats).sort((a,b)=>b[1]-a[1]).map(([cat,amt]) => {
          const ci = getCatInfo(cat, customCats)
          return (
            <div key={cat} className={s.catChip}>
              <span>{ci.e}</span>
              <span className={s.catChipName}>{cat.split(' & ')[0].split('/')[0].trim()}</span>
              <span className={s.catChipAmt}><Money amount={amt} sym={sym} size='sm' /></span>
            </div>
          )
        })}
      </div>

      <div className={s.ledgerWrap}>
        <div className={s.ledgerHdr}>
          <span className={s.ledgerHdrLbl}>{t('Full Ledger')}</span>
          <span className={s.ledgerHdrCount}>{t('{count} entries', { count: ledger.length })}</span>
        </div>
        {ledger.map(e => (
          <div key={e.id} className={s.ledgerRow}>
            <div className={s.ledgerLeft}>
              <div className={s.ledgerDate}>{e.date}</div>
              <span className={s.badge + ' ' + (
                e.category==='Advance / Hand Loan' ? s.badgeAdv :
                e.category==='Labour & Wages'      ? s.badgeWage : s.badgeOther
              )}>
                {e.category==='Advance / Hand Loan' ? t('Adv') :
                 e.category==='Labour & Wages'      ? t('Wage') :
                 t(e.pay_mode||'Cash')}
              </span>
            </div>
            <div className={s.ledgerMid}>
              <div className={s.ledgerDesc}>{e.description||t(e.category)}</div>
              <div className={s.ledgerCat}>{t(e.category)}</div>
            </div>
            <div className={s.ledgerAmt + (e.category==='Advance / Hand Loan'?' '+s.red:'')}>
              <Money amount={e.amount} sym={sym} size='sm' />
            </div>
          </div>
        ))}
      </div>
    </div>
  )

  // ── LIST VIEW ─────────────────────────────────────────────────────────────
  return (
    <div className={s.panel}>
      <div className={s.toolbar}>
        <div>
          <h2 className={s.title}>{t('Workers & Payees')}</h2>
          <div className={s.subtitle}>{t('{count} people', { count: workers.length })}</div>
        </div>
        <button className={s.addBtn} onClick={() => openForm('')}>
          ＋ {t('Record Payment')}
        </button>
      </div>

      <div className={s.searchBar}>
        <span className={s.searchIcon}>🔍</span>
        <input className={s.searchInput} placeholder={t('Search name…')}
          value={search} onChange={e => setSearch(e.target.value)} />
        {search && <button className={s.searchClear} onClick={()=>setSearch('')}>✕</button>}
      </div>

      {workers.length === 0 ? (
        <div className={s.empty}>
          <div className={s.emptyIcon}>👷</div>
          <p>{t('Add entries with a person name, or tap "Record Payment" above')}</p>
          <button className="btn-amber" style={{maxWidth:260,margin:'16px auto 0'}}
            onClick={() => openForm('')}>＋ {t('Record First Payment')}</button>
        </div>
      ) : (
        <div className={s.list}>
          {workers.map(w => (
            <div key={w.name} className={s.workerRow} onClick={() => setSelected(w.name)}>
              <div className={s.avatar} style={{ background: avatarColor(w.name) }}>
                {w.name.charAt(0).toUpperCase()}
              </div>
              <div className={s.workerInfo}>
                <div className={s.workerName}>{w.name}</div>
                <div className={s.workerMeta}>
                  {w.advances > 0 && <span className={s.tag+' '+s.tagAdv}>{t('Adv')} <Money amount={w.advances} sym={sym} size='sm' /></span>}
                  {w.wages    > 0 && <span className={s.tag+' '+s.tagWage}>{t('Wages')} <Money amount={w.wages} sym={sym} size='sm' /></span>}
                  <span className={s.tag}>{t('{count} entries', { count: w.entries.length })}</span>
                </div>
              </div>
              <div className={s.workerRight}>
                <div className={s.workerTotal}><Money amount={w.total} sym={sym} size='sm' /></div>
                <div className={s.lastDate}>{w.lastDate}</div>
                <div className={s.chevron}>›</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
