import { useI18n } from '../hooks/useI18n'
import { useState, useMemo, useRef } from 'react'
import { useEquipment, registerEquipmentToast } from '../hooks/useEquipment'
import { useEntries } from '../hooks/useEntries'
import { useToast } from '../components/Toast'
import { fmtDate, parseDate, todayISO } from '../lib/supabase'
import { usePersistedStore } from '../store'
import { useDialogAccessibility } from '../hooks/useDialogAccessibility'
import s from './EquipmentTracker.module.css'

// ── Equipment catalogue ───────────────────────────────────────────────────────
const EQ_TYPES = [
  { id: 'excavator',     label: 'JCB / Excavator',   icon: '🚜', color: '#92400e', bg: '#fffbeb', rate: 12000, rateType: 'daily'  },
  { id: 'mixer',         label: 'Concrete Mixer',     icon: '🔄', color: '#1e40af', bg: '#eff6ff', rate: 2000,  rateType: 'daily'  },
  { id: 'vibrator',      label: 'Vibrator',           icon: '📳', color: '#065f46', bg: '#f0fdf4', rate: 600,   rateType: 'daily'  },
  { id: 'crane',         label: 'Crane',              icon: '🏗️', color: '#581c87', bg: '#faf5ff', rate: 25000, rateType: 'daily'  },
  { id: 'generator',     label: 'Generator',          icon: '⚡', color: '#713f12', bg: '#fefce8', rate: 3000,  rateType: 'daily'  },
  { id: 'roller',        label: 'Compactor / Roller', icon: '🛞', color: '#374151', bg: '#f9fafb', rate: 5000,  rateType: 'daily'  },
  { id: 'transit_mixer', label: 'Transit Mixer',      icon: '🚛', color: '#9a3412', bg: '#fff7ed', rate: 8000,  rateType: 'trip'   },
  { id: 'loader',        label: 'Loader',             icon: '🏋️', color: '#0c4a6e', bg: '#f0f9ff', rate: 7000,  rateType: 'daily'  },
  { id: 'water_tanker',  label: 'Water Tanker',       icon: '🚰', color: '#0369a1', bg: '#eff6ff', rate: 800,   rateType: 'trip'   },
  { id: 'scaffold',      label: 'Scaffolding',        icon: '🪜', color: '#4338ca', bg: '#eef2ff', rate: 2000,  rateType: 'daily'  },
  { id: 'other',         label: 'Other',              icon: '🔧', color: '#374151', bg: '#f9fafb', rate: 0,     rateType: 'daily'  },
]

const RATE_TYPES = [
  { id: 'daily', label: 'Per Day'  },
  { id: 'hourly', label: 'Per Hour' },
  { id: 'trip',   label: 'Per Trip' },
]

const FILTER_TABS = [
  { id: 'all',       label: 'All'       },
  { id: 'active',    label: 'Active'    },
  { id: 'completed', label: 'Completed' },
  { id: 'unpaid',    label: 'Unpaid'    },
]

const STATUS_STYLE = {
  paid:    { bg: '#dcfce7', color: '#15803d', label: '✓ Paid'    },
  partial: { bg: '#fef3c7', color: '#92400e', label: '◑ Partial' },
  pending: { bg: '#fee2e2', color: '#b91c1c', label: '● Pending' },
}

