import { useI18n } from '../hooks/useI18n'
import { useState, useMemo, useEffect } from 'react'
import { useStore, usePersistedStore } from '../store'
import { useToast } from '../components/Toast'
import { useIncome } from '../hooks/useIncome'
import { useGST } from '../hooks/useGST'
import { useProjectOptions } from '../hooks/useProjectOptions'
import { readLocalSlice, syncWorkspaceSlice } from '../lib/companySync'
import { printHtmlDocument, shareHtmlDocument } from '../lib/shareUtils'
import s from './Invoice.module.css'

// ── Constants ───────────────────────────────────────────────

const BILL_TYPES = [
  { v: 'ra',        l: 'RA Bill',     icon: '🏗️' },
  { v: 'invoice',   l: 'Tax Invoice', icon: '📄' },
  { v: 'proforma',  l: 'Proforma',    icon: '📋' },
]

const GST_RATES = [
  { v: 0,  l: 'No GST' },
  { v: 5,  l: 'GST 5%' },
  { v: 12, l: 'GST 12%' },
  { v: 18, l: 'GST 18%' },
  { v: 28, l: 'GST 28%' },
]

const UNITS = ['Sqm', 'Sqft', 'Rmt', 'Cum', 'MT', 'Nos', 'Bags', 'Loads', 'Days', 'LS']

// ── Helpers ─────────────────────────────────────────────────

const loadMeta = id => readLocalSlice(id, 'invoices', {})
const saveMeta = (id, data, syncOpts) => syncWorkspaceSlice(id, 'invoices', data, syncOpts)
const loadInvoices = id => {
  const meta = loadMeta(id)
  return Array.isArray(meta.invoices) ? meta.invoices : []
}

const todayISO = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
}

const fmtDate = iso => {
  const [y, m, d] = iso.split('-')
  return `${d}/${m}/${y}`
}

const emptyRow = () => ({
  id:   crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random()),
  desc: '',
  unit: 'Sqm',
  qty:  '',
  rate: '',
  amt:  0,
})

const toWords = (n, t) => {
  if (!n || n === 0) return t('Zero')
  const ones  = ['','One','Two','Three','Four','Five','Six','Seven','Eight','Nine','Ten',
                  'Eleven','Twelve','Thirteen','Fourteen','Fifteen','Sixteen','Seventeen','Eighteen','Nineteen'].map(word => word ? t(word) : word)
  const tens  = ['','','Twenty','Thirty','Forty','Fifty','Sixty','Seventy','Eighty','Ninety'].map(word => word ? t(word) : word)
  const c = num => {
    if (num < 20)    return ones[num]
    if (num < 100)   return tens[Math.floor(num/10)] + (num%10 ? ' '+ones[num%10] : '')
    if (num < 1000)  return ones[Math.floor(num/100)] + ' ' + t('Hundred') + (num%100 ? ' '+c(num%100) : '')
    if (num < 1e5)   return c(Math.floor(num/1000)) + ' ' + t('Thousand') + (num%1000 ? ' '+c(num%1000) : '')
    if (num < 1e7)   return c(Math.floor(num/1e5)) + ' ' + t('Lakh') + (num%1e5 ? ' '+c(num%1e5) : '')
    return c(Math.floor(num/1e7)) + ' ' + t('Crore') + (num%1e7 ? ' '+c(num%1e7) : '')
  }
  const int  = Math.floor(n)
  const paise = Math.round((n - int) * 100)
  return t('Rupees') + ' ' + c(int) + (paise > 0 ? ` ${t('and')} ${c(paise)} ${t('Paise')}` : '') + ' ' + t('Only')
}

// ── Component ───────────────────────────────────────────────

