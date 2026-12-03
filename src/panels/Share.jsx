import { useI18n } from '../hooks/useI18n'
import { useState, useMemo } from 'react'
import { useStore, usePersistedStore, partnerConfig } from '../store'
import { fmt, fmtDate, parseDate, pCode, getCatInfo } from '../lib/supabase'
import { useToast } from '../components/Toast'
import { shareHtmlDocument, printHtmlDocument, shareWhatsAppText } from '../lib/shareUtils'
import { csvDownload } from '../lib/businessTools'
import { useVendors } from '../hooks/useVendors'
import s from './Share.module.css'

const PERIODS = [
  { v:'month', l:'This Month' },
  { v:'last',  l:'Last Month' },
  { v:'all',   l:'All Time' },
  { v:'custom', l:'Custom range' },
]

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}[character]))

const isInReportPeriod = (value, { period, dateFrom, dateTo, currentMonth, currentYear }) => {
  const date = parseDate(value)
  if (period === 'month') {
    return date.getMonth() === currentMonth && date.getFullYear() === currentYear
  }
  if (period === 'last') {
    const lastMonth = new Date(currentYear, currentMonth - 1, 1)
    return date.getMonth() === lastMonth.getMonth() && date.getFullYear() === lastMonth.getFullYear()
  }
  if (period === 'custom') {
    if (dateFrom && dateTo && dateFrom > dateTo) return false
    const start = dateFrom ? parseDate(fmtDate(dateFrom)) : null
    const end = dateTo ? parseDate(fmtDate(dateTo)) : null
    return (!start || date >= start) && (!end || date <= end)
  }
  return true
}

const safeFilenamePart = value => String(value || 'report')
  .normalize('NFKD')
  .replace(/[^a-zA-Z0-9._-]+/g, '-')
  .replace(/^-+|-+$/g, '')
  .slice(0, 80) || 'report'

