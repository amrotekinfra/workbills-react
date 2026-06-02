import { useState, useMemo } from 'react'
import { useStore, usePersistedStore } from '../store'
import { useVendors } from '../hooks/useVendors'
import { useToast } from '../components/Toast'
import { fmt, parseDate, getCatInfo, todayISO } from '../lib/supabase'
import s from './Vendors.module.css'
import Money from '../components/Money'

const LABOUR_CATS = new Set(['Labour & Wages', 'Advance / Hand Loan'])
const AVATAR_COLORS = ['#3a6652','#e8920a','#2563eb','#7c3aed','#0891b2','#dc2626','#16a34a','#9a3412']
const avatarColor = name => AVATAR_COLORS[(name?.charCodeAt(0)||0) % AVATAR_COLORS.length]

export default function Vendors() {
  const toast = useToast()
  const { entries, vendorLedger } = useStore()
  const { activeCompany } = usePersistedStore()
  const { save, isSaving, remove } = useVendors()
  const sym = activeCompany?.currency === 'USD' ? '$'
            : activeCompany?.currency === 'EUR' ? '€' : '₹'

  const [view,       setView]      = useState('list')
  const [selected,   setSelected]  = useState(null)
  const [search,     setSearch]    = useState('')
  const [sortBy,     setSortBy]    = useState('total')
  const [catFilter,  setCatFilter] = useState('All')

  // Record form state
  const [rcType,  setRcType]  = useState('credit')
  const [rcDate,  setRcDate]  = useState(todayISO())
  const [rcDesc,  setRcDesc]  = useState('')
  const [rcAmt,   setRcAmt]   = useState('')

  // Add-new-vendor form state
  const [addName, setAddName] = useState('')
  const [addSug,  setAddSug]  = useState(false)

  // Derive vendor map from entries
  const vendorMap = useMemo(() => {
    const map = {}
    entries.forEach(e => {
      if (LABOUR_CATS.has(e.category)) return
      const name = e.person?.trim()
      if (!name) return
      if (!map[name]) map[name] = { name, total:0, entries:[], cats:{}, lastDate:null }
      const v = map[name]
      v.total += e.amount||0
      v.entries.push(e)
      v.cats[e.category] = (v.cats[e.category]||0) + (e.amount||0)
      if (!v.lastDate || parseDate(e.date) > parseDate(v.lastDate)) v.lastDate = e.date
    })
    return map
  }, [entries])

  // Also collect vendors from vendor_ledger (they may not have expense entries)
  const allVendorNames = useMemo(() => {
    const fromEntries = new Set(Object.keys(vendorMap))
    const fromLedger  = new Set(vendorLedger.map(r => r.vendor_name).filter(Boolean))
    return new Set([...fromEntries, ...fromLedger])
  }, [vendorMap, vendorLedger])

  // Outstanding helpers
  const creditTotal  = n => vendorLedger.filter(r => r.vendor_name===n && r.type==='credit').reduce((s,r)=>s+(r.amount||0),0)
  const paymentTotal = n => vendorLedger.filter(r => r.vendor_name===n && r.type==='payment').reduce((s,r)=>s+(r.amount||0),0)
  const outstanding  = n => Math.max(0, creditTotal(n) - paymentTotal(n))

  // Merge: vendors from entries + vendors from ledger-only
  const vendorList = useMemo(() => {
    const merged = { ...vendorMap }
    vendorLedger.forEach(r => {
      if (!r.vendor_name) return
      if (!merged[r.vendor_name]) {
        merged[r.vendor_name] = { name:r.vendor_name, total:0, entries:[], cats:{}, lastDate:r.date||null }
      }
    })
    return merged
  }, [vendorMap, vendorLedger])

  const allCats = useMemo(() => {
    const set = new Set()
    Object.values(vendorList).forEach(v => Object.keys(v.cats).forEach(c => set.add(c)))
    return ['All', ...Array.from(set)]
  }, [vendorList])

  const vendors = useMemo(() => {
    let list = Object.values(vendorList)
    if (catFilter !== 'All') list = list.filter(v => v.cats[catFilter])
    if (search)              list = list.filter(v => v.name.toLowerCase().includes(search.toLowerCase()))
    list.sort((a,b) => {
      if (sortBy==='outstanding') return outstanding(b.name)-outstanding(a.name)
      if (sortBy==='recent')      return parseDate(b.lastDate||'01/01/2000')-parseDate(a.lastDate||'01/01/2000')
      return b.total-a.total
    })
    return list
  }, [vendorList, catFilter, search, sortBy, vendorLedger])

  const sel     = selected ? (vendorList[selected] || { name:selected, total:0, entries:[], cats:{} }) : null
  const selOut  = selected ? outstanding(selected)  : 0
  const selCred = selected ? creditTotal(selected)  : 0
  const selPaid = selected ? paymentTotal(selected) : 0

  const fullLedger = useMemo(() => {
    if (!sel) return []
    const expRows = sel.entries.map(e => ({ ...e, _src:'expense' }))
    const vlRows  = vendorLedger.filter(r=>r.vendor_name===selected).map(r=>({ ...r, _src:r.type }))
    return [...expRows, ...vlRows].sort((a,b)=>parseDate(b.date)-parseDate(a.date))
  }, [sel, vendorLedger, selected])

  const topCats = sel ? Object.entries(sel.cats).sort((a,b)=>b[1]-a[1]).slice(0,5) : []
  const totalOutstanding = vendors.reduce((s,v)=>s+outstanding(v.name),0)

  // Suggestions for add-new
  const addSuggestions = useMemo(() => {
    if (!addName.trim() || !addSug) return []
    return Object.keys(vendorList).filter(n=>n.toLowerCase().includes(addName.toLowerCase())).slice(0,5)
  }, [addName, addSug, vendorList])

  const openDetail = name => { setSelected(name); setView('detail') }
  const goList     = ()   => { setSelected(null); setView('list') }
  const openRecord = type => { setRcType(type); setRcDate(todayISO()); setRcDesc(''); setRcAmt(''); setView('record') }

  const handleRecord = async () => {
    if (!rcAmt || isNaN(+rcAmt) || +rcAmt<=0) { toast('Enter a valid amount'); return }
    if (!rcDesc.trim())                         { toast('Enter a description'); return }
    await save({ vendorName:selected, type:rcType, date:rcDate, description:rcDesc, amount:+rcAmt })
    toast(rcType==='credit' ? '📦 Credit recorded' : '💸 Payment recorded')
    setView('detail')
  }

  const handleDelete = async (src, id) => {
    if (src==='expense') { toast('Delete from Entries panel'); return }
    await remove(id); toast('Deleted')
  }

  const handleAddVendor = () => {
    if (!addName.trim()) { toast('Enter vendor name'); return }
    const name = addName.trim()
    setAddName('')
    setSelected(name)
    setView('detail')
    toast(`📋 Opened ledger for ${name}`)
  }

  // ── VIEW: Add new vendor ───────────────────────────────────────────────────
  if (view === 'addNew') return (
    <div className={s.panel}>
      <div className={s.detailHdr}>
        <button className={s.backBtn} onClick={()=>setView('list')}>← Back</button>
        <div className={s.detailName}>Add Vendor / Supplier</div>
      </div>
      <div className={s.form}>
        <div className={s.formHint}>
          Add a new vendor to track credit deliveries and payments — even if they don't have expense entries yet.
        </div>
        <div style={{position:'relative'}}>
          <label className="lbl">Vendor / Supplier Name</label>
          <input className="inp" value={addName} autoFocus
            onChange={e => { setAddName(e.target.value); setAddSug(true) }}
            onBlur={()=>setTimeout(()=>setAddSug(false),150)}
            placeholder="e.g. Sri Sai Cement Traders"
          />
          {addSuggestions.length > 0 && (
            <div className={s.sug}>
              {addSuggestions.map(n => (
                <button key={n} className={s.sugItem} onMouseDown={()=>{ setAddName(n); setAddSug(false) }}>
                  {n} <span style={{color:'var(--txt4)',fontSize:11}}>· existing</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <button className="btn-amber" onClick={handleAddVendor}>
          📋 Open Vendor Ledger
        </button>
        <button className="btn-ghost" style={{marginTop:8}} onClick={()=>setView('list')}>Cancel</button>
      </div>
    </div>
  )

  // ── VIEW: Record form ──────────────────────────────────────────────────────
  if (view === 'record' && selected) return (
    <div className={s.panel}>
      <div className={s.detailHdr}>
        <button className={s.backBtn} onClick={()=>setView('detail')}>← Back</button>
        <div className={s.detailName}>{selected}</div>
      </div>
      <div className={s.form}>
        <div className={s.recTypeRow}>
          <button className={s.recTypeCard+(rcType==='credit'?' '+s.recTypeOn:'')} onClick={()=>setRcType('credit')}>
            <span className={s.recTypeIcon}>📦</span>
            <span className={s.recTypeLbl}>Credit Delivery</span>
            <span className={s.recTypeHint}>Materials received, payment pending</span>
          </button>
          <button className={s.recTypeCard+(rcType==='payment'?' '+s.recTypeOn:'')} onClick={()=>setRcType('payment')}>
            <span className={s.recTypeIcon}>💸</span>
            <span className={s.recTypeLbl}>Payment Made</span>
            <span className={s.recTypeHint}>Money transferred to vendor</span>
          </button>
        </div>
        <div className={s.recHint+' '+(rcType==='credit'?s.hintAmber:s.hintGreen)}>
          {rcType==='credit'
            ? `⚠️ Adds to outstanding. Current: $<Money amount={selOut} sym={sym} size='sm' />`
            : `✅ Reduces outstanding. Current: $<Money amount={selOut} sym={sym} size='sm' />`}
        </div>
        <div className={s.row2}>
          <div><label className="lbl">Date</label>
            <input className="inp" type="date" value={rcDate} onChange={e=>setRcDate(e.target.value)} /></div>
          <div><label className="lbl">Amount ({sym})</label>
            <input className={'inp '+s.bigAmt} type="number" inputMode="decimal" min="0"
              value={rcAmt} onChange={e=>setRcAmt(e.target.value)} placeholder="0" autoFocus /></div>
        </div>
        <div><label className="lbl">Description</label>
          <input className="inp" value={rcDesc} onChange={e=>setRcDesc(e.target.value)}
            placeholder={rcType==='credit'?'e.g. 200 bags OPC cement on credit':'e.g. NEFT transfer UTR123456'} /></div>
        <button className="btn-amber" onClick={handleRecord} disabled={isSaving}>
          {isSaving?'Saving…':rcType==='credit'?'📦 Record Credit':'💸 Record Payment'}
        </button>
        <button className="btn-ghost" style={{marginTop:8}} onClick={()=>setView('detail')}>Cancel</button>
      </div>
    </div>
  )

  // ── VIEW: Vendor detail ────────────────────────────────────────────────────
  if (view === 'detail' && selected) return (
    <div className={s.panel}>
      <div className={s.detailHdr}>
        <button className={s.backBtn} onClick={goList}>← Back</button>
        <div className={s.detailTitleRow}>
          <div className={s.detailAvatar} style={{background:avatarColor(selected)}}>
            {selected.charAt(0).toUpperCase()}
          </div>
          <div>
            <div className={s.detailName}>{selected}</div>
            <div className={s.detailSub}>
              {sel?.entries?.length||0} expense entries · {Object.keys(sel?.cats||{}).length} categories
            </div>
          </div>
        </div>
      </div>

      <div className={s.kpis}>
        <div className={s.kpi}><div className={s.kpiVal}><Money amount={sel?.total||0} sym={sym} size='sm' /></div><div className={s.kpiLbl}>Paid via Entries</div></div>
        <div className={s.kpi}><div className={s.kpiVal+' '+s.amber}><Money amount={selCred} sym={sym} size='sm' /></div><div className={s.kpiLbl}>On Credit</div></div>
        <div className={s.kpi}><div className={s.kpiVal+' '+(selOut>0?s.red:s.green)}><Money amount={selOut} sym={sym} size='sm' /></div><div className={s.kpiLbl}>Outstanding</div></div>
      </div>

      {selOut>0 && (
        <div className={s.outBanner}>
          <div><div className={s.outTitle}>⚠️ Outstanding Balance</div>
            <div className={s.outSub}><Money amount={selCred} sym={sym} size='sm' /> credit − <Money amount={selPaid} sym={sym} size='sm' /> paid</div></div>
          <div className={s.outAmt}><Money amount={selOut} sym={sym} size='sm' /></div>
        </div>
      )}
      {selOut===0 && selCred>0 && <div className={s.clearedBanner}>✅ All credit settled — no outstanding dues</div>}

      {topCats.length>0 && (
        <div className={s.catBreak}>
          {topCats.map(([cat,amt])=>{
            const ci=getCatInfo(cat)
            return <div key={cat} className={s.catChip}>
              <span>{ci.e}</span><span className={s.catChipName}>{cat.split(' & ')[0]}</span><span className={s.catChipAmt}><Money amount={amt} sym={sym} size='sm' /></span>
            </div>
          })}
        </div>
      )}

      <div className={s.detailActions}>
        <button className={s.creditBtn} onClick={()=>openRecord('credit')}>📦 Credit Delivery</button>
        <button className={s.payBtn}    onClick={()=>openRecord('payment')}>💸 Record Payment</button>
      </div>

      <div className={s.ledgerWrap}>
        <div className={s.ledgerHdr}>
          <span className={s.ledgerHdrLbl}>Full Ledger</span>
          <span className={s.ledgerHdrCount}>{fullLedger.length} records</span>
        </div>
        {fullLedger.length===0
          ? <div className={s.ledgerEmpty}>No transactions yet — use buttons above to record</div>
          : fullLedger.map((row,i)=>{
              const isExpense=row._src==='expense', isCredit=row._src==='credit', isPay=row._src==='payment'
              const ci=isExpense?getCatInfo(row.category):null
              return (
                <div key={row.id||i} className={s.ledgerRow}>
                  <div className={s.ledgerLeft}>
                    <div className={s.ledgerDate}>{row.date}</div>
                    <span className={s.badge+' '+(isCredit?s.badgeCredit:isPay?s.badgePay:s.badgeExp)}>
                      {isCredit?'Credit':isPay?'Payment':row.pay_mode||'Cash'}
                    </span>
                  </div>
                  <div className={s.ledgerMid}>
                    <div className={s.ledgerDesc}>{isExpense?(row.description||row.category):row.description}</div>
                    {isExpense&&<div className={s.ledgerCat}>{ci?.e} {row.category}</div>}
                  </div>
                  <div className={s.ledgerRight}>
                    <div className={s.ledgerAmt+' '+(isPay?s.green:isCredit?s.amber:'')}>
                      {isPay?'−':'+'}<Money amount={row.amount} sym={sym} size='sm' />
                    </div>
                    {!isExpense&&(
                      <button className={s.delBtn} onClick={()=>handleDelete(row._src,row.id)} title="Delete">✕</button>
                    )}
                  </div>
                </div>
              )
            })
        }
      </div>
    </div>
  )

  // ── VIEW: List ─────────────────────────────────────────────────────────────
  return (
    <div className={s.panel}>
      <div className={s.toolbar}>
        <div><h2 className={s.title}>Vendors & Suppliers</h2><div className={s.subtitle}>{vendors.length} suppliers</div></div>
        <div className={s.toolbarRight}>
          <button className={s.addBtn} onClick={()=>setView('addNew')}>＋ Add Vendor</button>
          <select className={s.sortSel} value={sortBy} onChange={e=>setSortBy(e.target.value)}>
            <option value="total">By Total</option>
            <option value="outstanding">By Outstanding</option>
            <option value="recent">By Recent</option>
          </select>
        </div>
      </div>

      <div className={s.searchBar}>
        <span className={s.searchIcon}>🔍</span>
        <input className={s.searchInput} placeholder="Search vendor…" value={search} onChange={e=>setSearch(e.target.value)} />
        {search&&<button className={s.searchClear} onClick={()=>setSearch('')}>✕</button>}
      </div>

      {allCats.length>2&&(
        <div className={s.catFilter}>
          {allCats.slice(0,7).map(c=>{
            const ci=c!=='All'?getCatInfo(c):null
            return <button key={c} className={s.catPill+(catFilter===c?' '+s.catPillOn:'')} onClick={()=>setCatFilter(c)}>
              {ci&&<span>{ci.e}</span>} {c==='All'?'All':c.split(' & ')[0].split('/')[0].trim()}
            </button>
          })}
        </div>
      )}

      {totalOutstanding>0&&(
        <div className={s.outSummary}>
          <span>⚠️</span>
          <span>{vendors.filter(v=>outstanding(v.name)>0).length} vendors with dues ·{' '}
            <strong><Money amount={totalOutstanding} sym={sym} size='sm' /> total outstanding</strong></span>
        </div>
      )}

      {vendors.length===0 ? (
        <div className={s.empty}>
          <div className={s.emptyIcon}>🏪</div>
          <p>{search||catFilter!=='All'?'No vendors match your filter':'Tap "Add Vendor" to start tracking\ncredit deliveries and payments'}</p>
          {!search&&catFilter==='All'&&(
            <button className="btn-amber" style={{maxWidth:240,margin:'16px auto 0'}} onClick={()=>setView('addNew')}>
              ＋ Add First Vendor
            </button>
          )}
        </div>
      ):(
        <div className={s.list}>
          {vendors.map(v=>{
            const out=outstanding(v.name)
            const topCat=Object.entries(v.cats).sort((a,b)=>b[1]-a[1])[0]
            const ci=topCat?getCatInfo(topCat[0]):null
            const catCount=Object.keys(v.cats).length
            return (
              <div key={v.name} className={s.vendorRow} onClick={()=>openDetail(v.name)}>
                <div className={s.avatar} style={{background:avatarColor(v.name)}}>{v.name.charAt(0).toUpperCase()}</div>
                <div className={s.vendorInfo}>
                  <div className={s.vendorName}>{v.name}</div>
                  <div className={s.vendorTags}>
                    {ci&&<span className={s.tag}>{ci.e} {topCat[0].split(' & ')[0].trim()}</span>}
                    {catCount>1&&<span className={s.tag}>+{catCount-1}</span>}
                    {v.entries.length>0&&<span className={s.tag}>{v.entries.length} bills</span>}
                    {out>0&&<span className={s.tagOut}>⚠ <Money amount={out} sym={sym} size='sm' /></span>}
                  </div>
                </div>
                <div className={s.vendorRight}>
                  <div className={s.vendorTotal}><Money amount={v.total} sym={sym} size='sm' /></div>
                  <div className={s.vendorDate}>{v.lastDate||'—'}</div>
                  <div className={s.chevron}>›</div>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
