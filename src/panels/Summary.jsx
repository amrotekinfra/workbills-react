import { useI18n } from '../hooks/useI18n'
import { useMemo, useState } from 'react'
import { useStore, usePersistedStore, partnerConfig } from '../store'
import { pCode, pColor, pBg, getCatInfo, parseDate } from '../lib/supabase'
import ExpensePeriodClose from '../components/ExpensePeriodClose'
import s from './Summary.module.css'

/* ─── Money ──────────────────────────────────────────────────────────────── */
function Money({ amount, sym = '₹', size = 'md', className = '', style }) {
  const { t } = useI18n()
  const n = Math.round(amount || 0).toLocaleString('en-IN')
  return (
    <span className={`${s.money} ${s['sz_' + size]} ${className}`} style={style}>
      <span className={s.sym}>{sym}</span>
      <span className={s.num}>{n}</span>
    </span>
  )
}

/* ─── Sparkline ──────────────────────────────────────────────────────────── */
function Sparkline({ values, color = '#4ade80', width = 90, height = 36 }) {
  const { t } = useI18n()
  if (!values || values.length < 2) return null
  const max = Math.max(...values, 1)
  const pts = values.map((v, i) =>
    `${(i / (values.length - 1)) * width},${height - (v / max) * (height - 6) - 2}`
  ).join(' ')
  const area = `${pts} ${width},${height} 0,${height}`
  return (
    <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height}>
      <defs>
        <linearGradient id="sg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity=".3" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={area} fill="url(#sg)" />
      <polyline points={pts} fill="none" stroke={color}
        strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      <circle
        cx={(values.length - 1) / (values.length - 1) * width}
        cy={height - (values[values.length - 1] / max) * (height - 6) - 2}
        r="3.5" fill={color} />
    </svg>
  )
}

/* ─── Trend area chart ───────────────────────────────────────────────────── */
function TrendChart({ points, color = '#3a6652' }) {
  const { t } = useI18n()
  if (!points || points.length < 2) return null
  const W = 280, H = 60
  const maxY = Math.max(...points.map(p => p.y), 1)
  const mapped = points.map((p, i) => ({
    x: (i / (points.length - 1)) * W,
    y: H - (p.y / maxY) * (H - 8) - 4,
    label: p.label,
  }))
  const line  = mapped.map(p => `${p.x},${p.y}`).join(' ')
  const area  = `0,${H} ${line} ${W},${H}`
  const last  = mapped[mapped.length - 1]
  return (
    <div className={s.chartWrap}>
      <svg viewBox={`0 0 ${W} ${H}`} className={s.chartSvg} preserveAspectRatio="none">
        <defs>
          <linearGradient id="ag" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity=".22" />
            <stop offset="100%" stopColor={color} stopOpacity=".02" />
          </linearGradient>
        </defs>
        {[H * 0.25, H * 0.5, H * 0.75].map(y => (
          <line key={y} x1="0" y1={y} x2={W} y2={y}
            stroke="var(--border-3)" strokeWidth="1" />
        ))}
        <polygon points={area} fill="url(#ag)" />
        <polyline points={line} fill="none" stroke={color}
          strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        {mapped.map((p, i) => (
          <circle key={i} cx={p.x} cy={p.y} r={i === mapped.length - 1 ? 4 : 3}
            fill={color}
            stroke={i === mapped.length - 1 ? 'white' : 'none'}
            strokeWidth="2" />
        ))}
        {/* Tooltip on last point */}
        {last && (
          <>
            <rect x={last.x - 28} y={last.y - 22} width={56} height={17}
              rx="6" fill={color} />
            <text x={last.x} y={last.y - 9} fontSize="9.5" fill="white"
              textAnchor="middle"
              fontFamily="-apple-system,'Roboto',system-ui,sans-serif"
              fontWeight="700">
              {points[points.length - 1]?.labelShort || ''}
            </text>
          </>
        )}
      </svg>
      <div className={s.chartLabels}>
        {points.map((p, i) => <span key={i}>{p.label}</span>)}
      </div>
    </div>
  )
}

/* ─── Helpers ────────────────────────────────────────────────────────────── */
const PERIODS = [
  { v: 'all',   l: 'All Time'    },
  { v: 'month', l: 'This Month'  },
  { v: 'week',  l: 'Last 7 Days' },
]
const PIE = ['#3a6652','#ea580c','#7c3aed','#0891b2',
             '#dc2626','#16a34a','#e8920a','#9333ea',
             '#2563eb','#ca8a04','#0f766e','#be185d']

