import { useI18n } from '../hooks/useI18n'
import { useState, useMemo } from 'react'
import { useGST, registerGSTToast } from '../hooks/useGST'
import { useToast } from '../components/Toast'
import { fmt, fmtDate, parseDate, todayISO } from '../lib/supabase'
import { usePersistedStore } from '../store'
import s from './GSTLedger.module.css'
import { csvDownload } from '../lib/businessTools'

// ── Constants ────────────────────────────────────────────────────────────────
const GST_RATES = [5, 12, 18, 28]

const TABS = [
  { id: 'purchases', label: 'Purchases', icon: '📥', type: 'purchase_itc' },
  { id: 'rcm',       label: 'Labour RCM', icon: '👷', type: 'rcm_labour'  },
  { id: 'output',    label: 'RA Bills',   icon: '📤', type: 'output_ra'  },
  { id: 'gstr3b',    label: 'GSTR-3B',   icon: '📋', type: null          },
]

const BLANK = {
  entry_type:   'purchase_itc',
  date:          todayISO(),
  party_name:   '',
  vendor_gstin: '',
  description:  '',
  hsn_sac:      '',
  total_amount: '',
  gst_rate:     18,
  supply_type:  'intra',
  itc_eligible: true,
}

// ── Math helpers ─────────────────────────────────────────────────────────────
function calcAmounts(total, rate, supplyType) {
  const t    = parseFloat(total) || 0
  const r    = parseFloat(rate)  || 0
  const base = r > 0 ? t / (1 + r / 100) : t
  const gst  = t - base
  const half = gst / 2
  return {
    base_amount: +base.toFixed(2),
    gst_amount:  +gst.toFixed(2),
    cgst:  supplyType === 'intra' ? +half.toFixed(2) : 0,
    sgst:  supplyType === 'intra' ? +half.toFixed(2) : 0,
    igst:  supplyType === 'inter' ? +gst.toFixed(2)  : 0,
  }
}