export default function Invoice() {
  const { t } = useI18n()
  const toast = useToast()
  const { user, isDemo } = useStore()
  const { activeCompany, activeProjectId } = usePersistedStore()
  const { save: saveIncome } = useIncome()
  const { save: saveGst } = useGST()
  const { projects } = useProjectOptions()

  const [meta, setMeta] = useState(() => loadMeta(activeCompany?.id))
  useEffect(() => {
    const cid = activeCompany?.id
    setMeta(loadMeta(cid))
    const onSync = event => {
      if (event.detail?.companyId === cid && event.detail.namespaces?.includes('invoices')) {
        setMeta(loadMeta(cid))
      }
    }
    window.addEventListener('wb-workspace-sync', onSync)
    return () => window.removeEventListener('wb-workspace-sync', onSync)
  }, [activeCompany?.id])
  const lastNum = meta.lastBillNo || 0
  const nextNum = String(lastNum + 1).padStart(3, '0')
  const sym     = activeCompany?.currency === 'USD' ? '$' : activeCompany?.currency === 'EUR' ? '€' : '₹'

  const coName  = activeCompany?.name  || t('Your Company')
  const coEmoji = activeCompany?.emoji || '🏗️'

  // ─ form state ─
  const [billType,   setBillType]   = useState('ra')
  const [billNo,     setBillNo]     = useState(`RA-${nextNum}`)
  const [billDate,   setBillDate]   = useState(todayISO())
  const [dueDate,    setDueDate]    = useState(() => {
    const d = new Date()
    d.setDate(d.getDate() + 15)
    return d.toISOString().slice(0,10)
  })
  const [paidAmount, setPaidAmount] = useState('')

  const [clientName, setClientName] = useState('')
  const [clientAddr, setClientAddr] = useState('')
  const [clientGST,  setClientGST]  = useState('')
  const [clientMob,  setClientMob]  = useState('')

  const [projName,   setProjName]   = useState('')
  const [projAddr,   setProjAddr]   = useState('')
  const [workOrder,  setWorkOrder]  = useState('')

  const [rows,       setRows]       = useState([emptyRow(), emptyRow(), emptyRow()])

  const [gstRate,    setGstRate]    = useState(18)
  const [gstType,    setGstType]    = useState('cgst')   // 'cgst' or 'igst'

  const [showBank,   setShowBank]   = useState(false)
  const [bankName,   setBankName]   = useState('')
  const [accNo,      setAccNo]      = useState('')
  const [ifsc,       setIfsc]       = useState('')
  const [branch,     setBranch]     = useState('')

  const [notes,      setNotes]      = useState(() => t('Payment due within 15 days of receipt of bill.'))
  const [selectedProjectId, setSelectedProjectId] = useState(activeProjectId || '')
  const [postToIncome, setPostToIncome] = useState(false)
  const [postToGst, setPostToGst] = useState(false)
  const [generating, setGenerating] = useState(false)

  // ─ row helpers ─
  const updateRow = (id, field, val) =>
    setRows(rs => rs.map(r => {
      if (r.id !== id) return r
      const u = { ...r, [field]: val }
      u.amt = (parseFloat(u.qty) || 0) * (parseFloat(u.rate) || 0)
      return u
    }))

  const addRow = () => setRows(rs => [...rs, emptyRow()])
  const delRow = id => setRows(rs => rs.filter(r => r.id !== id))

  // ─ totals ─
  const subtotal = rows.reduce((s, r) => s + r.amt, 0)
  const gstAmt   = gstRate > 0 ? +(subtotal * gstRate / 100).toFixed(2) : 0
  const total    = +(subtotal + gstAmt).toFixed(2)

  const gstLines = gstRate > 0
    ? gstType === 'cgst'
      ? [{ l: `CGST @ ${gstRate/2}%`, a: gstAmt/2 }, { l: `SGST @ ${gstRate/2}%`, a: gstAmt/2 }]
      : [{ l: `IGST @ ${gstRate}%`,   a: gstAmt }]
    : []

  const billLabel = t(BILL_TYPES.find(type => type.v === billType)?.l || 'Invoice')
  const canGenerate = clientName.trim() && rows.some(r => r.desc.trim() && r.amt > 0)

  // ─ HTML template ─
  const buildHtml = () => {
    const inr = (n, dec = 2) => sym + n.toLocaleString('en-IN', { minimumFractionDigits: dec, maximumFractionDigits: dec })

    const itemRows = rows.map((r, i) => `
      <tr>
        <td class="ctr">${i + 1}</td>
        <td>${r.desc || '—'}</td>
        <td class="ctr">${r.unit}</td>
        <td class="rgt">${r.qty || '—'}</td>
        <td class="rgt">${r.rate ? inr(+r.rate, 0) : '—'}</td>
        <td class="rgt bold">${r.amt > 0 ? inr(r.amt) : '—'}</td>
      </tr>`).join('')

    const gstRows = gstLines.map(g => `
      <tr class="sub-row">
        <td colspan="5" class="rgt sub-lbl">${g.l}</td>
        <td class="rgt">${inr(g.a)}</td>
      </tr>`).join('')

    const bankBlock = (showBank && bankName) ? `
      <div class="sect">
        <div class="sect-ttl">${t('Bank Details')}</div>
        <table class="bank-t">
          <tr><td class="bl">${t('Bank Name')}</td><td>${bankName}</td></tr>
          <tr><td class="bl">${t('Account No.')}</td><td><strong>${accNo}</strong></td></tr>
          <tr><td class="bl">${t('IFSC Code')}</td><td><strong>${ifsc}</strong></td></tr>
          ${branch ? `<tr><td class="bl">${t('Branch')}</td><td>${branch}</td></tr>` : ''}
        </table>
      </div>` : ''

    const notesBlock = notes ? `
      <div class="sect">
        <div class="sect-ttl">${t('Terms & Conditions')}</div>
        <div class="notes-box">${notes.replace(/\n/g, '<br>')}</div>
      </div>` : ''

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${billLabel} ${billNo} · ${coName}</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:'Segoe UI',-apple-system,Arial,sans-serif;background:#fff;color:#1a1a1a;font-size:13.5px;line-height:1.55}
.page{max-width:800px;margin:0 auto;padding:36px 44px}

/* ── Header ── */
.hdr{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #3a6652;padding-bottom:20px;margin-bottom:22px}
.co-name{font-size:26px;font-weight:800;color:#2b5b45;letter-spacing:-.5px}
.co-sub{font-size:11.5px;color:#6b7280;margin-top:3px}
.bill-label{font-size:20px;font-weight:900;text-transform:uppercase;letter-spacing:1.5px;color:#1a1a1a;text-align:right}
.bill-meta{font-size:12px;color:#555;margin-top:5px;text-align:right;line-height:1.7}
.bill-meta strong{color:#1a1a1a}

/* ── Parties ── */
.parties{display:grid;grid-template-columns:1fr 1fr;gap:20px;margin-bottom:18px}
.pty{background:#f8faf9;border:1px solid #e0e7e4;border-radius:8px;padding:14px 16px}
.pty-lbl{font-size:9.5px;font-weight:900;text-transform:uppercase;letter-spacing:.9px;color:#3a6652;margin-bottom:7px}
.pty-name{font-size:15px;font-weight:800;color:#1a1a1a}
.pty-addr{font-size:12px;color:#4b5563;margin-top:4px;line-height:1.6}
.pty-gst{font-size:11px;color:#777;margin-top:6px;font-family:monospace}

/* ── Work order ── */
.wo{background:#fffbeb;border:1px solid #f5c842;border-radius:6px;padding:8px 14px;font-size:12px;color:#854f0b;margin-bottom:16px}
.wo strong{font-weight:700}

/* ── Items table ── */
.items-wrap{border:1px solid #e0e7e4;border-radius:10px;overflow:hidden;margin-bottom:0}
table{width:100%;border-collapse:collapse;font-size:13px}
thead tr{background:#3a6652;color:#fff}
th{padding:10px 13px;font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.5px}
td{padding:10px 13px;border-bottom:1px solid #f0f4f2;vertical-align:middle}
tbody tr:nth-child(even){background:#f8faf9}
tbody tr:last-child td{border-bottom:none}
tfoot tr:first-child td{border-top:2px solid #e0e7e4}
.ctr{text-align:center}
.rgt{text-align:right}
.bold{font-weight:700}

/* ── Subtotal / totals ── */
.sub-row td{background:#fafafa;font-size:12.5px;color:#4b5563;padding:7px 13px}
.sub-lbl{color:#4b5563;font-size:12.5px}
.tot-row td{padding:11px 13px;font-size:15px;font-weight:900;background:#2b5b45;color:#fff}
.subtot-row td{padding:9px 13px;font-weight:700;background:#edf5f1;color:#1a1a1a}

/* ── Words box ── */
.words{background:#f0fdf4;border:1px solid #86efac;border-radius:7px;padding:11px 15px;font-size:12.5px;color:#065f46;margin:14px 0}
.words strong{font-weight:800}

/* ── Sections ── */
.sect{margin-bottom:16px}
.sect-ttl{font-size:10px;font-weight:900;text-transform:uppercase;letter-spacing:.8px;color:#3a6652;margin-bottom:8px;border-bottom:1px solid #e0e7e4;padding-bottom:4px}
.bank-t{width:auto;font-size:12.5px}
.bank-t td{padding:4px 10px;border:none}
.bl{font-weight:700;color:#6b7280;width:130px}
.notes-box{background:#fffbeb;border-left:3px solid #f5c842;padding:10px 14px;font-size:12.5px;color:#6b280b;border-radius:0 6px 6px 0;line-height:1.6}

/* ── Signatures ── */
.sigs{display:grid;grid-template-columns:1fr 1fr;gap:32px;margin-top:36px}
.sig-block{text-align:center}
.sig-space{height:52px}
.sig-line{border-top:1.5px solid #9ca3af;padding-top:7px;font-size:11px;font-weight:700;color:#4b5563;text-transform:uppercase;letter-spacing:.5px;line-height:1.6}

/* ── Footer ── */
.footer{text-align:center;font-size:10.5px;color:#9ca3af;margin-top:24px;border-top:1px solid #f0f4f2;padding-top:12px}

@media print{
  body{padding:0}
  .page{padding:18px 22px}
  @page{margin:8mm;size:A4}
}
</style>
</head>
<body>
<div class="page">

<div class="hdr">
  <div>
    <div class="co-name">${coEmoji} ${coName}</div>
    <div class="co-sub">${t('Construction Management · Powered by WorkBills')}</div>
  </div>
  <div>
    <div class="bill-label">${billLabel}</div>
    <div class="bill-meta">
      ${t('Bill No:')} <strong>${billNo}</strong><br>
      ${t('Date:')} <strong>${fmtDate(billDate)}</strong>
    </div>
  </div>
</div>

<div class="parties">
  <div class="pty">
    <div class="pty-lbl">${t('Bill To (Client)')}</div>
    <div class="pty-name">${clientName || '—'}</div>
    ${clientAddr ? `<div class="pty-addr">${clientAddr.replace(/\n/g, '<br>')}</div>` : ''}
    ${clientGST  ? `<div class="pty-gst">${t('GSTIN:')} ${clientGST}</div>` : ''}
    ${clientMob  ? `<div class="pty-addr" style="margin-top:5px">📞 ${clientMob}</div>` : ''}
  </div>
  <div class="pty">
    <div class="pty-lbl">${t('Project / Site')}</div>
    <div class="pty-name">${projName || '—'}</div>
    ${projAddr ? `<div class="pty-addr">${projAddr.replace(/\n/g, '<br>')}</div>` : ''}
  </div>
</div>

${workOrder ? `<div class="wo">${t('Work Order / Contract Ref:')} <strong>${workOrder}</strong></div>` : ''}

<div class="items-wrap">
<table>
  <thead>
    <tr>
      <th class="ctr" style="width:42px">${t('Sl.')}</th>
      <th>${t('Description of Work')}</th>
      <th class="ctr" style="width:62px">${t('Unit')}</th>
      <th class="rgt" style="width:72px">${t('Qty')}</th>
      <th class="rgt" style="width:96px">${t('Rate')} (${sym})</th>
      <th class="rgt" style="width:112px">${t('Amount')} (${sym})</th>
    </tr>
  </thead>
  <tbody>${itemRows}</tbody>
  <tfoot>
    <tr class="subtot-row">
      <td colspan="5" class="rgt">${t('Subtotal')}</td>
      <td class="rgt">${inr(subtotal)}</td>
    </tr>
    ${gstRows}
    <tr class="tot-row">
      <td colspan="5" class="rgt">${t('GRAND TOTAL')}</td>
      <td class="rgt">${inr(total)}</td>
    </tr>
  </tfoot>
</table>
</div>

<div class="words"><strong>${t('Amount in Words:')}</strong> ${toWords(Math.round(total), t)}</div>

${bankBlock}
${notesBlock}

<div class="sigs">
  <div class="sig-block"><div class="sig-space"></div><div class="sig-line">${t('Authorised Signatory')}<br>${coName}</div></div>
  <div class="sig-block"><div class="sig-space"></div><div class="sig-line">${t('Client Signature & Stamp')}<br>${clientName || t('Client')}</div></div>
</div>

<div class="footer">${t('Generated by WorkBills · workbills.netlify.app')} · ${new Date().toLocaleDateString('en-IN', { day:'numeric', month:'long', year:'numeric' })}</div>
</div>
</body>
</html>`
  }

  const persistInvoiceAndSync = async () => {
    const num = parseInt(billNo.replace(/\D/g, '')) || lastNum + 1
    const invoices = loadInvoices(activeCompany?.id)
    const record = {
      id: crypto.randomUUID ? crypto.randomUUID() : `${num}-${Date.now()}`,
      billNo, billType, billDate, dueDate,
      clientName, total, paidAmount: parseFloat(paidAmount) || 0,
      status: (parseFloat(paidAmount) || 0) >= total ? 'paid' : 'pending',
    }
    const nextMeta = { lastBillNo: num, invoices:[record, ...invoices].slice(0,100) }
    setMeta(nextMeta)
    saveMeta(activeCompany?.id, nextMeta, { userId: user?.id, isDemo })

    if (!isDemo && postToIncome) {
      try {
        await saveIncome({
          date: billDate,
          client: clientName,
          description: `${billLabel} ${billNo}`,
          amount: total,
          income_type: billType === 'ra' ? 'ra_bill' : billType === 'invoice' ? 'final_bill' : 'advance',
          project_id: selectedProjectId || null,
          status: (parseFloat(paidAmount) || 0) >= total ? 'received' : (parseFloat(paidAmount) || 0) > 0 ? 'partial' : 'pending',
          pay_mode: 'NEFT',
          notes,
          bill_no: billNo,
        })
      } catch (err) {
        toast(t('Income sync skipped: {error}', { error: err?.message || t('error') }))
      }
    }

    if (!isDemo && postToGst && gstRate > 0) {
      try {
        await saveGst({
          entry_type: 'output_ra',
          txn_date: fmtDate(billDate),
          party_name: clientName.trim(),
          vendor_gstin: clientGST.trim() || null,
          description: `${billLabel} ${billNo}`,
          total_amount: total,
          base_amount: +subtotal.toFixed(2),
          gst_rate: gstRate,
          gst_amount: gstAmt,
          cgst: gstType === 'cgst' ? +(gstAmt / 2).toFixed(2) : 0,
          sgst: gstType === 'cgst' ? +(gstAmt / 2).toFixed(2) : 0,
          igst: gstType === 'igst' ? gstAmt : 0,
          supply_type: gstType === 'cgst' ? 'intra' : 'inter',
          itc_eligible: false,
        })
      } catch (err) {
        toast(t('GST sync skipped: {error}', { error: err?.message || t('error') }))
      }
    }
  }

  const generateHTML = async () => {
    setGenerating(true)
    const html = buildHtml()
    await persistInvoiceAndSync()
    const outcome = await shareHtmlDocument({
      title: `${billLabel} ${billNo} · ${coName}`,
      text: `${billLabel} ${billNo} — ${sym}${total.toLocaleString('en-IN')}`,
      html,
      filename: `${billNo}-${coName.replace(/\s+/g, '-').toLowerCase()}.html`,
    })
    if (outcome === 'downloaded') {
      toast(t('📄 Invoice downloaded — open in browser, then Print → Save as PDF'))
    } else if (outcome === 'shared') {
      toast(t('✓ Invoice shared'))
    }
    setGenerating(false)
  }

  const printInvoice = async () => {
    setGenerating(true)
    const html = buildHtml()
    await persistInvoiceAndSync()
    if (!printHtmlDocument(html)) {
      toast(t('Allow pop-ups to print or save as PDF'))
    }
    setGenerating(false)
  }

  // ─ render ─
  return (
    <div className={s.panel}>

      {/* ── Hero ── */}
      <div className={s.hero}>
        <div className={s.heroIcon}>📄</div>
        <div className={s.heroTitle}>{t("Client Invoice")}</div>
        <div className={s.heroSub}>{t("Generate RA Bills, Tax Invoices & Proforma PDFs")}</div>
      </div>

      {/* ── Bill type ── */}
      <div className={s.section}>
        <div className={s.sectionLbl}>{t("Bill Type")}</div>
        <div className={s.pillRow}>
          {BILL_TYPES.map(bill => (
            <button
              key={bill.v}
              className={s.pill + (billType === bill.v ? ' ' + s.pillActive : '')}
              onClick={() => {
                setBillType(bill.v)
                const prefix = bill.v === 'ra' ? 'RA' : bill.v === 'invoice' ? 'INV' : 'PF'
                setBillNo(`${prefix}-${String(lastNum + 1).padStart(3, '0')}`)
              }}
            >
              {bill.icon} {t(bill.l)}
            </button>
          ))}
        </div>
      </div>

      {/* ── Bill no + date ── */}
      <div className={s.section}>
        <div className={s.row2} style={{ padding: '0 14px 12px' }}>
          <div className={s.fieldGroup}>
            <div className={s.fieldLbl}>{t("Bill Number")}</div>
            <input className="inp" value={billNo} onChange={e => setBillNo(e.target.value)} placeholder={t("RA-001")} />
          </div>
          <div className={s.fieldGroup}>
            <div className={s.fieldLbl}>{t("Date")}</div>
            <input className="inp" type="date" value={billDate} onChange={e => setBillDate(e.target.value)} />
          </div>
          <div className={s.fieldGroup}>
            <div className={s.fieldLbl}>{t("Due Date")}</div>
            <input className="inp" type="date" value={dueDate} onChange={e => setDueDate(e.target.value)} />
          </div>
          <div className={s.fieldGroup}>
            <div className={s.fieldLbl}>{t("Paid so far (")}{sym})</div>
            <input className="inp" type="number" value={paidAmount} onChange={e => setPaidAmount(e.target.value)} placeholder={t("0")} />
          </div>
        </div>
      </div>

      {loadInvoices(activeCompany?.id).length > 0 && (
        <div className={s.section}>
          <div className={s.sectionLbl}>{t("Payment Tracker")}</div>
          <div style={{ padding:'0 14px 12px', display:'grid', gap:8 }}>
            {loadInvoices(activeCompany?.id).slice(0,5).map(inv => {
              const balance = Math.max((inv.total || 0) - (inv.paidAmount || 0), 0)
              const overdue = inv.status !== 'paid' && inv.dueDate && inv.dueDate < todayISO()
              return (
                <div key={inv.id} className="card" style={{ display:'flex', justifyContent:'space-between', gap:8, padding:10 }}>
                  <div style={{ minWidth:0, flex:1 }}><strong>{inv.billNo}</strong><div style={{fontSize:11,color:'var(--txt3)',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{inv.clientName}{' '}{t("· due")}{' '}{inv.dueDate}</div></div>
                  <div style={{textAlign:'right',flexShrink:0}}>
                    <div style={{fontWeight:800,color:overdue?'#b91c1c':'var(--txt)'}}>{sym}{balance.toLocaleString('en-IN')}</div>
                    <div style={{fontSize:10,color:overdue?'#b91c1c':'var(--txt3)'}}>{inv.status === 'paid' ? t('PAID') : overdue ? t('OVERDUE') : t('PENDING')}</div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* ── Client details ── */}
      <div className={s.section}>
        <div className={s.sectionLbl}>{t("Client / Party Details")}</div>
        <div className={s.inCard}>
          <input
            className="inp"
            value={clientName}
            onChange={e => setClientName(e.target.value)}
            placeholder={t("Client or Party Name *")}
          />
          <textarea
            className={s.ta}
            value={clientAddr}
            onChange={e => setClientAddr(e.target.value)}
            placeholder={t("Address")}
            rows={2}
          />
          <div className={s.row2}>
            <input className="inp" value={clientGST} onChange={e => setClientGST(e.target.value)} placeholder={t("GSTIN (optional)")} />
            <input className="inp" value={clientMob} onChange={e => setClientMob(e.target.value)} placeholder={t("Mobile No.")} />
          </div>
        </div>
      </div>

      {/* ── Project / site ── */}
      <div className={s.section}>
        <div className={s.sectionLbl}>{t("Project / Site")}</div>
        <div className={s.inCard}>
          {projects.length > 0 && (
            <select
              className="inp"
              value={selectedProjectId}
              onChange={e => {
                setSelectedProjectId(e.target.value)
                const matched = projects.find(p => String(p.id) === String(e.target.value))
                if (matched && !projName) setProjName(matched.name)
                if (matched?.site && !projAddr) setProjAddr(matched.site)
              }}
            >
              <option value="">{t('Link project (optional)')}</option>
              {projects.map(p => (
                <option key={p.id} value={p.id}>{p.emoji || '📁'} {p.name}</option>
              ))}
            </select>
          )}
          <input className="inp" value={projName} onChange={e => setProjName(e.target.value)} placeholder={t("Project or Site Name")} />
          <textarea
            className={s.ta}
            value={projAddr}
            onChange={e => setProjAddr(e.target.value)}
            placeholder={t("Site Address")}
            rows={2}
          />
          <input className="inp" value={workOrder} onChange={e => setWorkOrder(e.target.value)} placeholder={t("Work Order / Contract Ref (optional)")} />
        </div>
      </div>

      {/* ── Line items ── */}
      <div className={s.section}>
        <div className={s.sectionLblRow}>
          <div className={s.sectionLbl} style={{ padding: 0 }}>{t("Line Items")}</div>
          <button className={s.addRowBtn} onClick={addRow}>{t("＋ Add Row")}</button>
        </div>

        {/* Desktop column header */}
        <div className={s.tableHdr}>
          <span className={s.colSl}>#</span>
          <span className={s.colDesc}>{t("Description of Work")}</span>
          <span className={s.colUnit}>{t("Unit")}</span>
          <span className={s.colNum}>{t("Qty")}</span>
          <span className={s.colNum}>{t("Rate ₹")}</span>
          <span className={s.colAmt}>{t("Amount")}</span>
        </div>

        {rows.map((r, i) => (
          <div key={r.id} className={s.tableRow}>
            <span className={s.colSl}>{i + 1}</span>

            <input
              className={'inp ' + s.descInp}
              value={r.desc}
              onChange={e => updateRow(r.id, 'desc', e.target.value)}
              placeholder={t("Work description")}
            />

            <select
              className={s.unitSel}
              value={r.unit}
              onChange={e => updateRow(r.id, 'unit', e.target.value)}
            >
              {UNITS.map(u => <option key={u}>{u}</option>)}
            </select>

            <input
              className={'inp ' + s.numInp}
              value={r.qty}
              onChange={e => updateRow(r.id, 'qty', e.target.value)}
              placeholder={t("0")}
              type="number"
              min="0"
              inputMode="decimal"
            />

            <input
              className={'inp ' + s.numInp}
              value={r.rate}
              onChange={e => updateRow(r.id, 'rate', e.target.value)}
              placeholder={t("0")}
              type="number"
              min="0"
              inputMode="decimal"
            />

            <div className={s.amtCell}>
              {r.amt > 0
                ? <span className={s.amtVal}>{sym}{r.amt.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                : <span className={s.amtDash}>—</span>}
            </div>

            {rows.length > 1 && (
              <button className={s.delBtn} onClick={() => delRow(r.id)} title={t("Remove row")}>✕</button>
            )}
          </div>
        ))}

        {/* Subtotal strip */}
        {subtotal > 0 && (
          <div className={s.subtotalStrip}>
            <span className={s.subtotalLbl}>{t("Subtotal")}</span>
            <span className={s.subtotalAmt}>{sym}{subtotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
          </div>
        )}
      </div>

      {/* ── GST ── */}
      <div className={s.section}>
        <div className={s.sectionLbl}>{t("GST")}</div>
        <div className={s.pillRow}>
          {GST_RATES.map(g => (
            <button
              key={g.v}
              className={s.pill + (gstRate === g.v ? ' ' + s.pillActive : '')}
              onClick={() => setGstRate(g.v)}
            >{t(g.l)}</button>
          ))}
        </div>

        {gstRate > 0 && (
          <div className={s.gstTypeRow}>
            <button
              className={s.gstBtn + (gstType === 'cgst' ? ' ' + s.gstBtnOn : '')}
              onClick={() => setGstType('cgst')}
            >{t("CGST + SGST (intra-state)")}</button>
            <button
              className={s.gstBtn + (gstType === 'igst' ? ' ' + s.gstBtnOn : '')}
              onClick={() => setGstType('igst')}
            >{t("IGST (inter-state)")}</button>
          </div>
        )}

        {gstRate > 0 && subtotal > 0 && (
          <div className={s.gstBreakdown}>
            {gstLines.map(g => (
              <div key={g.l} className={s.gstRow}>
                <span className={s.gstLbl}>{g.l}</span>
                <span className={s.gstAmt}>{sym}{g.a.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ── Bank details ── */}
      <div className={s.section}>
        <div className={s.toggleRow} onClick={() => setShowBank(v => !v)}>
          <div className={s.toggleLabel}>{t("Include bank details in invoice")}</div>
          <div className={s.toggle + (showBank ? ' ' + s.toggleOn : '')}>
            <div className={s.toggleThumb} />
          </div>
        </div>
        {showBank && (
          <div className={s.inCard} style={{ marginTop: 0, borderTopLeftRadius: 0, borderTopRightRadius: 0, borderTop: 'none' }}>
            <div className={s.row2}>
              <input className="inp" value={bankName} onChange={e => setBankName(e.target.value)} placeholder={t("Bank Name (e.g. SBI)")} />
              <input className="inp" value={accNo}    onChange={e => setAccNo(e.target.value)}    placeholder={t("Account Number")} />
            </div>
            <div className={s.row2}>
              <input className="inp" value={ifsc}   onChange={e => setIfsc(e.target.value)}   placeholder={t("IFSC Code")} />
              <input className="inp" value={branch} onChange={e => setBranch(e.target.value)} placeholder={t("Branch (optional)")} />
            </div>
          </div>
        )}
      </div>

      {/* ── Terms / notes ── */}
      <div className={s.section}>
        <div className={s.sectionLbl}>{t("Terms & Notes")}</div>
        <div style={{ padding: '0 14px 12px' }}>
          <textarea
            className={s.ta}
            value={notes}
            onChange={e => setNotes(e.target.value)}
            rows={2}
            placeholder={t("Payment terms, special instructions…")}
          />
        </div>
      </div>

      {/* ── Grand total card ── */}
      {total > 0 && (
        <div className={s.totalCard}>
          <div className={s.totalRow}>
            <span>{t("Subtotal")}</span>
            <span>{sym}{subtotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
          </div>
          {gstLines.map(g => (
            <div key={g.l} className={s.totalRow}>
              <span>{g.l}</span>
              <span>{sym}{g.a.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
            </div>
          ))}
          <div className={s.totalFinal}>
            <span>{t("Grand Total")}</span>
            <span>{sym}{total.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
          </div>
          <div className={s.wordsLine}>{toWords(Math.round(total), t)}</div>
        </div>
      )}

      {/* ── Actions ── */}
      <div className={s.actions}>
        {!isDemo && (
          <div className={s.inCard} style={{ margin: '0 0 10px', gap: 8 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
              <input type="checkbox" checked={postToIncome} onChange={e => setPostToIncome(e.target.checked)} />
              <span>💰 {t('Also post to Income Ledger')}</span>
            </label>
            {gstRate > 0 && (
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
                <input type="checkbox" checked={postToGst} onChange={e => setPostToGst(e.target.checked)} />
                <span>🧾 {t('Also log Output GST in GST Ledger')}</span>
              </label>
            )}
          </div>
        )}
        {!canGenerate && (
          <div className={s.hint}>{t("Fill in client name and at least one line item (with qty + rate) to generate.")}</div>
        )}
        <button
          className="btn-amber"
          onClick={generateHTML}
          disabled={!canGenerate || generating}
        >
          {generating ? t('Generating…') : t('📄 Share / Download {bill} ({number})', { bill: billLabel, number: billNo })}
        </button>
        <button
          type="button"
          className="btn-ghost"
          style={{ marginTop: 8 }}
          onClick={printInvoice}
          disabled={!canGenerate || generating}
        >
          🖨️ {t('Print / Save PDF')}
        </button>
        <div className={s.hint}>{' '}{t("Share on mobile, save as PDF, or download HTML")}{' '}</div>
      </div>

    </div>
  )
}