const BLANK = {
  equipment_type: '',
  equipment_name: '',
  vendor_name:    '',
  hire_start:     todayISO(),
  hire_end:       '',
  is_ongoing:     true,
  rate_type:      'daily',
  rate:           '',
  units_used:     '',
  paid_amount:    '',
  site_project:   '',
  notes:          '',
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function eqInfo(typeId) {
  return EQ_TYPES.find(e => e.id === typeId) || EQ_TYPES[EQ_TYPES.length - 1]
}

function calcDays(startISO, endISO) {
  if (!startISO || !endISO) return 0
  const s = new Date(startISO), e = new Date(endISO)
  if (isNaN(s) || isNaN(e) || e < s) return 0
  return Math.floor((e - s) / 86400000) + 1
}

function dateDiff(txnDate) {
  // txnDate is DD/MM/YYYY
  const d = parseDate(txnDate)
  const today = new Date()
  return Math.floor((today - d) / 86400000)
}

function isoToDisplay(iso) {
  if (!iso) return ''
  const [y, m, d] = iso.split('-')
  return `${d}/${m}/${y}`
}

function isActiveHire(hire) {
  if (hire.is_ongoing) return true
  if (!hire.hire_end) return true
  const end = parseDate(hire.hire_end)
  return end >= new Date(new Date().setHours(0,0,0,0))
}

function fmtAmt(n) {
  return '₹' + Math.round(n || 0).toLocaleString('en-IN')
}

function fmtRateType(rt, t) {
  return rt === 'daily' ? t('/day') : rt === 'hourly' ? t('/hr') : t('/trip')
}

// ── Equipment card ────────────────────────────────────────────────────────────
function HireCard({ hire, onEdit, onPay, onReturn, onDelete }) {
  const { t } = useI18n()
  const [expanded,   setExpanded]   = useState(false)
  const [confirmDel, setConfirmDel] = useState(false)
  const eq  = eqInfo(hire.equipment_type)
  const st  = STATUS_STYLE[hire.payment_status] || STATUS_STYLE.pending
  const outstanding = Math.max(0, (hire.total_cost || 0) - (hire.paid_amount || 0))
  const active = isActiveHire(hire)
  const daysOnSite = hire.hire_start
    ? (hire.is_ongoing
        ? dateDiff(hire.hire_start)
        : (hire.units_used || 0))
    : 0

  return (
    <div className={s.card + (active ? ' ' + s.cardActive : '')}>

      {/* ── Top row ── */}
      <button className={s.cardTop} onClick={() => setExpanded(x => !x)}>
        <div className={s.cardIcon} style={{ background: eq.bg, color: eq.color }}>
          {eq.icon}
        </div>

        <div className={s.cardMid}>
          <div className={s.cardName}>{hire.equipment_name}</div>
          <div className={s.cardVendor}>{hire.vendor_name || t('Unknown vendor')}</div>
          <div className={s.cardPeriod}>
            {hire.hire_start}
            {hire.is_ongoing
              ? <span className={s.activePill}>{t('● Active · {days}d', { days: daysOnSite })}</span>
              : ` → ${t('{date} · {units} {unit}', { date: hire.hire_end || '—', units: hire.units_used, unit: t(hire.rate_type === 'daily' ? 'days' : hire.rate_type === 'hourly' ? 'hours' : 'trips') })}`
            }
          </div>
        </div>

        <div className={s.cardRight}>
          <div className={s.cardTotal}>{fmtAmt(hire.total_cost)}</div>
          <div className={s.cardRate}>
            {fmtAmt(hire.rate)}{fmtRateType(hire.rate_type, t)}
          </div>
          <span className={s.statusBadge} style={{ background: st.bg, color: st.color }}>
            {t(st.label)}
          </span>
        </div>
      </button>

      {/* ── Expanded detail ── */}
      {expanded && (
        <div className={s.cardDetail}>
          <div className={s.detailGrid}>
            <div className={s.detailItem}>
              <span className={s.detailLabel}>{t("Total Cost")}</span>
              <span className={s.detailVal} style={{ color: 'var(--txt)' }}>{fmtAmt(hire.total_cost)}</span>
            </div>
            <div className={s.detailItem}>
              <span className={s.detailLabel}>{t("Paid")}</span>
              <span className={s.detailVal} style={{ color: '#15803d' }}>{fmtAmt(hire.paid_amount)}</span>
            </div>
            <div className={s.detailItem}>
              <span className={s.detailLabel}>{t("Outstanding")}</span>
              <span className={s.detailVal} style={{ color: outstanding > 0 ? '#b91c1c' : '#15803d' }}>
                {fmtAmt(outstanding)}
              </span>
            </div>
            {hire.rate_type === 'daily' && (
              <div className={s.detailItem}>
                <span className={s.detailLabel}>{t("Rate")}</span>
                <span className={s.detailVal}>{fmtAmt(hire.rate)}{t("/day")}</span>
              </div>
            )}
            {hire.site_project && (
              <div className={s.detailItem}>
                <span className={s.detailLabel}>{t("Project")}</span>
                <span className={s.detailVal}>{hire.site_project}</span>
              </div>
            )}
          </div>

          {hire.notes && <div className={s.detailNotes}>{hire.notes}</div>}

          {/* Outstanding bar */}
          {hire.total_cost > 0 && (
            <div className={s.payBar}>
              <div
                className={s.payBarFill}
                style={{ width: `${Math.min(100, ((hire.paid_amount || 0) / hire.total_cost) * 100)}%` }}
              />
            </div>
          )}

          <div className={s.cardActions}>
            {outstanding > 0 && (
              <button className={s.payBtn} onClick={() => onPay(hire)}>{' '}{t("💸 Record Payment")}{' '}</button>
            )}
            {hire.is_ongoing && (
              <button className={s.returnBtn} onClick={() => onReturn(hire)}>{' '}{t("🔙 Mark Returned")}{' '}</button>
            )}
            <button className={s.editBtn} onClick={() => onEdit(hire)}>{t("✏️ Edit")}</button>
            {confirmDel
              ? (
                <>
                  <button className={s.delConfirm} onClick={() => onDelete(hire.id)}>{t("Delete")}</button>
                  <button className={s.delCancel} onClick={() => setConfirmDel(false)}>{t("Cancel")}</button>
                </>
              )
              : <button className={s.delBtn} onClick={() => setConfirmDel(true)}>🗑️</button>
            }
          </div>
        </div>
      )}
    </div>
  )
}

// ── Main panel ────────────────────────────────────────────────────────────────
export default function EquipmentTracker() {
  const { t } = useI18n()
  const toast = useToast()
  registerEquipmentToast(toast)

  const { activeCompany, activeProjectId } = usePersistedStore()
  const { hires, isLoading, save, isSaving, recordPay, isPaying, markReturn, remove } = useEquipment()
  const { save: saveExpense } = useEntries()

  // ── UI state ───────────────────────────────────────────────────────────────
  const [filter,     setFilter]     = useState('all')
  const [showSheet,  setShowSheet]  = useState(false)
  const [editId,     setEditId]     = useState(null)
  const [form,       setForm]       = useState({ ...BLANK })
  const [payHire,    setPayHire]    = useState(null)   // hire being paid
  const [payAmt,     setPayAmt]     = useState('')
  const [logEqExpense, setLogEqExpense] = useState(true)
  const [returnHire, setReturnHire] = useState(null)   // hire being returned
  const hireDialogRef = useRef(null)
  const paymentDialogRef = useRef(null)
  const returnDialogRef = useRef(null)

  useDialogAccessibility(showSheet, hireDialogRef, () => setShowSheet(false))
  useDialogAccessibility(!!payHire, paymentDialogRef, () => setPayHire(null))
  useDialogAccessibility(!!returnHire, returnDialogRef, () => setReturnHire(null))
  const [returnDate, setReturnDate] = useState(todayISO())

  const setF = (k, v) => setForm(f => ({ ...f, [k]: v }))

  // ── Units auto-calc (for daily hires with both dates) ─────────────────────
  const autoUnits = useMemo(() => {
    if (form.rate_type !== 'daily' || form.is_ongoing || !form.hire_start || !form.hire_end) return null
    return calcDays(form.hire_start, form.hire_end)
  }, [form.rate_type, form.is_ongoing, form.hire_start, form.hire_end])

  const effectiveUnits = autoUnits !== null ? autoUnits : (parseFloat(form.units_used) || 0)
  const totalCost      = effectiveUnits * (parseFloat(form.rate) || 0)

  // ── KPIs ───────────────────────────────────────────────────────────────────
  const kpi = useMemo(() => {
    const active      = hires.filter(isActiveHire).length
    const outstanding = hires.reduce((t, h) => t + Math.max(0, (h.total_cost || 0) - (h.paid_amount || 0)), 0)
    const now         = new Date()
    const thisMonth   = hires
      .filter(h => {
        const start = parseDate(h.hire_start)
        return start.getFullYear() === now.getFullYear() && start.getMonth() === now.getMonth()
      })
      .reduce((t, h) => t + (h.total_cost || 0), 0)
    const machines = new Set(hires.map(h => h.equipment_type)).size
    return { active, outstanding, thisMonth, machines }
  }, [hires])

  // ── Filtered list ──────────────────────────────────────────────────────────
  const filtered = useMemo(() => {
    switch (filter) {
      case 'active':    return hires.filter(h => isActiveHire(h))
      case 'completed': return hires.filter(h => !isActiveHire(h))
      case 'unpaid':    return hires.filter(h => h.payment_status !== 'paid')
      default:          return hires
    }
  }, [hires, filter])

  // ── Open add/edit sheet ────────────────────────────────────────────────────
  const openAdd = () => {
    setForm({ ...BLANK })
    setEditId(null)
    setShowSheet(true)
  }

  const openEdit = (hire) => {
    setForm({
      equipment_type: hire.equipment_type || 'other',
      equipment_name: hire.equipment_name || '',
      vendor_name:    hire.vendor_name    || '',
      hire_start:     hire.hire_start ? hire.hire_start.split('/').reverse().join('-') : todayISO(),
      hire_end:       hire.hire_end   ? hire.hire_end.split('/').reverse().join('-')   : '',
      is_ongoing:     hire.is_ongoing !== false,
      rate_type:      hire.rate_type  || 'daily',
      rate:           String(hire.rate       || ''),
      units_used:     String(hire.units_used || ''),
      paid_amount:    String(hire.paid_amount || ''),
      site_project:   hire.site_project || '',
      notes:          hire.notes        || '',
    })
    setEditId(hire.id)
    setShowSheet(true)
  }

  // ── Select equipment type ──────────────────────────────────────────────────
  const selectType = (type) => {
    const eq = eqInfo(type)
    setForm(f => ({
      ...f,
      equipment_type: type,
      equipment_name: eq.label,
      rate_type:      eq.rateType,
      rate:           String(eq.rate || ''),
    }))
  }

  // ── Save hire ──────────────────────────────────────────────────────────────
  const handleSave = async () => {
    if (!form.equipment_name.trim()) { toast(t('Enter equipment name')); return }
    if (!form.hire_start)            { toast(t('Enter hire start date')); return }
    if (!form.rate || parseFloat(form.rate) <= 0) { toast(t('Enter hire rate')); return }
    if (!form.is_ongoing && !form.hire_end) { toast(t('Enter end date or mark as ongoing')); return }

    const units = form.is_ongoing ? 0 : (autoUnits !== null ? autoUnits : parseFloat(form.units_used) || 0)
    const cost  = units * parseFloat(form.rate)
    const paid  = parseFloat(form.paid_amount) || 0
    const status = paid <= 0 ? 'pending' : paid >= cost && cost > 0 ? 'paid' : 'partial'

    const row = {
      ...(editId ? { id: editId } : {}),
      equipment_type:  form.equipment_type || 'other',
      equipment_name:  form.equipment_name.trim(),
      vendor_name:     form.vendor_name.trim() || null,
      hire_start:      fmtDate(form.hire_start),
      hire_end:        form.is_ongoing ? null : fmtDate(form.hire_end),
      is_ongoing:      form.is_ongoing,
      rate_type:       form.rate_type,
      rate:            parseFloat(form.rate),
      units_used:      units,
      total_cost:      form.is_ongoing ? 0 : cost,
      paid_amount:     paid,
      payment_status:  form.is_ongoing ? 'pending' : status,
      site_project:    form.site_project.trim() || null,
      notes:           form.notes.trim()         || null,
    }

    await save(row)
    setShowSheet(false)
    setEditId(null)
  }

  // ── Record payment ─────────────────────────────────────────────────────────
  const handlePay = async () => {
    const amt = parseFloat(payAmt)
    if (!amt || amt <= 0) { toast(t('Enter a valid amount')); return }
    const newPaid = Math.min((payHire.paid_amount || 0) + amt, payHire.total_cost)
    await recordPay({ id: payHire.id, newPaid, totalCost: payHire.total_cost })
    if (logEqExpense) {
      try {
        await saveExpense({
          date: todayISO(),
          person: payHire.vendor_name || payHire.equipment_name,
          description: `${payHire.equipment_name} hire payment`,
          amount: amt,
          category: 'Equipment / Machinery',
          payMode: 'UPI',
          projectId: activeProjectId || null,
        })
      } catch (err) {
        toast(t('Payment saved, expense sync failed: {error}', { error: err?.message || '' }))
      }
    }
    setPayHire(null)
    setPayAmt('')
  }

  // ── Mark returned ──────────────────────────────────────────────────────────
  const handleReturn = async () => {
    if (!returnDate) { toast(t('Enter return date')); return }
    const days  = calcDays(
      returnHire.hire_start.split('/').reverse().join('-'),
      returnDate,
    )
    const cost  = days * (returnHire.rate || 0)
    const paid  = returnHire.paid_amount || 0
    const status = paid <= 0 ? 'pending' : paid >= cost ? 'paid' : 'partial'
    await markReturn({
      id: returnHire.id,
      endDate: fmtDate(returnDate),
      units: days,
      totalCost: cost,
    })
    // Also update payment_status with the new cost
    if (cost !== returnHire.total_cost) {
      await recordPay({ id: returnHire.id, newPaid: paid, totalCost: cost })
    }
    setReturnHire(null)
    setReturnDate(todayISO())
  }

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className={s.panel}>

      {/* ── Toolbar ── */}
      <div className={s.toolbar}>
        <div className={s.toolLeft}>
          <div className={s.title}>{t("Equipment Tracker")}</div>
          <div className={s.subtitle}>{activeCompany?.name}</div>
        </div>
        <button className={s.addBtn} onClick={openAdd}>{t("+ Log Hire")}</button>
      </div>

      {/* ── KPI strip ── */}
      <div className={s.kpiStrip}>
        <div className={s.kpiCard + ' ' + s.kpiGreen}>
          <div className={s.kpiNum}>{kpi.active}</div>
          <div className={s.kpiLabel}>{t("Active Now")}</div>
        </div>
        <div className={s.kpiCard + ' ' + s.kpiAmber}>
          <div className={s.kpiNum}>{fmtAmt(kpi.thisMonth)}</div>
          <div className={s.kpiLabel}>{t("This Month")}</div>
        </div>
        <div className={s.kpiCard + (kpi.outstanding > 0 ? ' ' + s.kpiRed : ' ' + s.kpiGray)}>
          <div className={s.kpiNum}>{fmtAmt(kpi.outstanding)}</div>
          <div className={s.kpiLabel}>{t("Outstanding")}</div>
        </div>
        <div className={s.kpiCard + ' ' + s.kpiBlue}>
          <div className={s.kpiNum}>{kpi.machines}</div>
          <div className={s.kpiLabel}>{t("Types Used")}</div>
        </div>
      </div>

      {/* ── Filter tabs ── */}
      <div className={s.filterTabs}>
        {FILTER_TABS.map(tab => (
          <button
            key={tab.id}
            className={s.filterTab + (filter === tab.id ? ' ' + s.filterTabOn : '')}
            onClick={() => setFilter(tab.id)}
          >
            {t(tab.label)}
            {tab.id === 'active' && kpi.active > 0 && (
              <span className={s.filterBadge}>{kpi.active}</span>
            )}
            {tab.id === 'unpaid' && (
              <span className={s.filterBadge} style={{ background: '#fca5a5', color: '#991b1b' }}>
                {hires.filter(h => h.payment_status !== 'paid').length}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* ── List ── */}
      <div className={s.list}>
        {isLoading && (
          <div className={s.loading}>
            <div className={s.spinner} />{' '}{t("Loading equipment…")}{' '}</div>
        )}

        {!isLoading && filtered.length === 0 && (
          <div className={s.empty}>
            <div className={s.emptyIcon}>🚜</div>
            <div className={s.emptyTitle}>
              {filter === 'all' ? t('No equipment logged yet') : t('No {status} hires', { status: t(filter) })}
            </div>
            <div className={s.emptySub}>
              {filter === 'all'
                ? t('Track JCBs, mixers, vibrators and any hired machinery — log rates, hire periods and payments.')
                : t('Switch to "All" to see all records')}
            </div>
            {filter === 'all' && (
              <button className={s.emptyBtn} onClick={openAdd}>{t("+ Log First Hire")}</button>
            )}
          </div>
        )}

        {!isLoading && filtered.map(hire => (
          <HireCard
            key={hire.id}
            hire={hire}
            onEdit={openEdit}
            onPay={h => { setPayHire(h); setPayAmt('') }}
            onReturn={h => { setReturnHire(h); setReturnDate(todayISO()) }}
            onDelete={remove}
          />
        ))}
      </div>

      {/* ═══════════════ HIRE FORM SHEET ═══════════════ */}
      {showSheet && (
        <>
          <div className={s.overlay} onClick={() => setShowSheet(false)} />
          <div ref={hireDialogRef} className={s.sheet} role="dialog" aria-modal="true" aria-labelledby="equipment-hire-title" tabIndex={-1}>
            <div className={s.sheetHandle} />
            <div className={s.sheetHdr}>
              <h3 id="equipment-hire-title" className={s.sheetTitle}>{editId ? t('Edit Hire Record') : t('Log Equipment Hire')}</h3>
              <button className={s.sheetClose} aria-label={t("Close equipment hire dialog")} onClick={() => setShowSheet(false)}>✕</button>
            </div>

            <div className={s.sheetBody}>

              {/* Equipment type grid */}
              <div className={s.fieldGroup}>
                <label className={s.fieldLabel}>{t("Equipment Type")}</label>
                <div className={s.typeGrid}>
                  {EQ_TYPES.map(eq => (
                    <button
                      key={eq.id}
                      className={s.typeBtn + (form.equipment_type === eq.id ? ' ' + s.typeBtnOn : '')}
                      onClick={() => selectType(eq.id)}
                      style={form.equipment_type === eq.id
                        ? { borderColor: eq.color, background: eq.bg }
                        : {}
                      }
                    >
                      <span className={s.typeIcon}>{eq.icon}</span>
                      <span className={s.typeLabel}>{t(eq.label)}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Equipment name */}
              <div className={s.fieldGroup}>
                <label className={s.fieldLabel}>{t("Equipment Name")}</label>
                <input
                  className={s.inp}
                  placeholder={t("e.g. JCB 3DX, Schwing Stetter mixer…")}
                  value={form.equipment_name}
                  onChange={e => setF('equipment_name', e.target.value)}
                />
              </div>

              {/* Vendor */}
              <div className={s.fieldGroup}>
                <label className={s.fieldLabel}>{t("Vendor / Owner")}</label>
                <input
                  className={s.inp}
                  placeholder={t("Who owns this machine?")}
                  value={form.vendor_name}
                  onChange={e => setF('vendor_name', e.target.value)}
                />
              </div>

              {/* Dates */}
              <div className={s.row2}>
                <div className={s.fieldGroup} style={{ flex: 1 }}>
                  <label className={s.fieldLabel}>{t("Hire Start")}</label>
                  <input
                    type="date"
                    className={s.inp}
                    value={form.hire_start}
                    onChange={e => setF('hire_start', e.target.value)}
                  />
                </div>
                <div className={s.fieldGroup} style={{ flex: 1 }}>
                  <label className={s.fieldLabel}>
                    {form.is_ongoing ? t('End Date') : t('Hire End')}
                  </label>
                  <input
                    type="date"
                    className={s.inp}
                    value={form.hire_end}
                    disabled={form.is_ongoing}
                    onChange={e => setF('hire_end', e.target.value)}
                    style={form.is_ongoing ? { opacity: .45 } : {}}
                  />
                </div>
              </div>

              {/* Ongoing toggle */}
              <div className={s.fieldGroup}>
                <div className={s.toggleRow}>
                  <div>
                    <div className={s.toggleLabel}>{t("Still on site")}</div>
                    <div className={s.toggleSub}>{t("Machine hasn't been returned yet")}</div>
                  </div>
                  <button
                    className={s.toggle + (form.is_ongoing ? ' ' + s.toggleOn : '')}
                    onClick={() => setF('is_ongoing', !form.is_ongoing)}
                    aria-pressed={form.is_ongoing}
                  >
                    <span className={s.toggleThumb} />
                  </button>
                </div>
              </div>

              {/* Rate type */}
              <div className={s.fieldGroup}>
                <label className={s.fieldLabel}>{t("Rate Type")}</label>
                <div className={s.rateTypeTabs}>
                  {RATE_TYPES.map(rt => (
                    <button
                      key={rt.id}
                      className={s.rateTypeBtn + (form.rate_type === rt.id ? ' ' + s.rateTypeBtnOn : '')}
                      onClick={() => setF('rate_type', rt.id)}
                    >
                      {t(rt.label)}
                    </button>
                  ))}
                </div>
              </div>

              {/* Rate amount */}
              <div className={s.fieldGroup}>
                <label className={s.fieldLabel}>{t('Rate (₹ {period})', { period: t(form.rate_type === 'daily' ? 'Per Day' : form.rate_type === 'hourly' ? 'Per Hour' : 'Per Trip') })}</label>
                <input
                  type="number"
                  className={s.inp + ' ' + s.inpLarge}
                  placeholder={t("0")}
                  inputMode="decimal"
                  value={form.rate}
                  onChange={e => setF('rate', e.target.value)}
                />
              </div>

              {/* Units — shown if not auto-calculated */}
              {!form.is_ongoing && form.rate_type !== 'daily' && (
                <div className={s.fieldGroup}>
                  <label className={s.fieldLabel}>
                    {form.rate_type === 'hourly' ? t('Hours Used') : t('No. of Trips')}
                  </label>
                  <input
                    type="number"
                    className={s.inp}
                    placeholder={t("0")}
                    inputMode="decimal"
                    value={form.units_used}
                    onChange={e => setF('units_used', e.target.value)}
                  />
                </div>
              )}

              {/* Auto-units info for daily */}
              {!form.is_ongoing && form.rate_type === 'daily' && autoUnits !== null && (
                <div className={s.autoCalcBanner}>
                  📅 <strong>{autoUnits}{' '}{t("days")}</strong> · {isoToDisplay(form.hire_start)} → {isoToDisplay(form.hire_end)}{' '}{t("(inclusive)")}{' '}</div>
              )}

              {/* Total cost preview */}
              {!form.is_ongoing && effectiveUnits > 0 && parseFloat(form.rate) > 0 && (
                <div className={s.costPreview}>
                  <span className={s.costLabel}>{t("Total Cost")}</span>
                  <span className={s.costAmt}>{fmtAmt(totalCost)}</span>
                  <span className={s.costBreak}>{effectiveUnits} × {fmtAmt(parseFloat(form.rate))}</span>
                </div>
              )}

              {/* Amount paid */}
              <div className={s.fieldGroup}>
                <label className={s.fieldLabel}>{t("Amount Paid So Far ₹ (optional)")}</label>
                <input
                  type="number"
                  className={s.inp}
                  placeholder={t("0")}
                  inputMode="decimal"
                  value={form.paid_amount}
                  onChange={e => setF('paid_amount', e.target.value)}
                />
              </div>

              {/* Site / Project */}
              <div className={s.fieldGroup}>
                <label className={s.fieldLabel}>{t("Site / Project")}{' '}<span className={s.opt}>{t("(optional)")}</span></label>
                <input
                  className={s.inp}
                  placeholder={t("e.g. Plot 14 foundation work")}
                  value={form.site_project}
                  onChange={e => setF('site_project', e.target.value)}
                />
              </div>

              {/* Notes */}
              <div className={s.fieldGroup}>
                <label className={s.fieldLabel}>{t("Notes")}{' '}<span className={s.opt}>{t("(optional)")}</span></label>
                <input
                  className={s.inp}
                  placeholder={t("Any remarks…")}
                  value={form.notes}
                  onChange={e => setF('notes', e.target.value)}
                />
              </div>

            </div>

            <div className={s.sheetFooter}>
              <button className={s.cancelBtn} onClick={() => setShowSheet(false)}>{t("Cancel")}</button>
              <button className={s.saveBtn} onClick={handleSave} disabled={isSaving}>
                {isSaving ? t('Saving…') : editId ? t('Update') : t('Log Hire')}
              </button>
            </div>
          </div>
        </>
      )}

      {/* ═══════════════ PAYMENT SHEET ═══════════════ */}
      {payHire && (
        <>
          <div className={s.overlay} onClick={() => setPayHire(null)} />
          <div ref={paymentDialogRef} className={s.sheet + ' ' + s.sheetSm} role="dialog" aria-modal="true" aria-labelledby="equipment-payment-title" tabIndex={-1}>
            <div className={s.sheetHandle} />
            <div className={s.sheetHdr}>
              <h3 id="equipment-payment-title" className={s.sheetTitle}>{t("Record Payment")}</h3>
              <button className={s.sheetClose} aria-label={t("Close payment dialog")} onClick={() => setPayHire(null)}>✕</button>
            </div>
            <div className={s.sheetBody}>
              <div className={s.payInfo}>
                <div className={s.payInfoRow}>
                  <span>{t("Hire")}</span>
                  <span>{payHire.equipment_name}</span>
                </div>
                <div className={s.payInfoRow}>
                  <span>{t("Total Cost")}</span>
                  <span>{fmtAmt(payHire.total_cost)}</span>
                </div>
                <div className={s.payInfoRow}>
                  <span>{t("Paid")}</span>
                  <span style={{ color: '#15803d' }}>{fmtAmt(payHire.paid_amount)}</span>
                </div>
                <div className={s.payInfoDivider} />
                <div className={s.payInfoRow + ' ' + s.payInfoOutstanding}>
                  <span>{t("Outstanding")}</span>
                  <span>{fmtAmt(Math.max(0, payHire.total_cost - payHire.paid_amount))}</span>
                </div>
              </div>
              <div className={s.fieldGroup}>
                <label className={s.fieldLabel}>{t("Payment Amount ₹")}</label>
                <input
                  type="number"
                  className={s.inp + ' ' + s.inpLarge}
                  placeholder={Math.max(0, payHire.total_cost - payHire.paid_amount)}
                  inputMode="decimal"
                  value={payAmt}
                  onChange={e => setPayAmt(e.target.value)}
                  autoFocus
                />
                <button
                  className={s.fullPayLink}
                  onClick={() => setPayAmt(String(Math.max(0, payHire.total_cost - payHire.paid_amount)))}
                >{' '}{t("Pay full outstanding →")}{' '}</button>
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 700, marginTop: 10, cursor: 'pointer' }}>
                <input type="checkbox" checked={logEqExpense} onChange={e => setLogEqExpense(e.target.checked)} />
                <span>📋 {t('Also log as Expense entry')}</span>
              </label>
            </div>
            <div className={s.sheetFooter}>
              <button className={s.cancelBtn} onClick={() => setPayHire(null)}>{t("Cancel")}</button>
              <button className={s.saveBtn} onClick={handlePay} disabled={isPaying}>
                {isPaying ? t('Saving…') : t('💸 Record Payment')}
              </button>
            </div>
          </div>
        </>
      )}

      {/* ═══════════════ RETURN SHEET ═══════════════ */}
      {returnHire && (
        <>
          <div className={s.overlay} onClick={() => setReturnHire(null)} />
          <div ref={returnDialogRef} className={s.sheet + ' ' + s.sheetSm} role="dialog" aria-modal="true" aria-labelledby="equipment-return-title" tabIndex={-1}>
            <div className={s.sheetHandle} />
            <div className={s.sheetHdr}>
              <h3 id="equipment-return-title" className={s.sheetTitle}>{t("Mark as Returned")}</h3>
              <button className={s.sheetClose} aria-label={t("Close equipment return dialog")} onClick={() => setReturnHire(null)}>✕</button>
            </div>
            <div className={s.sheetBody}>
              <div className={s.returnInfo}>
                <span className={s.returnIcon}>{eqInfo(returnHire.equipment_type).icon}</span>
                <div>
                  <div className={s.returnName}>{returnHire.equipment_name}</div>
                  <div className={s.returnSub}>{t("Hired from")}{' '}{returnHire.hire_start}</div>
                </div>
              </div>
              <div className={s.fieldGroup} style={{ marginTop: 16 }}>
                <label className={s.fieldLabel}>{t("Return Date")}</label>
                <input
                  type="date"
                  className={s.inp}
                  value={returnDate}
                  min={returnHire.hire_start?.split('/').reverse().join('-')}
                  onChange={e => setReturnDate(e.target.value)}
                />
              </div>
              {returnDate && returnHire.rate_type === 'daily' && (() => {
                const days = calcDays(returnHire.hire_start.split('/').reverse().join('-'), returnDate)
                const cost = days * (returnHire.rate || 0)
                return (
                  <div className={s.autoCalcBanner}>
                    📅 <strong>{days}{' '}{t("days")}</strong>{' '}{t("→ Total:")}{' '}<strong>{fmtAmt(cost)}</strong>
                  </div>
                )
              })()}
            </div>
            <div className={s.sheetFooter}>
              <button className={s.cancelBtn} onClick={() => setReturnHire(null)}>{t("Cancel")}</button>
              <button className={s.saveBtn} onClick={handleReturn}>{' '}{t("🔙 Confirm Return")}{' '}</button>
            </div>
          </div>
        </>
      )}

    </div>
  )
}