function fmtAmt(n) {
  return '₹' + Math.round(n || 0).toLocaleString('en-IN')
}
function fmtDec(n) {
  return '₹' + (n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

// ── Month helpers ────────────────────────────────────────────────────────────
function last6Months(locale) {
  const months = []
  const now = new Date()
  for (let i = 0; i < 6; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    months.push({
      label: d.toLocaleDateString(`${locale}-IN`, { month: 'short', year: 'numeric' }),
      year:  d.getFullYear(),
      month: d.getMonth(),
    })
  }
  return months
}

function entryMonth(entry) {
  const d = parseDate(entry.txn_date)
  return { year: d.getFullYear(), month: d.getMonth() }
}

// ── GSTIN validator (basic) ───────────────────────────────────────────────────
function isValidGSTIN(g) {
  return !g || /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(g.toUpperCase())
}

// ── Entry card ───────────────────────────────────────────────────────────────
function EntryCard({ entry, onEdit, onDelete }) {
  const { t } = useI18n()
  const [confirmDel, setConfirmDel] = useState(false)
  const typeColor = entry.entry_type === 'purchase_itc' ? '#0369a1'
    : entry.entry_type === 'rcm_labour' ? '#065f46' : '#92400e'
  const typeBg = entry.entry_type === 'purchase_itc' ? '#eff6ff'
    : entry.entry_type === 'rcm_labour' ? '#f0fdf4' : '#fffbeb'
  const typeLabel = entry.entry_type === 'purchase_itc' ? 'ITC'
    : entry.entry_type === 'rcm_labour' ? 'RCM' : t('Output')

  return (
    <div className={s.entryCard}>
      <div className={s.ecTop}>
        <div className={s.ecLeft}>
          <span className={s.ecTypeBadge} style={{ background: typeBg, color: typeColor }}>
            {typeLabel}
          </span>
          <span className={s.ecDate}>{entry.txn_date}</span>
          {entry.gst_rate > 0 && (
            <span className={s.ecRate}>{entry.gst_rate}%</span>
          )}
        </div>
        <div className={s.ecRight}>
          <span className={s.ecGst}>{fmtAmt(entry.gst_amount)}</span>
          <span className={s.ecGstLabel}>{t("GST")}</span>
        </div>
      </div>

      <div className={s.ecParty}>{entry.party_name || '—'}</div>
      {entry.description && <div className={s.ecDesc}>{entry.description}</div>}

      <div className={s.ecAmounts}>
        <div className={s.ecAmtItem}>
          <span className={s.ecAmtLabel}>{t("Base")}</span>
          <span className={s.ecAmtVal}>{fmtDec(entry.base_amount)}</span>
        </div>
        {entry.cgst > 0 && (
          <>
            <div className={s.ecAmtItem}>
              <span className={s.ecAmtLabel}>{t("CGST")}</span>
              <span className={s.ecAmtVal}>{fmtDec(entry.cgst)}</span>
            </div>
            <div className={s.ecAmtItem}>
              <span className={s.ecAmtLabel}>{t("SGST")}</span>
              <span className={s.ecAmtVal}>{fmtDec(entry.sgst)}</span>
            </div>
          </>
        )}
        {entry.igst > 0 && (
          <div className={s.ecAmtItem}>
            <span className={s.ecAmtLabel}>{t("IGST")}</span>
            <span className={s.ecAmtVal}>{fmtDec(entry.igst)}</span>
          </div>
        )}
        <div className={s.ecAmtItem}>
          <span className={s.ecAmtLabel}>{t("Total")}</span>
          <span className={s.ecAmtVal} style={{ fontWeight: 800, color: 'var(--txt)' }}>
            {fmtDec(entry.base_amount + entry.gst_amount)}
          </span>
        </div>
      </div>

      <div className={s.ecFooter}>
        <div className={s.ecMeta}>
          {entry.vendor_gstin && <span className={s.ecGstin}>{entry.vendor_gstin}</span>}
          {entry.hsn_sac && <span className={s.ecHsn}>{t("HSN/SAC:")}{' '}{entry.hsn_sac}</span>}
          {entry.entry_type === 'purchase_itc' && (
            <span className={s.ecItc} style={{
              background: entry.itc_eligible ? '#dcfce7' : '#fee2e2',
              color:       entry.itc_eligible ? '#15803d' : '#b91c1c',
            }}>
              {entry.itc_eligible ? t('✓ ITC Eligible') : t('✗ No ITC')}
            </span>
          )}
        </div>
        <div className={s.ecActions}>
          <button className={s.ecEditBtn} onClick={() => onEdit(entry)}>✏️</button>
          {confirmDel
            ? (
              <>
                <button className={s.ecDelConfirm} onClick={() => onDelete(entry.id)}>{t("Yes, delete")}</button>
                <button className={s.ecDelCancel} onClick={() => setConfirmDel(false)}>{t("Cancel")}</button>
              </>
            )
            : <button className={s.ecDelBtn} onClick={() => setConfirmDel(true)}>🗑️</button>
          }
        </div>
      </div>
    </div>
  )
}

// ── GSTR-3B Summary tab ───────────────────────────────────────────────────────
function GSTR3BTab({ filtered }) {
  const { t } = useI18n()
  const purchases = filtered.filter(e => e.entry_type === 'purchase_itc')
  const rcm       = filtered.filter(e => e.entry_type === 'rcm_labour')
  const output    = filtered.filter(e => e.entry_type === 'output_ra')

  const sum = (arr, key) => arr.reduce((t, e) => t + (parseFloat(e[key]) || 0), 0)

  const outBase  = sum(output, 'base_amount')
  const outCgst  = sum(output, 'cgst')
  const outSgst  = sum(output, 'sgst')
  const outIgst  = sum(output, 'igst')
  const outGst   = sum(output, 'gst_amount')

  const rcmBase  = sum(rcm, 'base_amount')
  const rcmCgst  = sum(rcm, 'cgst')
  const rcmSgst  = sum(rcm, 'sgst')
  const rcmIgst  = sum(rcm, 'igst')
  const rcmGst   = sum(rcm, 'gst_amount')

  const itcRows  = purchases.filter(e => e.itc_eligible)
  const itcCgst  = sum(itcRows, 'cgst')
  const itcSgst  = sum(itcRows, 'sgst')
  const itcIgst  = sum(itcRows, 'igst')
  const itcTotal = sum(itcRows, 'gst_amount')

  const netPayable = (outGst + rcmGst) - itcTotal

  if (filtered.length === 0) {
    return (
      <div className={s.emptyState}>
        <div className={s.emptyIcon}>📋</div>
        <div className={s.emptyTitle}>{t("No GST entries this period")}</div>
        <div className={s.emptySub}>{t("Add purchases, labour RCM, or RA bills to see your GSTR-3B summary")}</div>
      </div>
    )
  }

  return (
    <div className={s.gstrWrap}>

      {/* Net payable hero */}
      <div className={s.gstrHero} style={{
        background: netPayable > 0
          ? 'linear-gradient(135deg,#7f1d1d,#991b1b)'
          : 'linear-gradient(135deg,#14532d,#15803d)'
      }}>
        <div className={s.gstrHeroLabel}>{t("Net GST Payable")}</div>
        <div className={s.gstrHeroAmt}>{fmtDec(Math.abs(netPayable))}</div>
        <div className={s.gstrHeroSub}>
          {netPayable > 0
            ? t('Amount due to government')
            : t('ITC exceeds liability — carry forward')}
        </div>
        <div className={s.gstrHeroFormula}>{' '}{t("Output")}{' '}{fmtAmt(outGst)}{' '}{t("+ RCM")}{' '}{fmtAmt(rcmGst)}{' '}{t("− ITC")}{' '}{fmtAmt(itcTotal)}
        </div>
      </div>

      {/* Section 3.1 — Outward Supplies */}
      <div className={s.gstrSection}>
        <div className={s.gstrSectionHdr}>
          <span className={s.gstrSectionNum}>3.1</span>
          <span className={s.gstrSectionTitle}>{t("Details of Outward Supplies")}</span>
        </div>

        <div className={s.gstrTable}>
          <div className={s.gstrThead}>
            <div className={s.gstrTh} style={{ flex: 2 }}>{t("Nature")}</div>
            <div className={s.gstrTh}>{t("Taxable Value")}</div>
            <div className={s.gstrTh}>{t("IGST")}</div>
            <div className={s.gstrTh}>{t("CGST")}</div>
            <div className={s.gstrTh}>{t("SGST")}</div>
          </div>
          <div className={s.gstrTrow}>
            <div className={s.gstrTd} style={{ flex: 2 }}>
              <span className={s.gstrRef}>{t("3.1(a)")}</span>{' '}{t("Taxable outward supplies")}{' '}</div>
            <div className={s.gstrTd}>{fmtDec(outBase)}</div>
            <div className={s.gstrTd}>{fmtDec(outIgst)}</div>
            <div className={s.gstrTd}>{fmtDec(outCgst)}</div>
            <div className={s.gstrTd}>{fmtDec(outSgst)}</div>
          </div>
          <div className={s.gstrTrow + ' ' + s.gstrTrowTotal}>
            <div className={s.gstrTd} style={{ flex: 2 }}>
              <span className={s.gstrRef}>{t("3.1(d)")}</span>{' '}{t("Inward on RCM")}{' '}</div>
            <div className={s.gstrTd}>{fmtDec(rcmBase)}</div>
            <div className={s.gstrTd}>{fmtDec(rcmIgst)}</div>
            <div className={s.gstrTd}>{fmtDec(rcmCgst)}</div>
            <div className={s.gstrTd}>{fmtDec(rcmSgst)}</div>
          </div>
        </div>
      </div>

      {/* Section 4A — ITC Available */}
      <div className={s.gstrSection}>
        <div className={s.gstrSectionHdr}>
          <span className={s.gstrSectionNum}>{t("4A")}</span>
          <span className={s.gstrSectionTitle}>{t("Eligible Input Tax Credit")}</span>
        </div>

        <div className={s.gstrTable}>
          <div className={s.gstrThead}>
            <div className={s.gstrTh} style={{ flex: 2 }}>{t("Source")}</div>
            <div className={s.gstrTh}>{t("IGST")}</div>
            <div className={s.gstrTh}>{t("CGST")}</div>
            <div className={s.gstrTh}>{t("SGST")}</div>
            <div className={s.gstrTh}>{t("Total ITC")}</div>
          </div>
          <div className={s.gstrTrow}>
            <div className={s.gstrTd} style={{ flex: 2 }}>
              <span className={s.gstrRef}>{t("4A(5)")}</span>{' '}{t("Inward supplies (ITC eligible)")}{' '}</div>
            <div className={s.gstrTd}>{fmtDec(itcIgst)}</div>
            <div className={s.gstrTd}>{fmtDec(itcCgst)}</div>
            <div className={s.gstrTd}>{fmtDec(itcSgst)}</div>
            <div className={s.gstrTd} style={{ fontWeight: 700 }}>{fmtDec(itcTotal)}</div>
          </div>
        </div>

        {purchases.some(e => !e.itc_eligible) && (
          <div className={s.gstrNote}>
            ⚠️ {purchases.filter(e => !e.itc_eligible).length}{' '}{t("purchase(s) marked as ITC ineligible (Sec 17(5) — own construction) are excluded from 4A.")}{' '}</div>
        )}
      </div>

      {/* Final computation */}
      <div className={s.gstrCompute}>
        <div className={s.gstrComputeRow}>
          <span>{t("Output GST (3.1a)")}</span>
          <span>{fmtDec(outGst)}</span>
        </div>
        <div className={s.gstrComputeRow}>
          <span>{t("RCM liability (3.1d)")}</span>
          <span>+ {fmtDec(rcmGst)}</span>
        </div>
        <div className={s.gstrComputeRow} style={{ color: '#15803d' }}>
          <span>{t("ITC available (4A5)")}</span>
          <span>− {fmtDec(itcTotal)}</span>
        </div>
        <div className={s.gstrComputeDivider} />
        <div className={s.gstrComputeTotal} style={{ color: netPayable > 0 ? '#b91c1c' : '#15803d' }}>
          <span>{t("Net GST Payable")}</span>
          <span>{fmtDec(netPayable)}</span>
        </div>
        {netPayable < 0 && (
          <div className={s.gstrNote} style={{ marginTop: 8, color: '#15803d' }}>{' '}{t("Excess ITC of")}{' '}{fmtDec(Math.abs(netPayable))}{' '}{t("can be carried forward to next period.")}{' '}</div>
        )}
      </div>

      <div className={s.gstrDisclaimer}>{' '}{t("* This is a working estimate based on entries recorded in WorkBills. Consult your CA before filing. GSTR-1 (outward) due 11th; GSTR-3B (summary) due 20th of following month.")}{' '}</div>
    </div>
  )
}

// ── Main panel ───────────────────────────────────────────────────────────────
export default function GSTLedger() {
  const { t } = useI18n()
  const { locale } = useI18n()
  const toast = useToast()
  registerGSTToast(toast)

  const { activeCompany } = usePersistedStore()
  const { gstEntries, isLoading, save, isSaving, remove } = useGST()

  const [tab,       setTab]       = useState('purchases')
  const [selMonth,  setSelMonth]  = useState(null)   // { year, month } or null = all
  const [showSheet, setShowSheet] = useState(false)
  const [form,      setForm]      = useState({ ...BLANK })
  const [editId,    setEditId]    = useState(null)

  const months = useMemo(() => last6Months(locale), [locale])

  // ── Month filtering ────────────────────────────────────────
  const filtered = useMemo(() => {
    if (!selMonth) return gstEntries
    return gstEntries.filter(e => {
      const m = entryMonth(e)
      return m.year === selMonth.year && m.month === selMonth.month
    })
  }, [gstEntries, selMonth])

  // ── KPI aggregates ─────────────────────────────────────────
  const kpi = useMemo(() => {
    const sum = (type, key, eligibleOnly = false) =>
      filtered
        .filter(e => e.entry_type === type && (!eligibleOnly || e.itc_eligible))
        .reduce((t, e) => t + (parseFloat(e[key]) || 0), 0)

    const itc    = sum('purchase_itc', 'gst_amount', true)
    const rcm    = sum('rcm_labour',   'gst_amount')
    const output = sum('output_ra',    'gst_amount')
    return { itc, rcm, output, net: output + rcm - itc }
  }, [filtered])

  // ── Tab list items ─────────────────────────────────────────
  const tabEntries = useMemo(() => ({
    purchases: filtered.filter(e => e.entry_type === 'purchase_itc'),
    rcm:       filtered.filter(e => e.entry_type === 'rcm_labour'),
    output:    filtered.filter(e => e.entry_type === 'output_ra'),
    gstr3b:    filtered,
  }), [filtered])

  // ── Computed amounts from form ─────────────────────────────
  const computed = useMemo(
    () => calcAmounts(form.total_amount, form.gst_rate, form.supply_type),
    [form.total_amount, form.gst_rate, form.supply_type]
  )

  const setF = (k, v) => setForm(f => ({ ...f, [k]: v }))

  const openAdd = () => {
    const defaultType = tab === 'purchases' ? 'purchase_itc'
      : tab === 'rcm' ? 'rcm_labour' : 'output_ra'
    setForm({ ...BLANK, entry_type: defaultType === 'gstr3b' ? 'purchase_itc' : defaultType })
    setEditId(null)
    setShowSheet(true)
  }

  const openEdit = (entry) => {
    setForm({
      entry_type:   entry.entry_type,
      date:         entry.txn_date?.split('/').reverse().join('-') || todayISO(),
      party_name:   entry.party_name   || '',
      vendor_gstin: entry.vendor_gstin || '',
      description:  entry.description  || '',
      hsn_sac:      entry.hsn_sac      || '',
      total_amount: String(+(entry.base_amount || 0) + +(entry.gst_amount || 0)),
      gst_rate:     entry.gst_rate     || 18,
      supply_type:  entry.supply_type  || 'intra',
      itc_eligible: entry.itc_eligible !== false,
    })
    setEditId(entry.id)
    setShowSheet(true)
  }

  const handleSave = async () => {
    if (!form.party_name.trim()) { toast(t('Party name is required')); return }
    if (!form.total_amount || parseFloat(form.total_amount) <= 0) {
      toast(t('Enter a valid amount')); return
    }
    if (form.vendor_gstin && !isValidGSTIN(form.vendor_gstin)) {
      toast(t('Invalid GSTIN format')); return
    }

    const row = {
      ...(editId ? { id: editId } : {}),
      entry_type:   form.entry_type,
      txn_date:     fmtDate(form.date),
      party_name:   form.party_name.trim(),
      vendor_gstin: form.vendor_gstin.toUpperCase().trim() || null,
      description:  form.description.trim()  || null,
      hsn_sac:      form.hsn_sac.trim()       || null,
      is_rcm:       form.entry_type === 'rcm_labour',
      itc_eligible: form.entry_type === 'purchase_itc' ? form.itc_eligible : false,
      supply_type:  form.supply_type,
      gst_rate:     parseFloat(form.gst_rate),
      ...computed,
    }

    await save(row)
    setShowSheet(false)
    setEditId(null)

    // Switch to the matching tab
    if (form.entry_type === 'purchase_itc') setTab('purchases')
    else if (form.entry_type === 'rcm_labour') setTab('rcm')
    else setTab('output')
  }

  // ── Render empty states per tab ────────────────────────────
  const EmptyTab = ({ icon, title, sub }) => (
    <div className={s.emptyState}>
      <div className={s.emptyIcon}>{icon}</div>
      <div className={s.emptyTitle}>{title}</div>
      <div className={s.emptySub}>{sub}</div>
      <button className={s.emptyAddBtn} onClick={openAdd}>{t("+ Add Entry")}</button>
    </div>
  )

  const exportGST = () => {
    csvDownload(`GST_report_${new Date().toISOString().slice(0,10)}.csv`,
      ['Date','Type','Party','GSTIN','Description','HSN/SAC','Base','CGST','SGST','IGST','GST','ITC Eligible'],
      filtered.map(e => [e.txn_date,e.entry_type,e.party_name,e.vendor_gstin,e.description,e.hsn_sac,e.base_amount,e.cgst,e.sgst,e.igst,e.gst_amount,e.itc_eligible?'Yes':'No']))
    toast(t('⬇ GST report exported'))
  }

  return (
    <div className={s.panel}>

      {/* ── Toolbar ── */}
      <div className={s.toolbar}>
        <div className={s.toolbarLeft}>
          <div className={s.toolbarTitle}>{t("GST Module")}</div>
          <div className={s.toolbarSub}>
            {activeCompany?.name} · {activeCompany?.currency || 'INR'}
          </div>
        </div>
        <div style={{display:'flex',gap:6}}>
          <button className={s.addBtn} onClick={exportGST}>{t("⬇ Export")}</button>
          <button className={s.addBtn} onClick={openAdd}>{t("+ Add")}</button>
        </div>
      </div>

      {/* ── Month chips ── */}
      <div className={s.chips}>
        <button
          className={s.chip + (!selMonth ? ' ' + s.chipOn : '')}
          onClick={() => setSelMonth(null)}
        >{t("All")}</button>
        {months.map(m => (
          <button
            key={m.label}
            className={s.chip + (selMonth?.year === m.year && selMonth?.month === m.month ? ' ' + s.chipOn : '')}
            onClick={() => setSelMonth({ year: m.year, month: m.month })}
          >{m.label}</button>
        ))}
      </div>

      {/* ── KPI strip ── */}
      <div className={s.kpiStrip}>
        <div className={s.kpiCard + ' ' + s.kpiGreen}>
          <div className={s.kpiLabel}>{t("ITC Available")}</div>
          <div className={s.kpiAmt}>{fmtAmt(kpi.itc)}</div>
          <div className={s.kpiSub}>{t("Input credit")}</div>
        </div>
        <div className={s.kpiCard + ' ' + s.kpiAmber}>
          <div className={s.kpiLabel}>{t("RCM Liability")}</div>
          <div className={s.kpiAmt}>{fmtAmt(kpi.rcm)}</div>
          <div className={s.kpiSub}>{t("Labour RCM")}</div>
        </div>
        <div className={s.kpiCard + ' ' + s.kpiBlue}>
          <div className={s.kpiLabel}>{t("Output GST")}</div>
          <div className={s.kpiAmt}>{fmtAmt(kpi.output)}</div>
          <div className={s.kpiSub}>{t("Charged to client")}</div>
        </div>
        <div className={s.kpiCard + (kpi.net > 0 ? ' ' + s.kpiRed : ' ' + s.kpiGreen2)}>
          <div className={s.kpiLabel}>{t("Net Payable")}</div>
          <div className={s.kpiAmt}>{fmtAmt(Math.abs(kpi.net))}</div>
          <div className={s.kpiSub}>{kpi.net > 0 ? t('Due to Govt') : t('ITC surplus')}</div>
        </div>
      </div>

      {/* ── Tab bar ── */}
      <div className={s.tabBar}>
        {TABS.map(tabInfo => (
          <button
            key={tabInfo.id}
            className={s.tabBtn + (tab === tabInfo.id ? ' ' + s.tabBtnOn : '')}
            onClick={() => setTab(tabInfo.id)}
          >
            <span className={s.tabIcon}>{tabInfo.icon}</span>
            <span className={s.tabLabel}>{t(tabInfo.label)}</span>
          </button>
        ))}
      </div>

      {/* ── Tab content ── */}
      <div className={s.tabContent}>
        {isLoading && (
          <div className={s.loadingWrap}>
            <div className={s.spinner} />
            <span>{t("Loading GST entries…")}</span>
          </div>
        )}

        {!isLoading && tab === 'purchases' && (
          tabEntries.purchases.length === 0
            ? <EmptyTab icon="📥" title={t("No purchase entries")} sub={t("Record GST on material purchases like cement, steel, aggregates with vendor GSTIN to claim ITC.")} />
            : tabEntries.purchases.map(e => (
                <EntryCard key={e.id} entry={e} onEdit={openEdit} onDelete={remove} />
              ))
        )}

        {!isLoading && tab === 'rcm' && (
          tabEntries.rcm.length === 0
            ? <EmptyTab icon="👷" title={t("No RCM entries")} sub={t("When paying unregistered labour contractors, you must pay 18% GST under Reverse Charge. Record those here.")} />
            : tabEntries.rcm.map(e => (
                <EntryCard key={e.id} entry={e} onEdit={openEdit} onDelete={remove} />
              ))
        )}

        {!isLoading && tab === 'output' && (
          tabEntries.output.length === 0
            ? <EmptyTab icon="📤" title={t("No RA bills")} sub={t("Record GST charged on Running Account bills raised to clients. This is your output tax liability.")} />
            : tabEntries.output.map(e => (
                <EntryCard key={e.id} entry={e} onEdit={openEdit} onDelete={remove} />
              ))
        )}

        {!isLoading && tab === 'gstr3b' && (
          <GSTR3BTab filtered={filtered} />
        )}
      </div>

      {/* ── Add / Edit sheet ── */}
      {showSheet && (
        <>
          <div className={s.overlay} onClick={() => setShowSheet(false)} />
          <div className={s.sheet}>
            <div className={s.sheetHandle} />
            <div className={s.sheetHdr}>
              <h3 className={s.sheetTitle}>{editId ? t('Edit GST Entry') : t('New GST Entry')}</h3>
              <button className={s.sheetClose} onClick={() => setShowSheet(false)}>✕</button>
            </div>

            <div className={s.sheetBody}>

              {/* Entry type selector */}
              <div className={s.fieldGroup}>
                <label className={s.fieldLabel}>{t("Entry Type")}</label>
                <div className={s.typeGrid}>
                  {[
                    { id: 'purchase_itc', icon: '📥', label: 'Purchase / ITC', sub: 'Material & goods' },
                    { id: 'rcm_labour',   icon: '👷', label: 'Labour RCM',     sub: 'Unregistered contractor' },
                    { id: 'output_ra',    icon: '📤', label: 'RA Bill',         sub: 'Output to client' },
                  ].map(typeInfo => (
                    <button
                      key={typeInfo.id}
                      className={s.typeBtn + (form.entry_type === typeInfo.id ? ' ' + s.typeBtnOn : '')}
                      onClick={() => setF('entry_type', typeInfo.id)}
                    >
                      <span className={s.typeBtnIcon}>{typeInfo.icon}</span>
                      <span className={s.typeBtnLabel}>{t(typeInfo.label)}</span>
                      <span className={s.typeBtnSub}>{t(typeInfo.sub)}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Date */}
              <div className={s.fieldGroup}>
                <label className={s.fieldLabel}>{t("Date")}</label>
                <input
                  type="date"
                  className={s.fieldInput}
                  value={form.date}
                  onChange={e => setF('date', e.target.value)}
                />
              </div>

              {/* Party name */}
              <div className={s.fieldGroup}>
                <label className={s.fieldLabel}>
                  {form.entry_type === 'output_ra' ? t('Client Name') : t('Vendor / Contractor Name')}
                </label>
                <input
                  type="text"
                  className={s.fieldInput}
                  placeholder={form.entry_type === 'output_ra' ? t('Client name…') : t('Vendor / contractor name…')}
                  value={form.party_name}
                  onChange={e => setF('party_name', e.target.value)}
                />
              </div>

              {/* GSTIN — shown for purchases and RA bills; hidden for RCM (unregistered) */}
              {form.entry_type !== 'rcm_labour' && (
                <div className={s.fieldGroup}>
                  <label className={s.fieldLabel}>{t("GSTIN")}</label>
                  <input
                    type="text"
                    className={s.fieldInput + (!isValidGSTIN(form.vendor_gstin) ? ' ' + s.fieldInputErr : '')}
                    placeholder={t("29ABCDE1234F1Z5 (optional)")}
                    value={form.vendor_gstin}
                    maxLength={15}
                    onChange={e => setF('vendor_gstin', e.target.value.toUpperCase())}
                  />
                  {form.vendor_gstin && !isValidGSTIN(form.vendor_gstin) && (
                    <div className={s.fieldHint} style={{ color: 'var(--red)' }}>{' '}{t("Invalid GSTIN format")}{' '}</div>
                  )}
                </div>
              )}

              {form.entry_type === 'rcm_labour' && (
                <div className={s.rcmNote}>
                  <span>⚠️</span>
                  <div>
                    <strong>{t("Reverse Charge applies")}</strong>{' '}{t("— contractor is unregistered. You (the recipient) must pay 18% GST to the government and file it in GSTR-3B 3.1(d). You can claim this as ITC in 4A(3) in the same return period.")}{' '}</div>
                </div>
              )}

              {/* Description */}
              <div className={s.fieldGroup}>
                <label className={s.fieldLabel}>{t("Description")}</label>
                <input
                  type="text"
                  className={s.fieldInput}
                  placeholder={t("e.g. 50 bags cement, drain construction work…")}
                  value={form.description}
                  onChange={e => setF('description', e.target.value)}
                />
              </div>

              {/* HSN / SAC */}
              <div className={s.fieldGroup}>
                <label className={s.fieldLabel}>{' '}{t("HSN / SAC Code")}{' '}<span className={s.fieldLabelHint}>{' '}{t("(optional)")}</span>
                </label>
                <input
                  type="text"
                  className={s.fieldInput}
                  placeholder={form.entry_type === 'purchase_itc' ? t('e.g. 2523 (cement), 7214 (steel)') : t('9954 (construction services)')}
                  value={form.hsn_sac}
                  onChange={e => setF('hsn_sac', e.target.value)}
                />
              </div>

              {/* Total amount */}
              <div className={s.fieldGroup}>
                <label className={s.fieldLabel}>{t("Total Amount (including GST) ₹")}</label>
                <input
                  type="number"
                  className={s.fieldInput + ' ' + s.fieldInputAmt}
                  placeholder={t("0")}
                  inputMode="decimal"
                  value={form.total_amount}
                  onChange={e => setF('total_amount', e.target.value)}
                />
              </div>

              {/* GST rate chips */}
              <div className={s.fieldGroup}>
                <label className={s.fieldLabel}>{t("GST Rate")}</label>
                <div className={s.rateChips}>
                  {GST_RATES.map(r => (
                    <button
                      key={r}
                      className={s.rateChip + (form.gst_rate === r ? ' ' + s.rateChipOn : '')}
                      onClick={() => setF('gst_rate', r)}
                    >
                      {r}%
                    </button>
                  ))}
                </div>
                {form.entry_type === 'rcm_labour' && form.gst_rate !== 18 && (
                  <div className={s.fieldHint}>{t("Labour services (SAC 9954) attract 18% GST under RCM")}</div>
                )}
              </div>

              {/* Supply type */}
              <div className={s.fieldGroup}>
                <label className={s.fieldLabel}>{t("Supply Type")}</label>
                <div className={s.supplyToggle}>
                  <button
                    className={s.supplyBtn + (form.supply_type === 'intra' ? ' ' + s.supplyBtnOn : '')}
                    onClick={() => setF('supply_type', 'intra')}
                  >{' '}{t("Intra-state (CGST + SGST)")}{' '}</button>
                  <button
                    className={s.supplyBtn + (form.supply_type === 'inter' ? ' ' + s.supplyBtnOn : '')}
                    onClick={() => setF('supply_type', 'inter')}
                  >{' '}{t("Inter-state (IGST)")}{' '}</button>
                </div>
              </div>

              {/* ITC eligible — only for purchases */}
              {form.entry_type === 'purchase_itc' && (
                <div className={s.fieldGroup}>
                  <div className={s.toggleRow}>
                    <div>
                      <div className={s.toggleLabel}>{t("ITC Eligible")}</div>
                      <div className={s.toggleSub}>{' '}{t("Block if item is for own construction (Sec 17(5)(d))")}{' '}</div>
                    </div>
                    <button
                      className={s.toggle + (form.itc_eligible ? ' ' + s.toggleOn : '')}
                      onClick={() => setF('itc_eligible', !form.itc_eligible)}
                      aria-pressed={form.itc_eligible}
                    >
                      <span className={s.toggleThumb} />
                    </button>
                  </div>
                </div>
              )}

              {/* Live calculation preview */}
              {parseFloat(form.total_amount) > 0 && (
                <div className={s.calcPreview}>
                  <div className={s.calcTitle}>{t("Calculation")}</div>
                  <div className={s.calcGrid}>
                    <div className={s.calcRow}>
                      <span>{t("Base (taxable) value")}</span>
                      <span>{fmtDec(computed.base_amount)}</span>
                    </div>
                    {computed.cgst > 0 && (
                      <>
                        <div className={s.calcRow}>
                          <span>{t("CGST (")}{form.gst_rate / 2}%)</span>
                          <span>{fmtDec(computed.cgst)}</span>
                        </div>
                        <div className={s.calcRow}>
                          <span>{t("SGST (")}{form.gst_rate / 2}%)</span>
                          <span>{fmtDec(computed.sgst)}</span>
                        </div>
                      </>
                    )}
                    {computed.igst > 0 && (
                      <div className={s.calcRow}>
                        <span>{t("IGST (")}{form.gst_rate}%)</span>
                        <span>{fmtDec(computed.igst)}</span>
                      </div>
                    )}
                    <div className={s.calcDivider} />
                    <div className={s.calcRow + ' ' + s.calcRowTotal}>
                      <span>{t("Total GST")}</span>
                      <span>{fmtDec(computed.gst_amount)}</span>
                    </div>
                  </div>
                </div>
              )}

            </div>{/* sheetBody */}

            <div className={s.sheetFooter}>
              <button className={s.cancelBtn} onClick={() => setShowSheet(false)}>{t("Cancel")}</button>
              <button
                className={s.saveBtn}
                onClick={handleSave}
                disabled={isSaving}
              >
                {isSaving ? t('Saving…') : editId ? t('Update Entry') : t('Save GST Entry')}
              </button>
            </div>
          </div>
        </>
      )}

    </div>
  )
}

