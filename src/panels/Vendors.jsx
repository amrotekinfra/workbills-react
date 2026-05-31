import { useState, useMemo } from 'react'
import { useStore, usePersistedStore } from '../store'
import { useVendors } from '../hooks/useVendors'
import { useToast } from '../components/Toast'
import { fmt, parseDate, getCatInfo, todayISO } from '../lib/supabase'
import s from './Vendors.module.css'

const LABOUR_CATS = new Set(['Labour & Wages', 'Advance / Hand Loan'])
const AVATAR_COLORS = ['#3a6652','#e8920a','#2563eb','#7c3aed','#0891b2','#dc2626','#16a34a','#9a3412']
const avatarColor = name => AVATAR_COLORS[(name?.charCodeAt(0) || 0) % AVATAR_COLORS.length]

export default function Vendors() {
  const toast = useToast()
  const { entries, vendorLedger } = useStore()
  const { activeCompany } = usePersistedStore()
  const { save, isSaving, remove } = useVendors()
  const sym = activeCompany?.currency === 'USD' ? '$' : activeCompany?.currency === 'EUR' ? '€' : '₹'

  const [view,      setView]      = useState('list')
  const [selected,  setSelected]  = useState(null)
  const [search,    setSearch]    = useState('')
  const [sortBy,    setSortBy]    = useState('total')
  const [catFilter, setCatFilter] = useState('All')
  const [rcType,    setRcType]    = useState('credit')
  const [rcDate,    setRcDate]    = useState(todayISO())
  const [rcDesc,    setRcDesc]    = useState('')
  const [rcAmt,     setRcAmt]     = useState('')

  // Derive vendor map from expense entries
  const vendorMap = useMemo(() => {
    const map = {}
    entries.forEach(e => {
      if (LABOUR_CATS.has(e.category)) return
      const name = e.person?.trim()
      if (!name) return
      if (!map[name]) map[name] = { name, total: 0, entries: [], cats: {}, lastDate: null }
      const v = map[name]
      v.total += e.amount || 0
      v.entries.push(e)
      v.cats[e.category] = (v.cats[e.category] || 0) + (e.amount || 0)
      if (!v.lastDate || parseDate(e.date) > parseDate(v.lastDate)) v.lastDate = e.date
    })
    return map
  }, [entries])

  // Outstanding helpers from Supabase vendor_ledger
  const creditTotal  = name => vendorLedger.filter(r => r.vendor_name === name && r.type === 'credit').reduce((s, r) => s + (r.amount || 0), 0)
  const paymentTotal = name => vendorLedger.filter(r => r.vendor_name === name && r.type === 'payment').reduce((s, r) => s + (r.amount || 0), 0)
  const outstanding  = name => Math.max(0, creditTotal(name) - paymentTotal(name))

  const allCats = useMemo(() => {
    const set = new Set()
    Object.values(vendorMap).forEach(v => Object.keys(v.cats).forEach(c => set.add(c)))
    return ['All', ...Array.from(set)]
  }, [vendorMap])

  const vendors = useMemo(() => {
    let list = Object.values(vendorMap)
    if (catFilter !== 'All') list = list.filter(v => v.cats[catFilter])
    if (search)              list = list.filter(v => v.name.toLowerCase().includes(search.toLowerCase()))
    list.sort((a, b) => {
      if (sortBy === 'outstanding') return outstanding(b.name) - outstanding(a.name)
      if (sortBy === 'recent')      return parseDate(b.lastDate) - parseDate(a.lastDate)
      return b.total - a.total
    })
    return list
  }, [vendorMap, catFilter, search, sortBy, vendorLedger])

  const sel     = selected ? vendorMap[selected] : null
  const selOut  = selected ? outstanding(selected) : 0
  const selCred = selected ? creditTotal(selected) : 0
  const selPaid = selected ? paymentTotal(selected) : 0

  const fullLedger = useMemo(() => {
    if (!sel) return []
    const expRows = sel.entries.map(e => ({ ...e, _src: 'expense' }))
    const vlRows  = vendorLedger.filter(r => r.vendor_name === selected).map(r => ({ ...r, _src: r.type }))
    return [...expRows, ...vlRows].sort((a, b) => parseDate(b.date) - parseDate(a.date))
  }, [sel, vendorLedger, selected])

  const topCats = sel ? Object.entries(sel.cats).sort((a, b) => b[1] - a[1]).slice(0, 5) : []
  const totalOutstanding = vendors.reduce((s, v) => s + outstanding(v.name), 0)

  const openDetail = name => { setSelected(name); setView('detail') }
  const goList     = ()   => { setSelected(null); setView('list') }
  const openRecord = type => { setRcType(type); setRcDate(todayISO()); setRcDesc(''); setRcAmt(''); setView('record') }

  const handleRecord = async () => {
    if (!rcAmt || isNaN(+rcAmt) || +rcAmt <= 0) { toast('Enter a valid amount'); return }
    if (!rcDesc.trim())                           { toast('Enter a description'); return }
    await save({ vendorName: selected, type: rcType, date: rcDate, description: rcDesc, amount: +rcAmt })
    toast(rcType === 'credit' ? '📦 Credit recorded' : '💸 Payment recorded')
    setView('detail')
  }

  const handleDelete = async (src, id) => {
    if (src === 'expense') { toast('Delete from Entries panel'); return }
    await remove(id); toast('Deleted')
  }

  // ── VIEW: Record form ──────────────────────────────────────────────────────
  if (view === 'record' && sel) return (
    <div className={s.panel}>
      <div className={s.detailHdr}>
        <button className={s.backBtn} onClick={() => setView('detail')}>← Back</button>
        <div className={s.detailName}>{selected}</div>
      </div>
      <div className={s.recForm}>
        <div className={s.recTypeRow}>
          <button className={s.recTypeCard + (rcType === 'credit'  ? ' ' + s.recTypeOn : '')} onClick={() => setRcType('credit')}>
            <span className={s.recTypeIcon}>📦</span>
            <span className={s.recTypeLbl}>Credit Delivery</span>
            <span className={s.recTypeHint}>Materials received, not yet paid</span>
          </button>
          <button className={s.recTypeCard + (rcType === 'payment' ? ' ' + s.recTypeOn : '')} onClick={() => setRcType('payment')}>
            <span className={s.recTypeIcon}>💸</span>
            <span className={s.recTypeLbl}>Payment Made</span>
            <span className={s.recTypeHint}>Money transferred to vendor</span>
          </button>
        </div>
        <div className={s.recHint + ' ' + (rcType === 'credit' ? s.hintAmber : s.hintGreen)}>
          {rcType === 'credit' ? `⚠️ Adds to outstanding. Current: ${fmt(selOut, sym)}` : `✅ Reduces outstanding. Current: ${fmt(selOut, sym)}`}
        </div>
        <div className={s.recFields}>
          <div><label className="lbl">Date</label>
            <input className="inp" type="date" value={rcDate} onChange={e => setRcDate(e.target.value)} /></div>
          <div><label className="lbl">Amount ({sym})</label>
            <input className={'inp ' + s.bigAmt} type="number" inputMode="decimal" min="0"
              value={rcAmt} onChange={e => setRcAmt(e.target.value)} placeholder="0" autoFocus /></div>
          <div><label className="lbl">Description</label>
            <input className="inp" value={rcDesc} onChange={e => setRcDesc(e.target.value)}
              placeholder={rcType === 'credit' ? 'e.g. 200 bags OPC cement on credit' : 'e.g. NEFT transfer UTR123456'} /></div>
        </div>
        <button className="btn-amber" onClick={handleRecord} disabled={isSaving}>
          {isSaving ? 'Saving…' : rcType === 'credit' ? '📦 Record Credit' : '💸 Record Payment'}
        </button>
        <button className="btn-ghost" style={{ marginTop: 8 }} onClick={() => setView('detail')}>Cancel</button>
      </div>
    </div>
  )

  // ── VIEW: Detail ───────────────────────────────────────────────────────────
  if (view === 'detail' && sel) return (
    <div className={s.panel}>
      <div className={s.detailHdr}>
        <button className={s.backBtn} onClick={goList}>← Back</button>
        <div className={s.detailTitleRow}>
          <div className={s.detailAvatar} style={{ background: avatarColor(sel.name) }}>
            {sel.name.charAt(0).toUpperCase()}
          </div>
          <div>
            <div className={s.detailName}>{sel.name}</div>
            <div className={s.detailSub}>{sel.entries.length} expense entries · {Object.keys(sel.cats).length} categories</div>
          </div>
        </div>
      </div>

      <div className={s.kpis}>
        <div className={s.kpi}><div className={s.kpiVal}>{fmt(sel.total, sym)}</div><div className={s.kpiLbl}>Paid via Entries</div></div>
        <div className={s.kpi}><div className={s.kpiVal + ' ' + s.amber}>{fmt(selCred, sym)}</div><div className={s.kpiLbl}>On Credit</div></div>
        <div className={s.kpi}><div className={s.kpiVal + ' ' + (selOut > 0 ? s.red : s.green)}>{fmt(selOut, sym)}</div><div className={s.kpiLbl}>Outstanding</div></div>
      </div>

      {selOut > 0 && (
        <div className={s.outBanner}>
          <div><div className={s.outTitle}>⚠️ Outstanding Balance</div><div className={s.outSub}>{fmt(selCred, sym)} credit − {fmt(selPaid, sym)} paid</div></div>
          <div className={s.outAmt}>{fmt(selOut, sym)}</div>
        </div>
      )}
      {selOut === 0 && selCred > 0 && <div className={s.clearedBanner}>✅ All credit settled — no outstanding dues</div>}

      {topCats.length > 0 && (
        <div className={s.catBreak}>
          {topCats.map(([cat, amt]) => {
            const ci = getCatInfo(cat)
            return (
              <div key={cat} className={s.catChip}>
                <span>{ci.e}</span><span className={s.catChipName}>{cat.split(' & ')[0]}</span><span className={s.catChipAmt}>{fmt(amt, sym)}</span>
              </div>
            )
          })}
        </div>
      )}

      <div className={s.detailActions}>
        <button className={s.creditBtn} onClick={() => openRecord('credit')}>📦 Credit Delivery</button>
        <button className={s.payBtn}    onClick={() => openRecord('payment')}>💸 Record Payment</button>
      </div>

      <div className={s.ledgerWrap}>
        <div className={s.ledgerHdr}>
          <span className={s.ledgerHdrLbl}>Full Ledger</span>
          <span className={s.ledgerHdrCount}>{fullLedger.length} records</span>
        </div>
        {fullLedger.length === 0
          ? <div className={s.ledgerEmpty}>No transactions yet</div>
          : fullLedger.map((row, i) => {
              const isExpense = row._src === 'expense'
              const isCredit  = row._src === 'credit'
              const isPay     = row._src === 'payment'
              const ci        = isExpense ? getCatInfo(row.category) : null
              return (
                <div key={row.id || i} className={s.ledgerRow}>
                  <div className={s.ledgerLeft}>
                    <div className={s.ledgerDate}>{row.date}</div>
                    <span className={s.badge + ' ' + (isCredit ? s.badgeCredit : isPay ? s.badgePay : s.badgeExp)}>
                      {isCredit ? 'Credit' : isPay ? 'Payment' : row.pay_mode || 'Cash'}
                    </span>
                  </div>
                  <div className={s.ledgerMid}>
                    <div className={s.ledgerDesc}>{isExpense ? (row.description || row.category) : row.description}</div>
                    {isExpense && <div className={s.ledgerCat}>{ci?.e} {row.category}</div>}
                  </div>
                  <div className={s.ledgerRight}>
                    <div className={s.ledgerAmt + ' ' + (isPay ? s.green : isCredit ? s.amber : '')}>
                      {isPay ? '−' : '+'}{fmt(row.amount, sym)}
                    </div>
                    {!isExpense && (
                      <button className={s.delBtn} onClick={() => handleDelete(row._src, row.id)} title="Delete">✕</button>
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
        <select className={s.sortSel} value={sortBy} onChange={e => setSortBy(e.target.value)}>
          <option value="total">By Total</option>
          <option value="outstanding">By Outstanding</option>
          <option value="recent">By Recent</option>
        </select>
      </div>

      <div className={s.searchBar}>
        <span className={s.searchIcon}>🔍</span>
        <input className={s.searchInput} placeholder="Search vendor…" value={search} onChange={e => setSearch(e.target.value)} />
        {search && <button className={s.searchClear} onClick={() => setSearch('')}>✕</button>}
      </div>

      {allCats.length > 2 && (
        <div className={s.catFilter}>
          {allCats.slice(0, 7).map(c => {
            const ci = c !== 'All' ? getCatInfo(c) : null
            return (
              <button key={c} className={s.catPill + (catFilter === c ? ' ' + s.catPillOn : '')} onClick={() => setCatFilter(c)}>
                {ci && <span>{ci.e}</span>} {c === 'All' ? 'All' : c.split(' & ')[0].split('/')[0].trim()}
              </button>
            )
          })}
        </div>
      )}

      {totalOutstanding > 0 && (
        <div className={s.outSummary}>
          <span>⚠️</span>
          <span>{vendors.filter(v => outstanding(v.name) > 0).length} vendors with dues · <strong>{fmt(totalOutstanding, sym)} total outstanding</strong></span>
        </div>
      )}

      {vendors.length === 0 ? (
        <div className={s.empty}>
          <div className={s.emptyIcon}>🏪</div>
          <p>{search || catFilter !== 'All' ? 'No vendors match your filter' : 'Add expense entries with a\nPerson name to track vendors'}</p>
        </div>
      ) : (
        <div className={s.list}>
          {vendors.map(v => {
            const out     = outstanding(v.name)
            const topCat  = Object.entries(v.cats).sort((a, b) => b[1] - a[1])[0]
            const ci      = topCat ? getCatInfo(topCat[0]) : null
            const catCount = Object.keys(v.cats).length
            return (
              <div key={v.name} className={s.vendorRow} onClick={() => openDetail(v.name)}>
                <div className={s.avatar} style={{ background: avatarColor(v.name) }}>{v.name.charAt(0).toUpperCase()}</div>
                <div className={s.vendorInfo}>
                  <div className={s.vendorName}>{v.name}</div>
                  <div className={s.vendorTags}>
                    {ci && <span className={s.tag}>{ci.e} {topCat[0].split(' & ')[0].trim()}</span>}
                    {catCount > 1 && <span className={s.tag}>+{catCount - 1}</span>}
                    <span className={s.tag}>{v.entries.length} bills</span>
                    {out > 0 && <span className={s.tagOut}>⚠ {fmt(out, sym)}</span>}
                  </div>
                </div>
                <div className={s.vendorRight}>
                  <div className={s.vendorTotal}>{fmt(v.total, sym)}</div>
                  <div className={s.vendorDate}>{v.lastDate}</div>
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