const fmtShort = (str, locale) => {
  if (!str) return ''
  const p = str.split('/')
  if (p.length !== 3) return str
  const d = new Date(+p[2], +p[1] - 1, +p[0])
  return isNaN(d) ? str : d.toLocaleDateString(`${locale}-IN`, { day: 'numeric', month: 'short' })
}
const fmtFull = (str, t, locale) => {
  if (!str) return ''
  const p = str.split('/')
  if (p.length !== 3) return str
  const d = new Date(+p[2], +p[1] - 1, +p[0])
  if (isNaN(d)) return str
  const now = new Date(); now.setHours(0, 0, 0, 0)
  const dd = new Date(d); dd.setHours(0, 0, 0, 0)
  const diff = Math.round((now - dd) / 86400000)
  if (diff === 0) return t('Today')
  if (diff === 1) return t('Yesterday')
  return d.toLocaleDateString(`${locale}-IN`, { weekday: 'short', day: 'numeric', month: 'short' })
}
const shortAmt = n => {
  if (!n) return '₹0'
  if (n >= 10000000) return `₹${(n / 10000000).toFixed(1)}Cr`
  if (n >= 100000)   return `₹${(n / 100000).toFixed(1)}L`
  if (n >= 1000)     return `₹${(n / 1000).toFixed(0)}K`
  return `₹${Math.round(n)}`
}

