import { useState, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useStore, usePersistedStore, partnerConfig } from '../store'
import { useEntries } from '../hooks/useEntries'
import { useToast } from '../components/Toast'
import { fmt, parseDate, getCatInfo, pCode, pName, pColor, pBg } from '../lib/supabase'
import s from './Entries.module.css'
import Money from '../components/Money'
import ReceiptImage from '../components/ReceiptImage'
import { csvDownload } from '../lib/businessTools'
import { shareExpenseReportPdf } from '../lib/expenseReportPdf'
import { useI18n } from '../hooks/useI18n'
import { useDialogAccessibility } from '../hooks/useDialogAccessibility'

export default function Entries() {
  const { t, locale } = useI18n()
  const toast = useToast()
  const { activeCompany } = usePersistedStore()
  const { entries, role, isDemo, user, customCats, filterPartner, filterMonth, searchQ,
          setFilterPartner, setFilterMonth, setSearchQ, setPanel, setEditingId, isFetching } = useStore()
  const { remove, bulkDelete, refetch } = useEntries()
  const cfg = partnerConfig(activeCompany)
  const sym = activeCompany?.currency === 'USD' ? '$' : activeCompany?.currency === 'EUR' ? '€' : '₹'
  const [bulkMode, setBulkMode] = useState(false)
  const [selected, setSelected] = useState(new Set())
  const [statusFilter, setStatusFilter] = useState('all')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [filterWeek, setFilterWeek] = useState('all')
  const [missingReceiptOnly, setMissingReceiptOnly] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [voidIds, setVoidIds] = useState([])
  const [voidReason, setVoidReason] = useState('')
  const [voiding, setVoiding] = useState(false)
  const [detailEntry, setDetailEntry] = useState(null)
  const [photoViewerOpen, setPhotoViewerOpen] = useState(false)
  const voidDialogRef = useRef(null)
  const detailDialogRef = useRef(null)
  const photoViewerRef = useRef(null)
  const longRef = useRef()

  useDialogAccessibility(voidIds.length > 0, voidDialogRef, () => setVoidIds([]))
  useDialogAccessibility(Boolean(detailEntry) && !photoViewerOpen, detailDialogRef, () => setDetailEntry(null))
  useDialogAccessibility(photoViewerOpen, photoViewerRef, () => setPhotoViewerOpen(false))
  const closeDetails = () => {
    setPhotoViewerOpen(false)
    setDetailEntry(null)
  }

  // Month chips
  const months = (() => {
    const m = {}
    entries.forEach(e => {
      const p = e.date?.split('/')
      if (!p || p.length !== 3) return
      const key = `${p[2]}-${p[1]}`
      if (!m[key]) m[key] = { key, label: new Date(+p[2], +p[1]-1, 1).toLocaleString(locale === 'hi' ? 'hi-IN' : locale === 'te' ? 'te-IN' : 'en-IN', { month:'short', year:'numeric' }) }
    })
    return Object.values(m).slice(0, 12)
  })()

  const formatReportDateObject = date => {
    const formatLocale = locale === 'hi' ? 'hi-IN' : locale === 'te' ? 'te-IN' : 'en-IN'
    return date.toLocaleDateString(formatLocale, { day: 'numeric', month: 'short', year: 'numeric' })
  }
  const formatReportDate = value => {
    if (!value) return t('Unknown date')
    const date = parseDate(value)
    if (Number.isNaN(date.getTime())) return value
    return formatReportDateObject(date)
  }
  const getReportWeek = value => {
    const date = parseDate(value)
    if (Number.isNaN(date.getTime())) {
      return { key: 'unknown', label: t('Unknown date') }
    }
    const weekStart = new Date(date)
    weekStart.setHours(0, 0, 0, 0)
    weekStart.setDate(weekStart.getDate() - ((weekStart.getDay() + 6) % 7))
    const weekEnd = new Date(weekStart)
    weekEnd.setDate(weekEnd.getDate() + 6)
    const key = `${weekStart.getFullYear()}-${String(weekStart.getMonth() + 1).padStart(2, '0')}-${String(weekStart.getDate()).padStart(2, '0')}`
    return {
      key,
      label: `${formatReportDateObject(weekStart)} – ${formatReportDateObject(weekEnd)}`,
    }
  }
  const availableWeeks = [...new Map(
    entries
      .filter(entry => role !== 'employee' || entry.created_by === user?.id)
      .map(entry => {
        const week = getReportWeek(entry.date)
        return [week.key, week]
      })
  ).values()].sort((a, b) => {
    if (a.key === 'unknown') return 1
    if (b.key === 'unknown') return -1
    return b.key.localeCompare(a.key)
  })

  // Filter
  const filtered = entries.filter(e => {
    if (statusFilter !== 'all' && (e.status || 'approved') !== statusFilter) return false
    if (categoryFilter !== 'all' && e.category !== categoryFilter) return false
    if (missingReceiptOnly && e.photoUrl) return false
    if (filterWeek !== 'all' && getReportWeek(e.date).key !== filterWeek) return false
    if (filterMonth) {
      const p = e.date?.split('/')
      if (!p || p.length !== 3 || `${p[2]}-${p[1]}` !== filterMonth) return false
    }
    if (filterPartner !== 'all' && e.partner !== filterPartner) return false
    if (searchQ) {
      const q = searchQ.toLowerCase()
      return (e.person||'').toLowerCase().includes(q) || (e.description||'').toLowerCase().includes(q) ||
             (e.category||'').toLowerCase().includes(q) || String(e.amount).includes(q)
    }
    return true
  })

  const grouped = filtered.reduce((a, e) => { (a[e.date||'?'] = a[e.date||'?']||[]).push(e); return a }, {})
  const dates   = Object.keys(grouped).sort((a,b) => parseDate(b)-parseDate(a))
  const total   = filtered.reduce((s,e) => s+(e.amount||0), 0)
  const todayStr = (() => {
    const now = new Date()
    return `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`
  })()
  const todayTotal = entries
    .filter(e => e.date === todayStr && e.status !== 'rejected')
    .reduce((sum, e) => sum + (e.amount || 0), 0)
  const hasActiveFilters = Boolean(
    searchQ || filterMonth || filterPartner !== 'all' || statusFilter !== 'all'
    || categoryFilter !== 'all' || filterWeek !== 'all' || missingReceiptOnly
  )

  const clearFilters = () => {
    setSearchQ('')
    setFilterMonth(null)
    setFilterPartner('all')
    setStatusFilter('all')
    setCategoryFilter('all')
    setFilterWeek('all')
    setMissingReceiptOnly(false)
  }

  const fmtDayLabel = str => {
    const p = str?.split('/')
    if (!p || p.length !== 3) return str
    const d = new Date(+p[2], +p[1]-1, +p[0]); d.setHours(0,0,0,0)
    const today = new Date(); today.setHours(0,0,0,0)
    const y = new Date(today); y.setDate(today.getDate()-1)
    if (d.getTime()===today.getTime()) return t('Today')
    if (d.getTime()===y.getTime()) return t('Yesterday')
    return d.toLocaleDateString(locale === 'hi' ? 'hi-IN' : locale === 'te' ? 'te-IN' : 'en-IN', { weekday:'short', day:'numeric', month:'short' })
  }

  const toggleBulk = id => { setSelected(prev => { const n=new Set(prev); n.has(id)?n.delete(id):n.add(id); return n }) }
  const exitBulk   = () => { setBulkMode(false); setSelected(new Set()) }
  const canManageEntry = entry => role === 'owner'
    || (role === 'partner' && entry.created_by === user?.id)
  const canEditEntry = entry => canManageEntry(entry)
    || (
      role === 'employee'
      && entry.created_by === user?.id
      && (entry.status === 'pending' || entry.status === 'approved')
      && !String(entry.id).startsWith('offline-')
    )
  const canDeleteEntry = entry => canManageEntry(entry)
    || (
      role === 'employee'
      && entry.status === 'pending'
      && entry.created_by === user?.id
      && !String(entry.id).startsWith('offline-')
    )
  const canBulkDelete = selected.size > 0 && (role === 'owner' || (
    role === 'partner'
    && [...selected].every(id => entries.find(entry => entry.id === id)?.created_by === user?.id)
  ))
  const shareMyEntries = async () => {
    const source = filtered.filter(entry => entry.created_by === user?.id)
    if (!source.length) {
      toast(t('No entries to share'))
      return
    }

    const ordered = [...source].sort((a, b) => parseDate(b.date) - parseDate(a.date))
    const total = source.reduce((sum, entry) => sum + (entry.amount || 0), 0)
    const statusLabels = { approved: t('Approved'), pending: t('Pending'), rejected: t('Rejected') }
    const firstDate = ordered[ordered.length - 1]?.date
    const lastDate = ordered[0]?.date
    const formattedFirstDate = formatReportDate(firstDate)
    const formattedLastDate = formatReportDate(lastDate)
    const report = {
      title: t('My expense report'),
      consolidatedTitle: t('Consolidated expense report'),
      weeklyTitle: t('Weekly expense report'),
      companyName: activeCompany?.name || t('Company'),
      dateRange: formattedFirstDate === formattedLastDate
        ? formattedFirstDate
        : `${formattedFirstDate} – ${formattedLastDate}`,
      totalLabel: t('Total expenses'),
      totalText: fmt(total, sym),
      breakdownLabel: t('Expenses by category'),
      entriesLabel: t('Individual expenses'),
      uncategorizedLabel: t('Uncategorized'),
      otherLabel: t('Other'),
      formatAmount: amount => fmt(amount, sym),
      filename: `WorkBills-expense-report-${new Date().toISOString().slice(0, 10)}.pdf`,
      entries: ordered.map(entry => {
        const status = entry.status || 'approved'
        const week = getReportWeek(entry.date)
        return {
          date: formatReportDate(entry.date),
          weekKey: week.key,
          weekLabel: week.label,
          person: entry.person || t('Expense'),
          description: entry.description || '',
          category: entry.category ? t(entry.category) : t('Uncategorized'),
          categoryColor: getCatInfo(entry.category, customCats).c,
          amount: entry.amount || 0,
          amountText: fmt(entry.amount, sym),
          status,
          statusLabel: statusLabels[status] || t(status),
        }
      }),
    }

    try {
      const mode = await shareExpenseReportPdf(report)
      if (mode === 'downloaded') toast(t('Report PDF saved — attach it in WhatsApp'))
    } catch (error) {
      toast(t('Could not create report image: {error}', { error: error.message || String(error) }), 'err')
    }
  }
  const requestVoid = ids => {
    setVoidIds(ids)
    setVoidReason('')
  }
  const submitVoid = async () => {
    if (voidReason.trim().length < 4) {
      toast(t('Enter a reason with at least four characters.'))
      return
    }
    setVoiding(true)
    try {
      if (voidIds.length === 1) {
        await remove({ id: voidIds[0], reason: voidReason })
      } else {
        await bulkDelete({ ids: voidIds, reason: voidReason })
      }
      if (bulkMode) exitBulk()
      setVoidIds([])
    } catch (error) {
      toast(t('Could not void expense: {error}', { error: error.message || String(error) }))
    } finally {
      setVoiding(false)
    }
  }

  const csvExport = () => {
    const source = bulkMode ? entries.filter(e => selected.has(e.id)) : filtered
    csvDownload(`WorkBills_entries_${new Date().toISOString().slice(0,10)}.csv`,
      ['Date','Partner','Person','Description','Amount','Category','Payment mode','Status','Notes'].map(source => t(source)),
      source.map(e => [e.date, pName(e.partner, activeCompany), e.person, e.description, e.amount, e.category, e.payMode, e.status || 'approved', e.notes]))
    toast(t('⬇ {count} entries exported', { count: source.length }))
    if (bulkMode) exitBulk()
  }

  const renderPortal = node => (
    typeof document !== 'undefined' && document.body ? createPortal(node, document.body) : node
  )

  return (
    <div className={s.panel}>
      {/* Search */}
      <div className={s.search}>
        <span aria-hidden="true">🔍</span>
        <input className={s.searchIn} type='search' aria-label={t('Search entries')} placeholder={t('Search entries…')} value={searchQ} onChange={e => setSearchQ(e.target.value)} />
        {searchQ && <button className={s.clr} aria-label={t('Clear search')} onClick={() => setSearchQ('')}>✕</button>}
        <button className={s.refBtn} aria-label={t('Refresh entries')} onClick={() => refetch()}>{isFetching ? '⏳' : '↻'}</button>
        <button className={s.refBtn} aria-label={t('Advanced filters')} aria-expanded={showAdvanced} onClick={() => setShowAdvanced(v => !v)}>☷</button>
        {role === 'employee' && (
          <button className={s.refBtn} aria-label={t('Share my entries on WhatsApp')}
            title={t('Share my entries on WhatsApp')} onClick={shareMyEntries}>💬</button>
        )}
        <button className={s.refBtn} aria-label={t('Export filtered entries')} onClick={csvExport}>⬇</button>
      </div>

      {showAdvanced && (
        <div className={`card ${s.advFilters}`}>
          {role === 'employee' && availableWeeks.length > 0 && (
            <select className="inp" aria-label={t('Filter by week')} value={filterWeek} onChange={e => setFilterWeek(e.target.value)}>
              <option value="all">{t('All weeks')}</option>
              {availableWeeks.map(week => <option key={week.key} value={week.key}>{week.label}</option>)}
            </select>
          )}
          <select className="inp" aria-label={t('Filter by status')} value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
            <option value="all">{t('All statuses')}</option>
            <option value="approved">{t('Approved')}</option>
            <option value="pending">{t('Pending')}</option>
            <option value="rejected">{t('Rejected')}</option>
          </select>
          <select className="inp" aria-label={t('Filter by category')} value={categoryFilter} onChange={e => setCategoryFilter(e.target.value)}>
            <option value="all">{t('All categories')}</option>
            {[...new Set(entries.map(e => e.category).filter(Boolean))].sort().map(cat =>
              <option key={cat} value={cat}>{t(cat)}</option>)}
          </select>
          <label style={{ gridColumn:'1 / -1', display:'flex', alignItems:'center', gap:8, fontSize:13, fontWeight:700, color:'var(--txt2)', padding:'4px 2px', cursor:'pointer' }}>
            <input type="checkbox" checked={missingReceiptOnly} onChange={e => setMissingReceiptOnly(e.target.checked)} />
            <span>📎 {t('Missing receipt photo only')}</span>
          </label>
        </div>
      )}

      {(months.length > 1 || cfg.isMulti || hasActiveFilters) && (
        <div className={s.filterHeading}>
          <span>{t('Filter entries')}</span>
          {hasActiveFilters && <button type="button" onClick={clearFilters}>{t('Reset filters')}</button>}
        </div>
      )}

      {/* Month chips */}
      {months.length > 1 && (
        <div className={s.filterGroup}>
          <div className={s.filterGroupLabel}>{t('Filter by month')}</div>
          <div className={s.chips} role="group" aria-label={t('Filter by month')}>
            <button className={s.chip+(filterMonth===null?' '+s.chipOn:'')} aria-pressed={filterMonth === null} onClick={() => setFilterMonth(null)}>{t('All')}</button>
            {months.map(m => (
              <button key={m.key} className={s.chip+(filterMonth===m.key?' '+s.chipOn:'')}
                aria-pressed={filterMonth === m.key}
                onClick={() => setFilterMonth(filterMonth===m.key?null:m.key)}>{m.label}</button>
            ))}
          </div>
        </div>
      )}

      {/* Partner tabs */}
      {cfg.isMulti && (
        <div className={s.filterGroup}>
          <div className={s.filterGroupLabel}>{t('Filter by partner')}</div>
          <div className={s.pTabs} role="group" aria-label={t('Filter by partner')}>
            <button className={s.pTab+(filterPartner==='all'?' '+s.pTabOn:'')} aria-pressed={filterPartner === 'all'} onClick={() => setFilterPartner('all')}>{t('All')}</button>
            {cfg.partners.map((name, i) => {
              const code = pCode(i)
              return (
                <button key={code} className={s.pTab+(filterPartner===code?' '+s.pTabOn:'')}
                  aria-pressed={filterPartner === code}
                  style={filterPartner===code ? { background:pColor(code), color:'white' } : {}}
                  onClick={() => setFilterPartner(filterPartner===code?'all':code)}>{name}</button>
              )
            })}
          </div>
        </div>
      )}

      {/* Summary strip */}
      {(filtered.length > 0 || (todayTotal > 0 && !isDemo)) && (
        <div className={s.strip}>
          <span className={s.stripCt}>{t('{count} entries', { count: filtered.length })}</span>
          <div className={s.stripRight}>
            {todayTotal > 0 && !isDemo && (
              <button
                type="button"
                className={s.codPill}
                onClick={() => window.dispatchEvent(new Event('wb-open-cod'))}
              >
                📋 {t('Today')}: {fmt(todayTotal, sym)}
              </button>
            )}
            {filtered.length > 0 && <span className={s.stripTot}><Money amount={total} sym={sym} size='md' /></span>}
          </div>
        </div>
      )}

      {/* Bulk bar */}
      {bulkMode && (
        <div className={s.bulkBar}>
          <button className={s.bClose} onClick={exitBulk}>✕</button>
          <span className={s.bCt}>{t('{count} selected', { count: selected.size })}</span>
          <button className={s.bBtn} onClick={csvExport}>⬇ {t('Export')}</button>
          {canBulkDelete && <button className={s.bBtn+' '+s.bDel} onClick={() => requestVoid([...selected])}>🧾 {t('Void {count}', { count: selected.size })}</button>}
        </div>
      )}

      {/* List */}
      {filtered.length === 0 ? (
        <div className='empty'>
          <div className='icon'>{hasActiveFilters ? '🔍' : '📋'}</div>
          <p>{hasActiveFilters ? t('No results') : t('No entries yet')}</p>
          {hasActiveFilters && (
            <button type="button" className="btn-ghost" style={{ width: 'auto', margin: '12px auto 0', padding: '8px 16px' }} onClick={clearFilters}>
              {t('Reset filters')}
            </button>
          )}
        </div>
      ) : (
        <div>
          {dates.map(dk => {
            const items = grouped[dk]
            const dayTot = items.reduce((s,e)=>s+(e.amount||0),0)
            return (
              <div key={dk}>
                <div className={s.dhdr}>
                  <span className={s.dLabel}>{fmtDayLabel(dk)}</span>
                  <span className={s.dTot}><Money amount={dayTot} sym={sym} size='md' /></span>
                </div>
                <div className={s.entriesGrid}>
                  {items.map(e => (
                    <EntryRow key={e.id} entry={e} cfg={cfg} co={activeCompany} sym={sym} customCats={customCats}
                      canEdit={canEditEntry(e)} canDelete={canDeleteEntry(e)}
                      bulkMode={bulkMode} selected={selected.has(e.id)}
                      onTap={() => bulkMode ? toggleBulk(e.id) : setDetailEntry(e)}
                      onLongPress={() => { setBulkMode(true); setSelected(new Set([e.id])) }}
                      onEdit={() => { setEditingId(e.id); setPanel('add') }}
                      onDelete={() => requestVoid([e.id])}
                    />
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      )}
      {voidIds.length > 0 && renderPortal(
        <>
          <div className={s.overlay} onClick={() => !voiding && setVoidIds([])} />
          <div
            ref={voidDialogRef}
            className={s.voidDialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="void-expense-title"
            tabIndex={-1}
          >
            <h3 id="void-expense-title">{t('Void {count} expense(s)', { count: voidIds.length })}</h3>
            <p>{t('Voided expenses are excluded from reports but remain in the audit history.')}</p>
            <label className="lbl" htmlFor="void-expense-reason">{t('Reason')}</label>
            <textarea
              id="void-expense-reason"
              className="inp"
              rows={3}
              value={voidReason}
              onChange={event => setVoidReason(event.target.value)}
              placeholder={t('Explain why these expenses are being voided')}
              disabled={voiding}
            />
            <div className={s.voidActions}>
              <button className="btn-ghost" onClick={() => setVoidIds([])} disabled={voiding}>
                {t('Cancel')}
              </button>
              <button className={s.bBtn+' '+s.bDel} onClick={submitVoid} disabled={voiding}>
                {voiding ? t('Saving…') : t('Confirm void')}
              </button>
            </div>
          </div>
        </>
      )}
      {detailEntry && renderPortal(
        <>
          <div className={s.overlay} onClick={closeDetails} />
          <div
            ref={detailDialogRef}
            className={s.detailDialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="entry-detail-title"
            tabIndex={-1}
          >
            <div className={s.detailHeader}>
              <h3 id="entry-detail-title">{detailEntry.person || t('Entry details')}</h3>
              <button
                type="button"
                className={s.detailClose}
                aria-label={t('Close entry details')}
                onClick={closeDetails}
              >
                ✕
              </button>
            </div>
            <div className={s.detailContent}>
              <div className={s.detailFields}>
                <div><span>{t('Date')}</span><strong>{detailEntry.date}</strong></div>
                <div><span>{t('Amount')}</span><strong><Money amount={detailEntry.amount} sym={sym} size="md" /></strong></div>
                <div><span>{t('Category')}</span><strong>{t(detailEntry.category || 'Uncategorized')}</strong></div>
                {detailEntry.payMode && <div><span>{t('Payment method')}</span><strong>{t(detailEntry.payMode)}</strong></div>}
                {detailEntry.description && <div><span>{t('Description')}</span><strong>{detailEntry.description}</strong></div>}
                {detailEntry.notes && <div><span>{t('Notes')}</span><strong>{detailEntry.notes}</strong></div>}
                {detailEntry.status && <div><span>{t('Status')}</span><strong>{t(detailEntry.status)}</strong></div>}
              </div>
              {detailEntry.photoUrl && (
                <div className={s.detailReceipt}>
                  <h4>{t('Receipt photo')}</h4>
                  <button
                    type="button"
                    className={s.detailPhotoButton}
                    aria-label={t('View receipt photo')}
                    onClick={() => setPhotoViewerOpen(true)}
                  >
                    <ReceiptImage src={detailEntry.photoUrl} alt={t('Receipt for {person}', { person: detailEntry.person || t('entry') })} />
                  </button>
                </div>
              )}
            </div>
            {(canEditEntry(detailEntry) || canDeleteEntry(detailEntry)) && (
              <div className={s.detailActions}>
                {canEditEntry(detailEntry) && (
                  <button
                    type="button"
                    className={s.detailActionEdit}
                    onClick={() => {
                      const entryId = detailEntry.id
                      closeDetails()
                      setEditingId(entryId)
                      setPanel('add')
                    }}
                  >
                    ✏️ {t('Edit')}
                  </button>
                )}
                {canDeleteEntry(detailEntry) && (
                  <button
                    type="button"
                    className={s.detailActionVoid}
                    onClick={() => {
                      const entryId = detailEntry.id
                      closeDetails()
                      requestVoid([entryId])
                    }}
                  >
                    🧾 {t('Void')}
                  </button>
                )}
              </div>
            )}
          </div>
        </>
      )}
      {photoViewerOpen && detailEntry?.photoUrl && renderPortal(
        <div className={s.photoViewerBackdrop} onClick={() => setPhotoViewerOpen(false)}>
          <div
            ref={photoViewerRef}
            className={s.photoViewer}
            role="dialog"
            aria-modal="true"
            aria-label={t('Receipt image')}
            tabIndex={-1}
            onClick={event => {
              if (event.target === event.currentTarget) setPhotoViewerOpen(false)
              else event.stopPropagation()
            }}
          >
            <button
              type="button"
              className={s.photoViewerClose}
              aria-label={t('Close receipt image')}
              onClick={() => setPhotoViewerOpen(false)}
            >
              ✕
            </button>
            <ReceiptImage
              src={detailEntry.photoUrl}
              alt={t('Receipt for {person}', { person: detailEntry.person || t('entry') })}
            />
            <button
              type="button"
              className={s.photoViewerBottomClose}
              aria-label={t('Close receipt')}
              onClick={() => setPhotoViewerOpen(false)}
            >
              ✕ {t('Close')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

// ── Single row ────────────────────────────────────────────────
function EntryRow({ entry, cfg, co, sym, customCats, canEdit, canDelete, bulkMode, selected, onTap, onLongPress, onEdit, onDelete }) {
  const { t } = useI18n()
  const rowRef = useRef()
  const startX = useRef(0)
  const startY = useRef(0)
  const swiping = useRef(false)
  const lpRef  = useRef()
  const [open, setOpen] = useState(false)

  const info = getCatInfo(entry.category, customCats)
  const partnerLabel = cfg.isMulti ? pName(entry.partner, co) : null
  const pc = cfg.isMulti ? pColor(entry.partner) : null
  const pb = cfg.isMulti ? pBg(entry.partner)    : null

  const onTS = e => {
    startX.current = e.touches[0].clientX
    startY.current = e.touches[0].clientY
    swiping.current = false
    lpRef.current = setTimeout(onLongPress, 500)
  }
  const onTM = e => {
    clearTimeout(lpRef.current)
    if (bulkMode) return
    const dx = e.touches[0].clientX - startX.current
    const dy = e.touches[0].clientY - startY.current
    if (!swiping.current) {
      if (Math.abs(dy) > Math.abs(dx)) return
      if (Math.abs(dx) > 8) swiping.current = true
    }
    if (swiping.current && dx < 0 && rowRef.current) {
      rowRef.current.style.transform = `translateX(${Math.max(dx,-160)}px)`
    }
  }
  const onTE = () => {
    clearTimeout(lpRef.current)
    if (!rowRef.current) return
    const cur = parseFloat(rowRef.current.style.transform?.replace('translateX(','') || '0')
    if (cur < -60) { rowRef.current.style.transform = 'translateX(-160px)'; setOpen(true) }
    else { rowRef.current.style.transform = ''; setOpen(false) }
  }
  const close = () => { if(rowRef.current) rowRef.current.style.transform=''; setOpen(false) }

  return (
    <div className={s.rowWrap} onClick={close}>
      {/* Actions behind */}
      <div className={s.swipe}>
        {canEdit  && <button className={s.aEdit} onClick={e=>{e.stopPropagation();close();onEdit()}}>✏️<br/><span>{t('Edit')}</span></button>}
        {canDelete && <button className={s.aDel} onClick={e=>{e.stopPropagation();close();onDelete()}}>🧾<br/><span>{t('Void')}</span></button>}
      </div>
      {/* Row */}
      <div ref={rowRef} className={s.row+(selected?' '+s.rowSel:'')+(bulkMode?' '+s.rowBulk:'')}
        role="button"
        tabIndex={0}
        onKeyDown={event => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            onTap()
          }
        }}
        onTouchStart={onTS} onTouchMove={onTM} onTouchEnd={onTE} onClick={onTap}>
        {bulkMode && <div className={s.check+(selected?' '+s.checkSel:'')}>{selected&&'✓'}</div>}
        <div className={s.catEm} style={{background:info.c+'18'}}>{info.e}</div>
        <div className={s.info}>
          <div className={s.person}>{entry.person}</div>
          {entry.description && <div className={s.desc}>{entry.description}</div>}
          <div className={s.meta}>
            <span className={s.catTag} style={{background:info.c+'18',color:info.c}}>{info.e} {t(entry.category)}</span>
            {entry.stage && <span className={s.stageTag}>🏗️ {t(entry.stage)}</span>}
            {entry.payMode && entry.payMode!=='UPI' && <span className={s.payTag}>{t(entry.payMode)}</span>}
            {entry.status==='pending'  && <span className={s.pend}>⏳ {t('Pending')}</span>}
            {entry.status==='rejected' && <span className={s.rej}>✕ {t('Rejected')}</span>}
            {entry.photoUrl && <span className={s.receiptTag}>📎 {t('Receipt')}</span>}
          </div>
        </div>
        <div className={s.right}>
          <div className={s.amount}><Money amount={entry.amount} sym={sym} size='md' /></div>
          {partnerLabel && <div className={s.pdot} style={{background:pb,color:pc}}>{partnerLabel[0]}</div>}
        </div>
      </div>
    </div>
  )
}