export default function SharePanel() {
  const { t } = useI18n()
  const { locale } = useI18n()
  const toast = useToast()
  const { entries, customCats, vendorLedger = [] } = useStore()
  const { activeCompany } = usePersistedStore()
  const { isLoading: vendorsLoading } = useVendors()
  const cfg = partnerConfig(activeCompany)
  const sym = activeCompany?.currency === 'USD' ? '$' : activeCompany?.currency === 'EUR' ? '€' : '₹'

  const [period,     setPeriod]     = useState('month')
  const [selectedPayee, setSelectedPayee] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [inclCats,   setInclCats]   = useState(true)
  const [inclPeople, setInclPeople] = useState(true)
  const [inclList,   setInclList]   = useState(true)
  const [inclSettle, setInclSettle] = useState(true)
  const [generating, setGenerating] = useState(false)

  const now = new Date()
  const currentMonth = now.getMonth()
  const currentYear = now.getFullYear()
  const invalidDateRange = period === 'custom' && dateFrom && dateTo && dateFrom > dateTo
  const payees = useMemo(() => {
    const names = new Map()
    for (const name of [
      ...entries.map(entry => entry.person),
      ...vendorLedger.map(record => record.vendor_name),
    ]) {
      const trimmed = name?.trim()
      if (trimmed && !names.has(trimmed.toLocaleLowerCase())) {
        names.set(trimmed.toLocaleLowerCase(), trimmed)
      }
    }
    return [...names.values()].sort((a, b) => a.localeCompare(b, locale))
  }, [entries, vendorLedger, locale])

  const src = useMemo(() => {
    return entries.filter(entry => {
      if (entry.status === 'rejected' || !isInReportPeriod(entry.date, {
        period, dateFrom, dateTo, currentMonth, currentYear,
      })) return false
      return !selectedPayee
        || entry.person?.trim().toLocaleLowerCase() === selectedPayee.toLocaleLowerCase()
    })
  }, [entries, period, dateFrom, dateTo, selectedPayee, currentMonth, currentYear])

  const vendorTransactions = useMemo(() => {
    if (!selectedPayee) return []
    return vendorLedger.filter(record =>
      record.vendor_name?.trim().toLocaleLowerCase() === selectedPayee.toLocaleLowerCase()
      && isInReportPeriod(record.date, {
        period, dateFrom, dateTo, currentMonth, currentYear,
      })
    )
  }, [vendorLedger, selectedPayee, period, dateFrom, dateTo, currentMonth, currentYear])

  const periodLabel = period === 'month'
    ? now.toLocaleString(`${locale}-IN`, { month:'long', year:'numeric' })
    : period === 'last'
    ? new Date(now.getFullYear(), now.getMonth()-1, 1).toLocaleString(`${locale}-IN`, { month:'long', year:'numeric' })
    : period === 'custom'
    ? dateFrom && dateTo
      ? `${fmtDate(dateFrom)} – ${fmtDate(dateTo)}`
      : dateFrom
      ? t('From {date}', { date: fmtDate(dateFrom) })
      : dateTo
      ? t('Through {date}', { date: fmtDate(dateTo) })
      : t('All Time')
    : t('All Time')

  const pendingExpenses = selectedPayee ? src.filter(entry => entry.status === 'pending') : []
  const approvedExpenses = selectedPayee ? src.filter(entry => entry.status !== 'pending') : src
  const pendingExpenseTotal = pendingExpenses.reduce((sum, entry) => sum + (entry.amount || 0), 0)
  const vendorCredits = vendorTransactions
    .filter(record => record.type === 'credit')
    .reduce((sum, record) => sum + (record.amount || 0), 0)
  const vendorPayments = vendorTransactions
    .filter(record => record.type === 'payment')
    .reduce((sum, record) => sum + (record.amount || 0), 0)
  const total = approvedExpenses.reduce((sum, entry) => sum + (entry.amount || 0), 0)
  const byCat = Object.entries(approvedExpenses.reduce((map, entry) => {
    map[entry.category] = (map[entry.category] || 0) + (entry.amount || 0)
    return map
  }, {})).sort((a, b) => b[1] - a[1])
  const byPerson = Object.entries(approvedExpenses.reduce((map, entry) => {
    if (entry.person) map[entry.person] = (map[entry.person] || 0) + (entry.amount || 0)
    return map
  }, {})).sort((a, b) => b[1] - a[1])
  const statementTransactions = selectedPayee
    ? [
      ...src.map(entry => ({
        source: 'Expense',
        date: entry.date,
        payee: entry.person || '',
        description: entry.description || '',
        type: entry.category || '',
        amount: entry.amount || 0,
        status: entry.status || 'approved',
        payMode: entry.payMode || '',
      })),
      ...vendorTransactions.map(record => ({
        source: 'Vendor ledger',
        date: record.date,
        payee: record.vendor_name || '',
        description: record.description || '',
        type: record.type === 'credit' ? 'Credit delivery' : 'Payment',
        amount: record.amount || 0,
        status: 'Recorded',
        payMode: '',
      })),
    ].sort((a, b) => parseDate(b.date) - parseDate(a.date))
    : src.map(entry => ({
      source: 'Expense',
      date: entry.date,
      payee: entry.person || '',
      description: entry.description || '',
      type: entry.category || '',
      amount: entry.amount || 0,
      status: entry.status || 'approved',
      payMode: entry.payMode || '',
    }))

  // Settlement (2-partner)
  let settlement = null
  if (!selectedPayee && cfg.count === 2) {
    const [c0, c1] = [pCode(0), pCode(1)]
    const [n0, n1] = [cfg.partners[0], cfg.partners[1]]
    const [t0, t1] = [
      src.filter(e=>e.partner===c0).reduce((s,e)=>s+(e.amount||0),0),
      src.filter(e=>e.partner===c1).reduce((s,e)=>s+(e.amount||0),0),
    ]
    const diff = t0 - t1
    settlement = { n0, n1, t0, t1, diff }
  }

  const buildReportHTML = () => {
    const catRows = byCat.map(([name, amt]) => {
      const info = getCatInfo(name, customCats)
      const pct  = total > 0 ? Math.round(amt/total*100) : 0
      return `<tr><td>${escapeHtml(info.e)} ${escapeHtml(t(name))}</td><td>${escapeHtml(sym)}${amt.toLocaleString('en-IN')}</td><td>${pct}%</td></tr>`
    }).join('')

    const peopleRows = byPerson.slice(0, 20).map(([name, amt]) =>
      `<tr><td>${escapeHtml(name)}</td><td>${escapeHtml(sym)}${amt.toLocaleString('en-IN')}</td></tr>`
    ).join('')

    const entryRows = statementTransactions.map(transaction =>
      `<tr><td>${escapeHtml(transaction.date)}</td><td>${escapeHtml(transaction.source)}</td><td>${escapeHtml(transaction.payee)}</td><td>${escapeHtml(transaction.description)}</td><td>${escapeHtml(t(transaction.type))}</td><td>${escapeHtml(t(transaction.status))}</td><td style="text-align:right;font-weight:700">${escapeHtml(sym)}${transaction.amount.toLocaleString('en-IN')}</td><td>${escapeHtml(t(transaction.payMode))}</td></tr>`
    ).join('')

    const settleHTML = settlement ? `
      <div class="card">
        <h2>${t('Settlement')}</h2>
        <table><tr><th>${t('Partner')}</th><th>${t('Spent')}</th></tr>
          <tr><td>${escapeHtml(settlement.n0)}</td><td>${escapeHtml(sym)}${settlement.t0.toLocaleString('en-IN')}</td></tr>
          <tr><td>${escapeHtml(settlement.n1)}</td><td>${escapeHtml(sym)}${settlement.t1.toLocaleString('en-IN')}</td></tr>
        </table>
        <p class="settle">${Math.abs(settlement.diff) < 1
          ? t('✅ Both partners are settled')
          : `💸 ${escapeHtml(t('{debtor} owes {creditor}:', { debtor: settlement.diff > 0 ? settlement.n1 : settlement.n0, creditor: settlement.diff > 0 ? settlement.n0 : settlement.n1 }))} <strong>${escapeHtml(sym)}${Math.abs(settlement.diff).toLocaleString('en-IN')}</strong>`
        }</p>
      </div>` : ''

    const companyName = escapeHtml(activeCompany?.name || t('Company'))
    const companyEmoji = escapeHtml(activeCompany?.emoji || '💼')
    const statementTotals = selectedPayee ? `
      <div class="card">
        <h2>${t('Statement totals')}</h2>
        <table>
          <tr><td>${t('Approved expenses')}</td><td style="text-align:right">${escapeHtml(sym)}${total.toLocaleString('en-IN')}</td></tr>
          <tr><td>${t('Pending expenses (not included above)')}</td><td style="text-align:right">${escapeHtml(sym)}${pendingExpenseTotal.toLocaleString('en-IN')}</td></tr>
          <tr><td>${t('Vendor ledger credits')}</td><td style="text-align:right">${escapeHtml(sym)}${vendorCredits.toLocaleString('en-IN')}</td></tr>
          <tr><td>${t('Vendor ledger payments')}</td><td style="text-align:right">${escapeHtml(sym)}${vendorPayments.toLocaleString('en-IN')}</td></tr>
        </table>
      </div>` : ''

    return `<!DOCTYPE html>
<html lang="${locale}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${companyEmoji} ${companyName} — ${escapeHtml(t(selectedPayee ? 'Payee statement' : 'Expense Report'))} ${escapeHtml(periodLabel)}</title>
<style>
  * { box-sizing:border-box; margin:0; padding:0 }
  body { font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif; background:#f8faf9; color:#1a1a1a; padding:24px; }
  .header { background:linear-gradient(135deg,#3a6652,#2b4f3e); color:white; border-radius:16px; padding:28px 24px; margin-bottom:20px; }
  .header h1 { font-size:22px; font-weight:800; margin-bottom:6px; }
  .header p  { font-size:13px; opacity:.8 }
  .kpis { display:grid; grid-template-columns:repeat(3,1fr); gap:12px; margin-bottom:20px; }
  .kpi  { background:white; border-radius:12px; padding:18px; text-align:center; border:1px solid #e0e7e4; }
  .kpi .val { font-size:22px; font-weight:800; letter-spacing:-1px; color:#e8920a; }
  .kpi .lbl { font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:.5px; color:#6b7280; margin-top:4px; }
  .card { background:white; border-radius:12px; padding:20px; margin-bottom:16px; border:1px solid #e0e7e4; }
  .card h2 { font-size:15px; font-weight:800; margin-bottom:14px; color:#1a1a1a; }
  table { width:100%; border-collapse:collapse; font-size:13px; }
  th { padding:8px 12px; text-align:left; font-size:10px; font-weight:800; text-transform:uppercase; letter-spacing:.5px; color:#6b7280; border-bottom:2px solid #e0e7e4; }
  td { padding:9px 12px; border-bottom:1px solid #f0f4f2; }
  tr:last-child td { border-bottom:none }
  .settle { margin-top:14px; font-size:14px; padding:12px; background:#f0fdf4; border-radius:8px; color:#065f46; }
  .footer { text-align:center; font-size:11px; color:#9ca3af; margin-top:24px; }
  @media(max-width:600px){.kpis{grid-template-columns:1fr 1fr}}
  @media print{body{padding:0}.header{border-radius:0}}
</style>
</head>
<body>
<div class="header">
  <h1>${companyEmoji} ${companyName}</h1>
  <p>${escapeHtml(t(selectedPayee ? 'Payee statement' : 'Expense Report'))}${selectedPayee ? ` · ${escapeHtml(selectedPayee)}` : ''} · ${escapeHtml(periodLabel)} · ${escapeHtml(t('Generated {date}', { date: new Date().toLocaleDateString(`${locale}-IN`, { day:'numeric', month:'long', year:'numeric' }) }))}</p>
</div>

<div class="kpis">
  <div class="kpi"><div class="val">${escapeHtml(sym)}${total.toLocaleString('en-IN')}</div><div class="lbl">${t(selectedPayee ? 'Approved expenses' : 'Total Spend')}</div></div>
  <div class="kpi"><div class="val">${selectedPayee ? statementTransactions.length : src.length}</div><div class="lbl">${t('Entries')}</div></div>
  <div class="kpi"><div class="val">${byCat.length}</div><div class="lbl">${t('Categories')}</div></div>
</div>

${statementTotals}

${inclCats && byCat.length > 0 ? `
<div class="card">
  <h2>${t('Spend by Category')}</h2>
  <table><thead><tr><th>${t('Category')}</th><th>${t('Amount')}</th><th>${t('Share')}</th></tr></thead>
  <tbody>${catRows}</tbody></table>
</div>` : ''}

${inclPeople && byPerson.length > 0 ? `
<div class="card">
  <h2>${t('Top Payees')}</h2>
  <table><thead><tr><th>${t('Name')}</th><th>${t('Total Paid')}</th></tr></thead>
  <tbody>${peopleRows}</tbody></table>
</div>` : ''}

${inclSettle && settlement ? settleHTML : ''}

${inclList && statementTransactions.length > 0 ? `
<div class="card">
  <h2>${t('All Entries ({count})', { count: statementTransactions.length })}</h2>
  <table><thead><tr><th>${t('Date')}</th><th>${t('Source')}</th><th>${t('Person')}</th><th>${t('Description')}</th><th>${t('Category')}</th><th>${t('Status')}</th><th style="text-align:right">${t('Amount')}</th><th>${t('Mode')}</th></tr></thead>
  <tbody>${entryRows}</tbody></table>
</div>` : ''}

<div class="footer">Generated by WorkBills · workbills.app/${escapeHtml(activeCompany?.slug || activeCompany?.id || '')}</div>
</body>
</html>`
  }

  const reportFilename = `${safeFilenamePart(activeCompany?.name)}-${safeFilenamePart(selectedPayee || 'report')}-${safeFilenamePart(periodLabel)}.html`.toLowerCase()

  const generateHTML = async () => {
    setGenerating(true)
    try {
      const html = buildReportHTML()
      const mode = await shareHtmlDocument({
        title: `${activeCompany?.name || t('Company')} — ${periodLabel}`,
        text: `${t('Expense Report')} · ${periodLabel} · ${sym}${total.toLocaleString('en-IN')}`,
        html,
        filename: reportFilename,
      })
      if (mode === 'shared') toast(t('📤 Report shared'))
      else if (mode === 'downloaded') toast(t('📥 Report downloaded'))
    } finally {
      setGenerating(false)
    }
  }

  const printReport = () => {
    const html = buildReportHTML()
    if (!printHtmlDocument(html)) {
      toast(t('Pop-up blocked — use Share / Download Report instead'), 'err')
    }
  }

  const exportCSV = () => {
    const columns = [
      t('Date'), t('Source'), t('Person'), t('Description'), t('Category'),
      t('Amount'), t('Status'), t('Mode'),
    ]
    const rows = statementTransactions.map(transaction => [
      transaction.date,
      t(transaction.source),
      transaction.payee,
      transaction.description,
      t(transaction.type),
      transaction.amount,
      t(transaction.status),
      t(transaction.payMode),
    ])
    const filename = `${safeFilenamePart(activeCompany?.name)}-${safeFilenamePart(selectedPayee || 'report')}-${safeFilenamePart(periodLabel)}.csv`.toLowerCase()
    csvDownload(filename, columns, rows)
    toast(t('⬇ {count} statement transactions exported', { count: rows.length }))
  }

  const shareWhatsAppSummary = async () => {
    const topCats = byCat.slice(0, 5)
      .map(([name, amt]) => `• ${t(name)}: ${sym}${amt.toLocaleString('en-IN')}`)
      .join('\n')
    const settleText = settlement
      ? (Math.abs(settlement.diff) < 1
          ? `\n${t('✅ Both partners are settled')}`
          : `\n💸 ${t('{debtor} owes {creditor}:', { debtor: settlement.diff > 0 ? settlement.n1 : settlement.n0, creditor: settlement.diff > 0 ? settlement.n0 : settlement.n1 })} ${sym}${Math.abs(settlement.diff).toLocaleString('en-IN')}`)
      : ''
    const summary = [
      `${activeCompany?.emoji || '💼'} *${activeCompany?.name || t('Company')} — ${t(selectedPayee ? 'Payee statement' : 'Expense Report')}*`,
      selectedPayee ? `${t('Payee')}: ${selectedPayee}` : '',
      `${t('Period')}: ${periodLabel}`,
      `${t(selectedPayee ? 'Approved expenses' : 'Total Spend')}: *${sym}${total.toLocaleString('en-IN')}* (${src.length} ${t('entries')})`,
      pendingExpenseTotal > 0 ? `${t('Pending expenses (not included above)')}: ${sym}${pendingExpenseTotal.toLocaleString('en-IN')}` : '',
      vendorTransactions.length
        ? `${t('Vendor ledger credits')}: ${sym}${vendorCredits.toLocaleString('en-IN')}\n${t('Vendor ledger payments')}: ${sym}${vendorPayments.toLocaleString('en-IN')}`
        : '',
      topCats ? `\n*${t('Top Categories')}*\n${topCats}` : '',
      settleText,
    ].filter(Boolean).join('\n')

    const mode = await shareWhatsAppText(summary, { title: `${activeCompany?.name || t('Company')} ${periodLabel}` })
    if (mode === 'copied') toast(t('📋 Summary copied to clipboard'))
    else if (mode === 'unavailable') toast(t('Share not available on this device'), 'err')
  }

  return (
    <div className={s.panel}>

      {/* Hero */}
      <div className={s.hero}>
        <div className={s.heroIcon}>🔗</div>
        <div className={s.heroTitle}>{t("Share Report")}</div>
        <div className={s.heroSub}>{t("Generate a clean HTML report you can email, print or share")}</div>
      </div>

      {/* Period selector */}
      <div className={s.section}>
        <div className={s.sectionLbl}>{t("Report Period")}</div>
        <div className={s.pillRow}>
          {PERIODS.map(p => (
            <button
              key={p.v}
              className={s.pill + (period===p.v ? ' '+s.pillActive : '')}
              onClick={() => setPeriod(p.v)}
            >{t(p.l)}</button>
          ))}
        </div>
      </div>

      <div className={s.statementFilters}>
        <label className={s.filterField}>
          <span>{t('Individual payee / vendor')}</span>
          <select value={selectedPayee} onChange={event => setSelectedPayee(event.target.value)}>
            <option value="">{t('All payees')}</option>
            {payees.map(name => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
        {period === 'custom' && (
          <div className={s.dateFields}>
            <label className={s.filterField}>
              <span>{t('From date')}</span>
              <input type="date" value={dateFrom} onChange={event => setDateFrom(event.target.value)} />
            </label>
            <label className={s.filterField}>
              <span>{t('To date')}</span>
              <input type="date" value={dateTo} onChange={event => setDateTo(event.target.value)} />
            </label>
          </div>
        )}
        {invalidDateRange && <p className={s.rangeError}>{t('Start date must be on or before end date')}</p>}
        {selectedPayee && vendorsLoading && <p className={s.filterHint}>{t('Loading vendor transactions…')}</p>}
      </div>

      {/* Stats preview */}
      <div className={s.previewKpis}>
        <div className={s.pk}><div className={s.pkVal}>{fmt(total,sym)}</div><div className={s.pkLbl}>{t(selectedPayee ? 'Approved expenses' : 'Total')}</div></div>
        <div className={s.pk}><div className={s.pkVal}>{selectedPayee ? statementTransactions.length : src.length}</div><div className={s.pkLbl}>{t("Entries")}</div></div>
        <div className={s.pk}><div className={s.pkVal}>{byCat.length}</div><div className={s.pkLbl}>{t("Categories")}</div></div>
      </div>
      {selectedPayee && (pendingExpenseTotal > 0 || vendorTransactions.length > 0) && (
        <div className={s.statementBreakdown}>
          {pendingExpenseTotal > 0 && <span>{t('Pending')}: {fmt(pendingExpenseTotal, sym)}</span>}
          {vendorTransactions.length > 0 && (
            <span>{t('Vendor ledger')}: {t('Credits')} {fmt(vendorCredits, sym)} · {t('Payments')} {fmt(vendorPayments, sym)}</span>
          )}
        </div>
      )}

      {/* Include sections */}
      <div className={s.section}>
        <div className={s.sectionLbl}>{t("Include in Report")}</div>
        <div className={s.toggleList}>
          {[
            { key:'cats',    label:'Category breakdown',  state:inclCats,    set:setInclCats },
            { key:'people',  label:'Top payees list',     state:inclPeople,  set:setInclPeople },
            { key:'settle',  label:'Settlement summary',  state:inclSettle,  set:setInclSettle },
            { key:'list',    label:'Full entry list',     state:inclList,    set:setInclList },
          ].map(opt => (
            <div key={opt.key} className={s.toggleRow} onClick={() => opt.set(v=>!v)}>
              <div className={s.toggleLabel}>{t(opt.label)}</div>
              <div className={s.toggle + (opt.state ? ' '+s.toggleOn : '')}>
                <div className={s.toggleThumb} />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Top categories preview */}
      {byCat.length > 0 && (
        <div className="card" style={{ margin:'0 14px 12px' }}>
          <div className="card-hdr">{t("Preview —")}{' '}{periodLabel}</div>
          <div style={{ padding:'8px 0' }}>
            {byCat.slice(0,5).map(([name,amt]) => {
              const info = getCatInfo(name, customCats)
              const pct  = total > 0 ? Math.round(amt/total*100) : 0
              return (
                <div key={name} style={{ display:'flex', alignItems:'center', gap:10, padding:'8px 16px' }}>
                  <span style={{ fontSize:18 }}>{info.e}</span>
                  <div style={{ flex:1, fontSize:13, fontWeight:600 }}>{name}</div>
                  <div style={{ fontSize:12, fontWeight:700, color:'var(--txt3)', marginRight:6 }}>{pct}%</div>
                  <div style={{ fontWeight:800, fontSize:13 }}>{fmt(amt,sym)}</div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Generate button */}
      {(selectedPayee ? statementTransactions.length : src.length) === 0 ? (
        invalidDateRange ? null : (
          <div className="empty-state">
            <div className="icon">📊</div>
            <p>{t('No entries for {period}', { period: periodLabel })}</p>
          </div>
        )
      ) : (
        <div className={s.actions}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button type="button" className="btn-amber" onClick={generateHTML} disabled={generating || invalidDateRange || (selectedPayee && vendorsLoading)}>
              {generating ? t('Generating…') : t('📤 Share / Download Report ({count})', { count: selectedPayee ? statementTransactions.length : src.length })}
            </button>
            <button type="button" className="btn-sm" onClick={printReport} disabled={invalidDateRange || (selectedPayee && vendorsLoading)}>
              {t('🖨️ Print / Save PDF')}
            </button>
            <button type="button" className="btn-sm" onClick={shareWhatsAppSummary} disabled={invalidDateRange || (selectedPayee && vendorsLoading)}>
              {t('💬 WhatsApp Summary')}
            </button>
            <button type="button" className="btn-sm" onClick={exportCSV} disabled={invalidDateRange || (selectedPayee && vendorsLoading)}>
              {t('⬇ Export CSV')}
            </button>
          </div>
          <div className={s.hint}>{t("Shares via iOS Share Sheet, prints cleanly to PDF, or downloads as an HTML report.")}</div>
        </div>
      )}
    </div>
  )
}