/* ─── Main ───────────────────────────────────────────────────────────────── */
export default function SummaryPanel() {
  const { t, locale } = useI18n()
  const { entries, customCats } = useStore()
  const { activeCompany }       = usePersistedStore()
  const cfg = partnerConfig(activeCompany)
  const sym = activeCompany?.currency === 'USD' ? '$'
            : activeCompany?.currency === 'EUR' ? '€' : '₹'

  const [period,    setPeriod]    = useState('all')
  const [expandCat, setExpandCat] = useState(null)
  const [expandDay, setExpandDay] = useState(null)
  const [openPtnr,  setOpenPtnr]  = useState(null)

  /* ── Filter ── */
  const periodEntries = useMemo(() => {
    const now = new Date()
    const ok  = entries.filter(e => e.status !== 'rejected')
    if (period === 'month') return ok.filter(e => {
      const d = parseDate(e.date)
      return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear()
    })
    if (period === 'week') {
      const w = new Date(now); w.setDate(now.getDate() - 7)
      return ok.filter(e => parseDate(e.date) >= w)
    }
    return ok
  }, [entries, period])

  const pendingEntries = periodEntries.filter(e => e.status === 'pending')
  const pendingAmount = pendingEntries.reduce((sum, entry) => sum + (entry.amount || 0), 0)
  const spendEntries = periodEntries.filter(e => e.status !== 'pending')
  const total   = spendEntries.reduce((t, e) => t + (e.amount || 0), 0)
  const days    = new Set(spendEntries.map(e => e.date)).size
  const avgDay  = days > 0 ? total / days : 0
  const avgEnt  = spendEntries.length > 0 ? total / spendEntries.length : 0

  /* ── By category ── */
  const byCat = useMemo(() => {
    const m = {}
    spendEntries.forEach(e => { m[e.category] = (m[e.category] || 0) + (e.amount || 0) })
    return Object.entries(m).sort((a, b) => b[1] - a[1])
  }, [spendEntries])

  /* ── By payee ── */
  const byPayee = useMemo(() => {
    const m = {}
    spendEntries.forEach(e => { if (e.person) m[e.person] = (m[e.person] || 0) + (e.amount || 0) })
    return Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, 5)
  }, [spendEntries])
  const maxPayee = byPayee[0]?.[1] || 1

  /* ── Busiest day ── */
  const busiestDay = useMemo(() => {
    const m = {}
    spendEntries.forEach(e => { m[e.date] = (m[e.date] || 0) + (e.amount || 0) })
    return Object.entries(m).sort((a, b) => b[1] - a[1])[0] || null
  }, [spendEntries])

  /* ── Cash % ── */
  const cashCount = spendEntries.filter(e => !e.pay_mode || e.pay_mode === 'Cash').length
  const cashPct   = spendEntries.length > 0 ? Math.round((cashCount / spendEntries.length) * 100) : 0

  /* ── Highest bill ── */
  const highest = useMemo(() =>
    spendEntries.length ? [...spendEntries].sort((a, b) => (b.amount || 0) - (a.amount || 0))[0] : null
  , [spendEntries])

  /* ── Spend trend: cumulative by day ── */
  const trendPoints = useMemo(() => {
    const dm = {}
    spendEntries.forEach(e => { dm[e.date] = (dm[e.date] || 0) + (e.amount || 0) })
    const sorted = Object.entries(dm).sort((a, b) => parseDate(a[0]) - parseDate(b[0]))
    let cum = 0
    return sorted.map(([date, amt]) => {
      cum += amt
      return { y: cum, label: fmtShort(date, locale), labelShort: shortAmt(cum) }
    })
  }, [spendEntries, locale])

  /* ── Sparkline (daily totals for hero) ── */
  const sparkVals = useMemo(() => {
    const dm = {}
    spendEntries.forEach(e => { dm[e.date] = (dm[e.date] || 0) + (e.amount || 0) })
    return Object.entries(dm).sort((a, b) => parseDate(a[0]) - parseDate(b[0])).map(([, v]) => v)
  }, [spendEntries])

  /* ── Partner totals ── */
  const partnerTotals = useMemo(() => {
    if (!cfg.isMulti) return []
    return cfg.partners.map((nm, i) => {
      const c   = pCode(i)
      const ent = spendEntries.filter(e => e.partner === c)
      const t   = ent.reduce((sum, e) => sum + (e.amount || 0), 0)
      const now = new Date()
      const byMonth = Array.from({ length: 3 }, (_, mi) => {
        const d = new Date(now.getFullYear(), now.getMonth() - (2 - mi), 1)
        const amt = ent.filter(e => {
          const ed = parseDate(e.date)
          return ed.getMonth() === d.getMonth() && ed.getFullYear() === d.getFullYear()
        }).reduce((sum, e) => sum + (e.amount || 0), 0)
        return { label: d.toLocaleString(`${locale}-IN`, { month: 'short' }), amt }
      })
      const cm = {}
      ent.forEach(e => { cm[e.category] = (cm[e.category] || 0) + (e.amount || 0) })
      const topCat = Object.entries(cm).sort((a, b) => b[1] - a[1])[0]
      const dm = {}
      ent.forEach(e => { dm[e.date] = (dm[e.date] || 0) + (e.amount || 0) })
      const dailyRows = Object.entries(dm)
        .sort((a, b) => parseDate(b[0]) - parseDate(a[0])).slice(0, 5)
      return { nm, c, t, pct: total > 0 ? (t / total) * 100 : 0, byMonth, topCat, dailyRows, count: ent.length }
    })
  }, [spendEntries, cfg, total, locale])

  /* ── Settlement ── */
  const settle = useMemo(() => {
    if (cfg.count !== 2 || partnerTotals.length < 2) return null
    const [a, b] = partnerTotals
    const d = a.t - b.t
    if (Math.abs(d) < 1) return { even: true }
    return { even: false, payer: d > 0 ? a.nm : b.nm, payerColor: d > 0 ? pColor(a.c) : pColor(b.c),
             receiver: d > 0 ? b.nm : a.nm, amt: Math.abs(d) }
  }, [partnerTotals, cfg])

  /* ── Running balance ── */
  const runBal = useMemo(() => {
    if (cfg.count !== 2) return []
    const pc0 = pCode(0), pc1 = pCode(1)
    const dm = {}
    spendEntries.forEach(e => {
      if (!dm[e.date]) dm[e.date] = { t0: 0, t1: 0 }
      if (e.partner === pc0) dm[e.date].t0 += e.amount || 0
      if (e.partner === pc1) dm[e.date].t1 += e.amount || 0
    })
    let cum0 = 0, cum1 = 0
    return Object.entries(dm)
      .sort((a, b) => parseDate(a[0]) - parseDate(b[0]))
      .map(([date, { t0, t1 }]) => {
        cum0 += t0; cum1 += t1
        return { date, c0: cum0, c1: cum1, diff: cum0 - cum1 }
      })
  }, [spendEntries, cfg])

  /* ── Recent ── */
  const recent = useMemo(() =>
    [...periodEntries].sort((a, b) => parseDate(b.date) - parseDate(a.date)).slice(0, 5)
  , [periodEntries])

  /* ── By day ── */
  const byDay = useMemo(() => {
    const m = {}
    spendEntries.forEach(e => { if (!m[e.date]) m[e.date] = []; m[e.date].push(e) })
    return Object.entries(m).sort((a, b) => parseDate(b[0]) - parseDate(a[0]))
  }, [spendEntries])
  const maxDayAmt = Math.max(...byDay.map(([, ents]) => ents.reduce((t, e) => t + (e.amount || 0), 0)), 1)

  /* ── Donut ── */
  const pieData = byCat.slice(0, 12).map(([n, a], i) => ({
    n, a, pct: total > 0 ? a / total : 0, color: PIE[i % PIE.length]
  }))

  /* ── Empty state ── */
  if (!entries.length) return (
    <div className={s.panel}>
      <ExpensePeriodClose />
      <div className={s.empty}>
        <div className={s.emptyIcon}>📊</div>
        <h3 className={s.emptyTitle}>{t("No data yet")}</h3>
        <p className={s.emptySub}>{t("Add your first expense to see your summary dashboard")}</p>
      </div>
    </div>
  )

  return (
    <div className={s.panel}>

      {/* ── PERIOD TABS ── */}
      <div className={s.tabs}>
        {PERIODS.map(p => (
          <button key={p.v}
            className={s.tab + (period === p.v ? ' ' + s.tabOn : '')}
            onClick={() => setPeriod(p.v)}>{t(p.l)}</button>
        ))}
      </div>
      <ExpensePeriodClose />

      {/* ══════════════════════════════════════════
          HERO — gradient card with sparkline
      ══════════════════════════════════════════ */}
      <div className={s.hero}>
        <div className={s.heroBg1} /><div className={s.heroBg2} />
        <div className={s.heroZ}>
          <div className={s.heroTop}>
            <div className={s.heroLeft}>
              <div className={s.heroLbl}>{t("Approved Spend")}</div>
              <Money amount={total} sym={sym} size="hero" className={s.heroAmt} />
              <div className={s.heroMeta}>
                <div className={s.heroSub}>
                  {spendEntries.length} {t(spendEntries.length === 1 ? 'entry' : 'entries')} ·{' '}
                  {t(period === 'month' ? 'this month' : period === 'week' ? 'last 7 days' : 'all time')}
                </div>
              </div>
            </div>
            {sparkVals.length >= 2 && (
              <div className={s.heroSpark}>
                <Sparkline values={sparkVals} color="#4ade80" width={88} height={36} />
                <div className={s.heroSparkLbl}>{t("spend trend")}</div>
              </div>
            )}
          </div>

          {/* Stat pills — number and label always separate elements */}
          <div className={s.heroPills}>
            <div className={s.pill}>
              <div className={s.pillVal}>{byCat.length}</div>
              <div className={s.pillLbl}>{t("Categories")}</div>
            </div>
            <div className={s.pill}>
              <div className={s.pillVal}>{days}</div>
              <div className={s.pillLbl}>{t("Active Days")}</div>
            </div>
            <div className={s.pill}>
              <div className={s.pillVal}>{spendEntries.length}</div>
              <div className={s.pillLbl}>{t("Entries")}</div>
            </div>
            <div className={s.pill}>
              <Money amount={avgDay} sym={sym} size="sm" className={s.pillAmt} />
              <div className={s.pillLbl}>{t("Avg / Day")}</div>
            </div>
          </div>
        </div>
      </div>

      {pendingEntries.length > 0 && (
        <div className={s.pendingSummary} role="status">
          <div className={s.pendingSummaryInfo}>
            <strong>{t('Awaiting approval')}</strong>
            <span>{t('{count} pending entries', { count: pendingEntries.length })}</span>
          </div>
          <div className={s.pendingSummaryAmount}>
            <Money amount={pendingAmount} sym={sym} size="sm" />
            <span>{t('Not included in approved spend')}</span>
          </div>
        </div>
      )}

      {/* Secondary metrics stay available without crowding the main summary. */}
      <details className={s.insights}>
        <summary className={s.insightsToggle}>{t('More insights')}</summary>
        <div className={s.kpiSection}>
          <div className={s.kpiBigRow}>
            <div className={s.kpiBig}>
              <div className={s.kpiBigAccent} style={{ background: PIE[0] }} />
              <div className={s.kpiIcon}>{getCatInfo(byCat[0]?.[0], customCats)?.e || '📦'}</div>
              <div className={s.kpiLbl}>{t("Top Category")}</div>
              <div className={s.kpiBigVal}>
                {byCat[0]?.[0]?.split(' & ')[0]?.split('/')[0]?.trim() || '—'}
              </div>
              <div className={s.kpiSub}>
                {byCat[0] ? `${shortAmt(byCat[0][1])} · ${Math.round((byCat[0][1]/total)*100)}%` : '—'}
              </div>
            </div>
            <div className={s.kpiBig}>
              <div className={s.kpiBigAccent} style={{ background: '#e8920a' }} />
              <div className={s.kpiIcon}>📅</div>
              <div className={s.kpiLbl}>{t("Busiest Day")}</div>
              <div className={s.kpiBigVal}>{busiestDay ? fmtShort(busiestDay[0], locale) : '—'}</div>
              <div className={s.kpiSub}>
                {busiestDay ? `${shortAmt(busiestDay[1])} · ${t('{count} day', { count: 1 })}` : '—'}
              </div>
            </div>
          </div>

          <div className={s.kpiSmRow}>
            <div className={s.kpiSm}>
              <div className={s.kpiIcon}>📋</div>
              <div className={s.kpiLbl}>{t("Avg / Entry")}</div>
              <Money amount={avgEnt} sym={sym} size="sm" className={s.kpiSmVal} />
              <div className={s.kpiSub}>{spendEntries.length}{' '}{t("entries")}</div>
            </div>
            <div className={s.kpiSm}>
              <div className={s.kpiIcon}>💵</div>
              <div className={s.kpiLbl}>{t("Cash %")}</div>
              <div className={s.kpiSmVal}>{cashPct}%</div>
              <div className={s.kpiSub}>{cashCount}{' '}{t("of")}{' '}{spendEntries.length}</div>
            </div>
            <div className={s.kpiSm}>
              <div className={s.kpiIcon}>🔥</div>
              <div className={s.kpiLbl}>{t("Highest Bill")}</div>
              <Money amount={highest?.amount || 0} sym={sym} size="sm" className={s.kpiSmVal} />
              <div className={s.kpiSub}>{highest?.person || '—'}</div>
            </div>
          </div>
        </div>
      </details>

      {/* ══════════════════════════════════════════
          PARTNER BREAKDOWN (only when multi)
      ══════════════════════════════════════════ */}
      {cfg.isMulti && partnerTotals.length > 0 && (
        <div className={`${s.section} ${s.partnerSection}`}>
          <div className={s.secHdr}>
            <span className={s.secTitle}>{t("Partner Breakdown")}</span>
            <span className={s.secHint}>{t("tap to expand monthly detail")}</span>
          </div>

          <div className={s.partnerGrid}>
            {partnerTotals.map(pt => (
              <div key={pt.c}
                className={s.pcard + (openPtnr === pt.c ? ' ' + s.pcardOpen : '')}
                onClick={() => setOpenPtnr(openPtnr === pt.c ? null : pt.c)}>
                <div className={s.pcardBar} style={{ background: pColor(pt.c) }} />
                <div className={s.pcardMain}>
                  <div className={s.pcardTop}>
                    <div className={s.pcardAv} style={{ background: pColor(pt.c) }}>
                      {pt.nm.charAt(0)}
                    </div>
                    <div className={s.pcardInfo}>
                      <div className={s.pcardName}>{pt.nm}</div>
                      <div className={s.pcardMeta}>{pt.count}{' '}{t("entries")}</div>
                    </div>
                    <div className={s.pcardPct} style={{ color: pColor(pt.c) }}>
                      {pt.pct.toFixed(1)}%
                    </div>
                  </div>
                  <Money amount={pt.t} sym={sym} size="lg"
                    className={s.pcardAmt} style={{ color: pColor(pt.c) }} />
                  <div className={s.pcardTrack}>
                    <div className={s.pcardFill}
                      style={{ width: `${pt.pct}%`, background: pColor(pt.c) }} />
                  </div>
                </div>

                {openPtnr === pt.c && (
                  <div className={s.pcardDrill}>
                    <div className={s.drillLbl}>{t("Monthly Totals")}</div>
                    <div className={s.monthCells}>
                      {pt.byMonth.map((m, i) => (
                        <div key={i} className={s.mcell}
                          style={{ borderTop: `3px solid ${m.amt > 0 ? pColor(pt.c) : 'var(--border-2)'}` }}>
                          <div className={s.mcellLbl}>{m.label}</div>
                          <Money amount={m.amt} sym={sym} size="xs"
                            style={{ color: m.amt > 0 ? pColor(pt.c) : 'var(--txt4)' }} />
                        </div>
                      ))}
                    </div>
                    {pt.dailyRows.length > 0 && (
                      <>
                        <div className={s.drillLbl} style={{ marginTop: 10 }}>{t("Daily")}</div>
                        {pt.dailyRows.map(([date, amt]) => (
                          <div key={date} className={s.drillRow}>
                            <span className={s.drillDate}>{fmtShort(date, locale)}</span>
                            <div className={s.drillTrack}>
                              <div className={s.drillFill}
                                style={{ width: `${(amt / (pt.t || 1)) * 100}%`, background: pColor(pt.c) }} />
                            </div>
                            <Money amount={amt} sym={sym} size="xs" />
                          </div>
                        ))}
                      </>
                    )}
                    {pt.topCat && (
                      <div className={s.drillTopCat}
                        style={{ background: pBg(pt.c), borderLeft: `3px solid ${pColor(pt.c)}` }}>
                        <span>{getCatInfo(pt.topCat[0], customCats)?.e || '📦'}</span>
                        <span className={s.dtcName}>{pt.topCat[0]}</span>
                        <Money amount={pt.topCat[1]} sym={sym} size="xs" />
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>

          {settle && (
            <div className={s.settle + ' ' + (settle.even ? s.settleGreen : s.settleAmber)}>
              {settle.even ? (
                <>
                  <span>{t("✅ All settled — both partners spent equally")}</span>
                  <span className={s.settleZero}>{t("₹0 due")}</span>
                </>
              ) : (
                <>
                  <div>
                    <div className={s.settleLbl}>{t("Settlement Required")}</div>
                    <div className={s.settleMsg}>
                      <strong>{settle.receiver}</strong>{' '}{t("owes")}{' '}<strong>{settle.payer}</strong>
                    </div>
                  </div>
                  <Money amount={settle.amt} sym={sym} size="lg" className={s.settleAmt} />
                </>
              )}
            </div>
          )}

          {runBal.length > 0 && (
            <div className={s.runWrap}>
              <div className={s.runHdr}>{t("Running balance (last")}{' '}{Math.min(runBal.length, 8)}{' '}{t("days)")}</div>
              <div className={s.runTable}>
                <div className={s.runHead}>
                  <span>{t("Date")}</span>
                  <span style={{ color: pColor(pCode(0)) }}>{cfg.partners[0]}</span>
                  <span style={{ color: pColor(pCode(1)) }}>{cfg.partners[1]}</span>
                  <span>{t("Balance")}</span>
                </div>
                {runBal.slice(-8).map(({ date, c0, c1, diff }) => (
                  <div key={date} className={s.runRow}>
                    <span className={s.runDate}>{fmtShort(date, locale)}</span>
                    <span style={{ color: pColor(pCode(0)), fontWeight: 700, fontSize: 12, fontFamily: 'var(--ff-num)', fontVariantNumeric: 'tabular-nums' }}>{shortAmt(c0)}</span>
                    <span style={{ color: pColor(pCode(1)), fontWeight: 700, fontSize: 12, fontFamily: 'var(--ff-num)', fontVariantNumeric: 'tabular-nums' }}>{shortAmt(c1)}</span>
                    <span className={s.runDiff + ' ' + (diff === 0 ? s.runEven : diff > 0 ? s.runPos : s.runNeg)}>
                      {diff === 0 ? '✅' : (diff > 0 ? cfg.partners[0] : cfg.partners[1]) + ' +' + shortAmt(Math.abs(diff))}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ══════════════════════════════════════════
          2-COL: Categories LEFT · Payees RIGHT
      ══════════════════════════════════════════ */}
      <div className={s.twoCol}>

        {/* ── Category visual bars ── */}
        <div className={s.colLeft}>
          <div className={s.secHdr}>
            <span className={s.secTitle}>{t("Spend by Category")}</span>
            <span className={s.secHint}>{t("tap to expand")}</span>
          </div>

          {/* Mini donut */}
          {pieData.length > 0 && (
            <div className={s.donutRow}>
              {(() => {
                const R = 44, CX = 50, CY = 50, SW = 12
                let ang = 0
                const arc = (st, en) => {
                  if (en - st >= 2 * Math.PI) en = st + 2 * Math.PI - 0.001
                  const x1 = CX + R * Math.cos(st - Math.PI / 2)
                  const y1 = CY + R * Math.sin(st - Math.PI / 2)
                  const x2 = CX + R * Math.cos(en - Math.PI / 2)
                  const y2 = CY + R * Math.sin(en - Math.PI / 2)
                  return `M${x1} ${y1} A${R} ${R} 0 ${en - st > Math.PI ? 1 : 0} 1 ${x2} ${y2}`
                }
                return (
                  <div className={s.donutSmall}>
                    <svg viewBox="0 0 100 100" width="80" height="80">
                      <circle cx={CX} cy={CY} r={R} fill="none" stroke="var(--border-3)" strokeWidth={SW} />
                      {pieData.map((d, i) => {
                        const a = d.pct * 2 * Math.PI; const st = ang; ang += a
                        return <path key={i} d={arc(st, ang)} fill="none"
                          stroke={d.color} strokeWidth={SW} strokeLinecap="round" />
                      })}
                    </svg>
                    <div className={s.donutSmallMid}>
                      <Money amount={total} sym={sym} size="xs" />
                      <div className={s.donutSmallLbl}>{t("total")}</div>
                    </div>
                  </div>
                )
              })()}
              {/* Legend pills */}
              <div className={s.donutLegend}>
                {pieData.slice(0, 4).map((d, i) => (
                  <div key={i} className={s.legendPill}>
                    <span className={s.legendDot} style={{ background: d.color }} />
                    <span>{t(byCat[i]?.[0] || '')}</span>
                    <span className={s.legendPct}>{Math.round(d.pct * 100)}%</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Category rows with progress bars */}
          {byCat.map(([cat, amt], i) => {
            const pct    = total > 0 ? (amt / total) * 100 : 0
            const color  = PIE[i % PIE.length]
            const ci     = getCatInfo(cat, customCats)
            const isOpen = expandCat === cat
            const catEnt = spendEntries.filter(e => e.category === cat)
              .sort((a, b) => parseDate(b.date) - parseDate(a.date))

            return (
              <div key={cat} className={s.catItem}>
                <button
                  className={s.catRow + (isOpen ? ' ' + s.catRowOpen : '')}
                  onClick={() => setExpandCat(isOpen ? null : cat)}>
                  <div className={s.catEmoji} style={{ background: color + '18', color }}>
                    {ci?.e || '📦'}
                  </div>
                  <div className={s.catMid}>
                    <div className={s.catName}>{t(cat)}</div>
                    <div className={s.catBarWrap}>
                      <div className={s.catBarFill}
                        style={{ width: `${pct}%`, background: color }} />
                    </div>
                  </div>
                  <div className={s.catRight}>
                    <Money amount={amt} sym={sym} size="sm" className={s.catAmt} />
                    <div className={s.catPct}>{Math.round(pct)}%</div>
                  </div>
                  <span className={s.chev + (isOpen ? ' ' + s.chevOpen : '')}>›</span>
                </button>

                {isOpen && (
                  <div className={s.catExpand}>
                    {catEnt.map(e => (
                      <div key={e.id} className={s.catEntry}>
                        <div className={s.catEntryDot} style={{ background: color }} />
                        <div className={s.catEntryMid}>
                          <div className={s.catEntryPerson}>{e.person}</div>
                          <div className={s.catEntryMeta}>
                            {fmtShort(e.date, locale)}
                            {e.description ? ' · ' + e.description : ''}
                            {cfg.isMulti && e.partner && (
                              <span className={s.partnerBadge}
                                style={{ background: pBg(e.partner), color: pColor(e.partner) }}>
                                {e.partner}
                              </span>
                            )}
                          </div>
                        </div>
                        <Money amount={e.amount} sym={sym} size="xs" />
                      </div>
                    ))}
                    <div className={s.catFoot}>
                      <span>{catEnt.length}{' '}{t("entries")}</span>
                      <Money amount={amt} sym={sym} size="sm" />
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>

        {/* ── Top payees + Trend chart ── */}
        <div className={s.colRight}>

          <div className={s.secHdr}>
            <span className={s.secTitle}>{t("Top Payees")}</span>
            <span className={s.secHint}>{t("by total spend")}</span>
          </div>
          <div className={s.payees}>
            {byPayee.length === 0
              ? <div className={s.noData}>{t("No entries yet")}</div>
              : byPayee.map(([person, amt], i) => (
                <div key={person} className={s.payeeRow}>
                  <div className={s.payeeAv}
                    style={{ background: PIE[i % PIE.length] }}>
                    {person.charAt(0).toUpperCase()}
                  </div>
                  <div className={s.payeeInfo}>
                    <div className={s.payeeName}>{person}</div>
                    <div className={s.payeeMeta}>
                      {spendEntries.filter(e => e.person === person).length}{' '}{t("entries")}{' '}</div>
                  </div>
                  <div className={s.payeeBarWrap}>
                    <div className={s.payeeBar}
                      style={{ width: `${(amt / maxPayee) * 100}%`, background: PIE[i % PIE.length] + '50' }} />
                  </div>
                  <Money amount={amt} sym={sym} size="sm" className={s.payeeAmt} />
                </div>
              ))
            }
          </div>

          {/* Spend Trend chart */}
          {trendPoints.length >= 2 && (
            <>
              <div className={s.secHdr} style={{ marginTop: 8 }}>
                <span className={s.secTitle}>{t("Spend Trend")}</span>
                <span className={s.secHint}>{t("cumulative total")}</span>
              </div>
              <TrendChart points={trendPoints} color="#3a6652" />
            </>
          )}

          {/* Recent Activity */}
          <div className={s.secHdr} style={{ marginTop: 8 }}>
            <span className={s.secTitle}>{t("Recent Activity")}</span>
            <span className={s.secHint}>{recent.length}{' '}{t("latest")}</span>
          </div>
          <div className={s.timeline}>
            {recent.map((e, i) => {
              const ci    = getCatInfo(e.category, customCats)
              const color = PIE[byCat.findIndex(([c]) => c === e.category) % PIE.length] || '#888'
              return (
                <div key={e.id} className={s.tlItem}>
                  <div className={s.tlTrack}>
                    <div className={s.tlDot} style={{ background: color + '18', color }}>
                      {ci?.e || '📦'}
                    </div>
                    {i < recent.length - 1 && <div className={s.tlLine} />}
                  </div>
                  <div className={s.tlBody}>
                    <div className={s.tlHead}>
                      <div className={s.tlPerson}>{e.person || '—'}</div>
                      <Money amount={e.amount} sym={sym} size="sm" />
                    </div>
                    <div className={s.tlMeta}>
                      <span className={s.tlCat} style={{ background: color + '18', color }}>
                        {t(e.category)}
                      </span>
                      {e.pay_mode && <span className={s.tlMode}>{t(e.pay_mode)}</span>}
                      {e.status === 'pending' && (
                        <span className={s.pendingTag}>{t('Awaiting approval')}</span>
                      )}
                      {cfg.isMulti && e.partner && (
                        <span className={s.partnerBadge}
                          style={{ background: pBg(e.partner), color: pColor(e.partner) }}>
                          {e.partner}
                        </span>
                      )}
                      <span className={s.tlDate}>{fmtShort(e.date, locale)}</span>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>

        </div>
      </div>

      {/* ══════════════════════════════════════════
          BY DAY — card grid at bottom
      ══════════════════════════════════════════ */}
      <div className={`${s.section} ${s.daySection}`} style={{ marginTop: 10 }}>
        <div className={s.secHdr}>
          <span className={s.secTitle}>{t("By Day")}</span>
          <span className={s.secHint}>{t("tap any card to expand")}</span>
        </div>
        <div className={s.dayGrid}>
          {byDay.map(([date, dayEnt]) => {
            const dayTot = dayEnt.reduce((t, e) => t + (e.amount || 0), 0)
            const isOpen = expandDay === date
            const barW   = Math.max((dayTot / maxDayAmt) * 100, 4)
            return (
              <div key={date} className={s.dayCard + (isOpen ? ' ' + s.dayCardOpen : '')}>
                <button className={s.dayCardBtn} onClick={() => setExpandDay(isOpen ? null : date)}>
                  <div className={s.dayCardTop}>
                    <div className={s.dayDate}>{fmtFull(date, t, locale)}</div>
                    <div className={s.dayCt}>{dayEnt.length} {t(dayEnt.length === 1 ? 'entry' : 'entries')}</div>
                  </div>
                  <Money amount={dayTot} sym={sym} size="md" className={s.dayAmt} />
                  <div className={s.dayBarWrap}>
                    <div className={s.dayBarFill} style={{ width: `${barW}%` }} />
                  </div>
                </button>

                {isOpen && (
                  <div className={s.dayExpand}>
                    {[...dayEnt].sort((a, b) => (b.amount || 0) - (a.amount || 0)).map(e => {
                      const ci    = getCatInfo(e.category, customCats)
                      const color = PIE[byCat.findIndex(([c]) => c === e.category) % PIE.length] || '#888'
                      return (
                        <div key={e.id} className={s.dayEntry}>
                          <div className={s.dayEntryEmoji} style={{ background: color + '18', color }}>
                            {ci?.e || '📦'}
                          </div>
                          <div className={s.dayEntryMid}>
                            <div className={s.dayEntryPerson}>{e.person}</div>
                            <div className={s.dayEntryMeta}>{t(e.category)}</div>
                          </div>
                          {cfg.isMulti && e.partner && (
                            <span className={s.partnerBadge}
                              style={{ background: pBg(e.partner), color: pColor(e.partner) }}>
                              {e.partner}
                            </span>
                          )}
                          <Money amount={e.amount} sym={sym} size="sm" />
                        </div>
                      )
                    })}
                    <div className={s.dayFoot}>
                      <span>{t("Day total")}</span>
                      <Money amount={dayTot} sym={sym} size="sm" />
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>

    </div>
  )
}
