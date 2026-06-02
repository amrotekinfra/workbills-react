import { useMemo, useState } from 'react'
import { useStore, usePersistedStore, partnerConfig } from '../store'
import { pCode, pColor, pBg, SYS_CATS, getCatInfo, parseDate } from '../lib/supabase'
import s from './Summary.module.css'

/* ─────────────────────────────────────────────────────────────────────────────
   MONEY COMPONENT — the key fix.
   Separates ₹ symbol (dimmer, smaller) from the numeric value (tabular, system
   font, bold). Matches how Stripe / Razorpay / Apple Wallet display amounts.
───────────────────────────────────────────────────────────────────────────── */
function Money({ amount, className = '', sym = '₹', size = 'md' }) {
  const rounded = Math.round(amount || 0)
  const str = rounded.toLocaleString('en-IN')
  return (
    <span className={`${s.money} ${s['money_' + size]} ${className}`}>
      <span className={s.moneySym}>{sym}</span>
      <span className={s.moneyVal}>{str}</span>
    </span>
  )
}

/* ─────────────────────────────────────────────────────────────────────────────
   DONUT CHART
───────────────────────────────────────────────────────────────────────────── */
const PIE_CLR = [
  '#3a6652','#ea580c','#7c3aed','#0891b2',
  '#dc2626','#16a34a','#e8920a','#9333ea',
  '#2563eb','#ca8a04','#0f766e','#be185d',
  '#92400e','#1d4ed8',
]

function DonutChart({ data, total, sym }) {
  const R=76, CX=88, CY=88, SW=20
  let ang = 0
  const arc = (start, end) => {
    if (end - start >= 2 * Math.PI) end = start + 2 * Math.PI - 0.001
    const x1 = CX + R * Math.cos(start - Math.PI / 2)
    const y1 = CY + R * Math.sin(start - Math.PI / 2)
    const x2 = CX + R * Math.cos(end   - Math.PI / 2)
    const y2 = CY + R * Math.sin(end   - Math.PI / 2)
    return `M${x1} ${y1} A${R} ${R} 0 ${end - start > Math.PI ? 1 : 0} 1 ${x2} ${y2}`
  }
  return (
    <div className={s.donutWrap}>
      <div className={s.donutContainer}>
        <svg viewBox="0 0 176 176" className={s.donutSvg}>
          {data.map(d => {
            const a = d.pct * 2 * Math.PI
            const s2 = ang; ang += a
            return (
              <path key={d.n} d={arc(s2, ang)} fill="none"
                stroke={d.color} strokeWidth={SW}
                strokeLinecap="round"
                style={{ filter: `drop-shadow(0 2px 4px ${d.color}44)` }}
              />
            )
          })}
          {/* track */}
          <circle cx={CX} cy={CY} r={R} fill="none" stroke="#f0ece6" strokeWidth={SW}
            style={{ zIndex: -1 }} />
        </svg>
        <div className={s.donutCenter}>
          <Money amount={total} sym={sym} size="sm" />
          <div className={s.donutLbl}>Total</div>
        </div>
      </div>
    </div>
  )
}

/* ─────────────────────────────────────────────────────────────────────────────
   SPARKLINE — tiny inline chart for trends
───────────────────────────────────────────────────────────────────────────── */
function Sparkline({ values, color = '#3a6652', height = 28 }) {
  if (!values || values.length < 2) return null
  const max = Math.max(...values, 1)
  const W = 64, H = height
  const pts = values.map((v, i) =>
    `${(i / (values.length - 1)) * W},${H - (v / max) * (H - 4) - 2}`
  ).join(' ')
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className={s.sparkline}>
      <polyline points={pts} fill="none" stroke={color} strokeWidth="2"
        strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={(values.length - 1) / (values.length - 1) * W}
        cy={H - (values[values.length - 1] / max) * (H - 4) - 2}
        r="3" fill={color} />
    </svg>
  )
}

/* ─────────────────────────────────────────────────────────────────────────────
   HELPERS
───────────────────────────────────────────────────────────────────────────── */
const PERIODS = [
  { v: 'all',   l: 'All Time'    },
  { v: 'month', l: 'This Month'  },
  { v: 'week',  l: 'Last 7 Days' },
]

const fmtDay = str => {
  if (!str) return ''
  const p = str.split('/')
  if (p.length !== 3) return str
  const dt = new Date(+p[2], +p[1] - 1, +p[0])
  if (isNaN(dt.getTime())) return str
  const now = new Date(); now.setHours(0, 0, 0, 0)
  const d   = new Date(dt); d.setHours(0, 0, 0, 0)
  const diff = Math.round((now - d) / 86400000)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Yesterday'
  return dt.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
}

const fmtShort = str => {
  if (!str) return ''
  const p = str.split('/')
  if (p.length !== 3) return str
  const dt = new Date(+p[2], +p[1] - 1, +p[0])
  return isNaN(dt.getTime()) ? str
    : dt.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
}

/* ─────────────────────────────────────────────────────────────────────────────
   MAIN COMPONENT
───────────────────────────────────────────────────────────────────────────── */
export default function SummaryPanel() {
  const { entries, customCats } = useStore()
  const { activeCompany }       = usePersistedStore()
  const config = partnerConfig(activeCompany)
  const sym    = activeCompany?.currency === 'USD' ? '$'
               : activeCompany?.currency === 'EUR' ? '€' : '₹'

  const [period,     setPeriod]     = useState('all')
  const [expandCat,  setExpandCat]  = useState(null)
  const [expandDay,  setExpandDay]  = useState(null)
  const [partnerTab, setPartnerTab] = useState(null)

  /* ── Filter by period ── */
  const src = useMemo(() => {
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

  const real     = src.filter(e => e.category !== 'Advance / Hand Loan')
  const advances = src.filter(e => e.category === 'Advance / Hand Loan')
  const advTotal = advances.reduce((t, e) => t + (e.amount || 0), 0)
  const total    = real.reduce((t, e) => t + (e.amount || 0), 0)

  /* ── Category totals ── */
  const byCat = useMemo(() => {
    const m = {}
    real.forEach(e => { m[e.category] = (m[e.category] || 0) + (e.amount || 0) })
    return Object.entries(m).sort((a, b) => b[1] - a[1])
  }, [real])

  const pieData = byCat.slice(0, 14).map(([n, a], i) => ({
    n, a, pct: total > 0 ? a / total : 0, color: PIE_CLR[i % PIE_CLR.length]
  }))

  /* ── Active days ── */
  const activeDays = new Set(real.map(e => e.date)).size
  const avgPerDay  = activeDays > 0 ? total / activeDays : 0

  /* ── Partner totals ── */
  const partnerTotals = useMemo(() => {
    if (!config.isMulti) return []
    return config.partners.map((nm, i) => {
      const c   = pCode(i)
      const ent = real.filter(e => e.partner === c)
      const t   = ent.reduce((s, e) => s + (e.amount || 0), 0)
      const pct = total > 0 ? (t / total) * 100 : 0
      const now = new Date()

      // Last 8 weeks for sparkline
      const byWeek = Array.from({ length: 8 }, (_, wi) => {
        const end   = new Date(now); end.setDate(now.getDate() - wi * 7)
        const start = new Date(end); start.setDate(end.getDate() - 6)
        return ent
          .filter(e => { const d = parseDate(e.date); return d >= start && d <= end })
          .reduce((s, e) => s + (e.amount || 0), 0)
      }).reverse()

      // Last 3 months
      const byMonth = Array.from({ length: 3 }, (_, mi) => {
        const d = new Date(now.getFullYear(), now.getMonth() - mi, 1)
        return {
          label: d.toLocaleString('en-IN', { month: 'short' }),
          amount: ent.filter(e => {
            const ed = parseDate(e.date)
            return ed.getMonth() === d.getMonth() && ed.getFullYear() === d.getFullYear()
          }).reduce((s, e) => s + (e.amount || 0), 0)
        }
      }).reverse()

      // Top category
      const catMap = {}
      ent.forEach(e => { catMap[e.category] = (catMap[e.category] || 0) + (e.amount || 0) })
      const topCat = Object.entries(catMap).sort((a, b) => b[1] - a[1])[0]

      // Daily rows
      const dailyMap = {}
      ent.forEach(e => { dailyMap[e.date] = (dailyMap[e.date] || 0) + (e.amount || 0) })
      const dailyRows = Object.entries(dailyMap)
        .sort((a, b) => parseDate(b[0]) - parseDate(a[0]))
        .slice(0, 8)

      return { nm, c, t, pct, byWeek, byMonth, topCat, dailyRows, entryCount: ent.length }
    })
  }, [real, config, total, period])

  /* ── Settlement ── */
  const settle = useMemo(() => {
    if (config.count !== 2) return null
    const [a, b] = partnerTotals
    if (!a || !b) return null
    const d = a.t - b.t
    if (Math.abs(d) < 1) return { even: true }
    return { even: false, payer: d > 0 ? a.nm : b.nm, receiver: d > 0 ? b.nm : a.nm, amt: Math.abs(d) }
  }, [partnerTotals, config])

  /* ── By day ── */
  const byDay = useMemo(() => {
    const m = {}
    src.forEach(e => { if (!m[e.date]) m[e.date] = []; m[e.date].push(e) })
    return Object.entries(m).sort((a, b) => parseDate(b[0]) - parseDate(a[0]))
  }, [src])

  /* ── Recent activity (last 5 unique entries) ── */
  const recentActivity = useMemo(() =>
    [...src].sort((a, b) => parseDate(b.date) - parseDate(a.date)).slice(0, 6)
  , [src])

  if (entries.length === 0) return (
    <div className={s.emptyState}>
      <div className={s.emptyIcon}>📊</div>
      <h3>No data yet</h3>
      <p>Add your first expense entry to see your summary dashboard</p>
    </div>
  )

  return (
    <div className={s.panel}>

      {/* ── Period tabs ── */}
      <div className={s.tabs}>
        {PERIODS.map(p => (
          <button key={p.v}
            className={s.tab + (period === p.v ? ' ' + s.tabActive : '')}
            onClick={() => setPeriod(p.v)}>
            {p.l}
          </button>
        ))}
      </div>

      {/* ── HERO CARD ── */}
      <div className={s.hero}>
        <div className={s.heroBg} />
        <div className={s.heroContent}>
          <div className={s.heroLeft}>
            <div className={s.heroLabel}>Total Spend</div>
            <div className={s.heroAmount}>
              <Money amount={total} sym={sym} size="hero" />
            </div>
            <div className={s.heroSub}>
              {real.length} {real.length === 1 ? 'entry' : 'entries'} ·{' '}
              {period === 'month' ? 'this month' : period === 'week' ? 'last 7 days' : 'all time'}
            </div>
          </div>

          <div className={s.heroStats}>
            <div className={s.heroStat}>
              <div className={s.heroStatVal}>{byCat.length}</div>
              <div className={s.heroStatLbl}>Categories</div>
            </div>
            <div className={s.heroStatDivider} />
            <div className={s.heroStat}>
              <div className={s.heroStatVal}>{activeDays}</div>
              <div className={s.heroStatLbl}>Active Days</div>
            </div>
            {advTotal > 0 && (
              <>
                <div className={s.heroStatDivider} />
                <div className={s.heroStat}>
                  <Money amount={advTotal} sym={sym} size="sm"
                    className={s.heroStatAmber} />
                  <div className={s.heroStatLbl}>Advances</div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* ── KPI CARDS ROW ── */}
      <div className={s.kpiRow}>
        {[
          {
            icon: getCatInfo(byCat[0]?.[0], customCats)?.e || '📦',
            label: 'Top Category',
            val: byCat[0]?.[0]?.split(' & ')[0]?.split(' / ')[0] || '—',
            sub: byCat[0] ? <Money amount={byCat[0][1]} sym={sym} size="sm" /> : '—',
            accent: PIE_CLR[0],
          },
          {
            icon: '📈',
            label: 'Avg per Day',
            val: <Money amount={avgPerDay} sym={sym} size="md" />,
            sub: `over ${activeDays} day${activeDays !== 1 ? 's' : ''}`,
            accent: '#3a6652',
          },
          {
            icon: '📋',
            label: 'Total Entries',
            val: real.length,
            sub: 'approved expenses',
            accent: '#7c3aed',
          },
          {
            icon: '💸',
            label: 'Advances',
            val: <Money amount={advTotal} sym={sym} size="md" />,
            sub: `${advances.length} hand loan${advances.length !== 1 ? 's' : ''}`,
            accent: '#dc2626',
          },
        ].map((k, i) => (
          <div key={i} className={s.kpiCard}>
            <div className={s.kpiAccent} style={{ background: k.accent }} />
            <div className={s.kpiIcon}>{k.icon}</div>
            <div className={s.kpiLabel}>{k.label}</div>
            <div className={s.kpiVal}>{k.val}</div>
            <div className={s.kpiSub}>{k.sub}</div>
          </div>
        ))}
      </div>

      {/* ── PARTNER BREAKDOWN ── */}
      {config.isMulti && partnerTotals.length > 0 && (
        <section className={s.section}>
          <div className={s.sectionHdr}>
            <span className={s.sectionTitle}>Partner Breakdown</span>
            <span className={s.sectionHint}>tap for details</span>
          </div>

          <div className={s.partnerGrid}>
            {partnerTotals.map(({ nm, c, t, pct, byWeek, entryCount }) => (
              <div key={c}
                className={s.partnerCard + (partnerTab === c ? ' ' + s.partnerCardOpen : '')}
                onClick={() => setPartnerTab(partnerTab === c ? null : c)}>

                {/* Top accent bar */}
                <div className={s.partnerAccent} style={{ background: pColor(c) }} />

                <div className={s.partnerTop}>
                  {/* Avatar */}
                  <div className={s.partnerAvatar}
                    style={{ background: `linear-gradient(135deg, ${pColor(c)}, ${pColor(c)}bb)` }}>
                    {nm.charAt(0).toUpperCase()}
                  </div>
                  <div className={s.partnerInfo}>
                    <div className={s.partnerName}>{nm}</div>
                    <div className={s.partnerMeta}>{entryCount} entries</div>
                  </div>
                  {/* Sparkline */}
                  <Sparkline values={byWeek} color={pColor(c)} height={28} />
                </div>

                <div className={s.partnerAmount}>
                  <Money amount={t} sym={sym} size="lg" />
                </div>

                {/* Share bar */}
                <div className={s.partnerBarWrap}>
                  <div className={s.partnerBar}
                    style={{ width: `${pct}%`, background: pColor(c) }} />
                </div>
                <div className={s.partnerPct} style={{ color: pColor(c) }}>
                  {pct.toFixed(1)}% of total
                </div>

                <div className={s.partnerChev} style={{ color: pColor(c) }}>
                  {partnerTab === c ? '▲ hide' : '▼ details'}
                </div>
              </div>
            ))}
          </div>

          {/* Partner drill-down */}
          {partnerTab && (() => {
            const pt = partnerTotals.find(p => p.c === partnerTab)
            if (!pt) return null
            return (
              <div className={s.drill}
                style={{ borderColor: pColor(partnerTab) + '44' }}>

                {/* Monthly totals */}
                <div className={s.drillSection}>
                  <div className={s.drillLbl}>Monthly Totals</div>
                  <div className={s.monthRow}>
                    {pt.byMonth.map((m, i) => (
                      <div key={i} className={s.monthCell}
                        style={{ borderTop: `3px solid ${m.amount > 0 ? pColor(partnerTab) : '#e2dbd1'}` }}>
                        <div className={s.monthLbl}>{m.label}</div>
                        <Money amount={m.amount} sym={sym} size="sm"
                          className={m.amount > 0 ? '' : s.dimmed} />
                      </div>
                    ))}
                  </div>
                </div>

                {/* Daily breakdown */}
                {pt.dailyRows.length > 0 && (
                  <div className={s.drillSection}>
                    <div className={s.drillLbl}>Daily Breakdown</div>
                    {pt.dailyRows.map(([date, amt]) => (
                      <div key={date} className={s.drillDayRow}>
                        <div className={s.drillDayDate}>{fmtShort(date)}</div>
                        <div className={s.drillDayTrack}>
                          <div className={s.drillDayFill}
                            style={{ width: `${(amt / (pt.t || 1)) * 100}%`, background: pColor(partnerTab) }} />
                        </div>
                        <Money amount={amt} sym={sym} size="sm" />
                      </div>
                    ))}
                  </div>
                )}

                {/* Top category */}
                {pt.topCat && (
                  <div className={s.drillSection}>
                    <div className={s.drillLbl}>Top Category</div>
                    <div className={s.drillTopCat}
                      style={{ background: pBg(partnerTab), borderLeft: `3px solid ${pColor(partnerTab)}` }}>
                      <span style={{ fontSize: 18 }}>
                        {getCatInfo(pt.topCat[0], customCats)?.e || '📦'}
                      </span>
                      <span className={s.drillCatName}>{pt.topCat[0]}</span>
                      <Money amount={pt.topCat[1]} sym={sym} size="sm" className={s.drillCatAmt} />
                    </div>
                  </div>
                )}
              </div>
            )
          })()}

          {/* Settlement */}
          {settle && (
            <div className={s.settleWrap}>
              {settle.even ? (
                <div className={s.settleEven}>
                  <span>✅</span>
                  <span>All settled — both spent equally</span>
                </div>
              ) : (
                <div className={s.settleResult}>
                  <div className={s.settleLeft}>
                    <div className={s.settleLabel}>💸 Settlement</div>
                    <div className={s.settleMsg}>
                      <strong>{settle.receiver}</strong> owes <strong>{settle.payer}</strong>
                    </div>
                  </div>
                  <Money amount={settle.amt} sym={sym} size="lg" className={s.settleAmt} />
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* ── CATEGORY BREAKDOWN ── */}
      {byCat.length > 0 && (
        <section className={s.section}>
          <div className={s.sectionHdr}>
            <span className={s.sectionTitle}>Spend by Category</span>
            <span className={s.sectionHint}>tap to expand</span>
          </div>

          {/* Donut + legend side by side on desktop */}
          <div className={s.catLayout}>
            <DonutChart data={pieData} total={total} sym={sym} />

            <div className={s.catList}>
              {byCat.map(([cat, amt], i) => {
                const pct    = total > 0 ? (amt / total) * 100 : 0
                const color  = PIE_CLR[i % PIE_CLR.length]
                const ci     = getCatInfo(cat, customCats)
                const isOpen = expandCat === cat
                const catEntries = real
                  .filter(e => e.category === cat)
                  .sort((a, b) => parseDate(b.date) - parseDate(a.date))

                return (
                  <div key={cat} className={s.catItem}>
                    <button
                      className={s.catRow + (isOpen ? ' ' + s.catRowOpen : '')}
                      onClick={() => setExpandCat(isOpen ? null : cat)}>

                      {/* Color dot */}
                      <div className={s.catDot} style={{ background: color }} />

                      {/* Emoji */}
                      <div className={s.catEmoji}
                        style={{ background: color + '18', color }}>
                        {ci?.e || '📦'}
                      </div>

                      {/* Name + bar */}
                      <div className={s.catMid}>
                        <div className={s.catName}>{cat}</div>
                        <div className={s.catBarWrap}>
                          <div className={s.catBarFill}
                            style={{ width: `${pct}%`, background: color }} />
                        </div>
                      </div>

                      {/* Pct badge */}
                      <div className={s.catPct}>{Math.round(pct)}%</div>

                      {/* Amount */}
                      <Money amount={amt} sym={sym} size="sm" className={s.catAmt} />

                      {/* Chevron */}
                      <span className={s.catChev + (isOpen ? ' ' + s.catChevOpen : '')}>›</span>
                    </button>

                    {/* Expanded entries */}
                    {isOpen && (
                      <div className={s.catExpanded}>
                        <div className={s.catExpandedInner}>
                          {catEntries.map(e => (
                            <div key={e.id} className={s.entryLine}>
                              <div className={s.entryDot} style={{ background: color }} />
                              <div className={s.entryMid}>
                                <div className={s.entryPerson}>{e.person}</div>
                                <div className={s.entryMeta}>
                                  {fmtShort(e.date)}
                                  {e.description ? ' · ' + e.description : ''}
                                </div>
                              </div>
                              <Money amount={e.amount} sym={sym} size="xs" />
                            </div>
                          ))}
                        </div>
                        <div className={s.catExpandedFooter}>
                          <span>Subtotal</span>
                          <Money amount={amt} sym={sym} size="sm" />
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        </section>
      )}

      {/* ── RECENT ACTIVITY TIMELINE ── */}
      {recentActivity.length > 0 && (
        <section className={s.section}>
          <div className={s.sectionHdr}>
            <span className={s.sectionTitle}>Recent Activity</span>
            <span className={s.sectionHint}>{recentActivity.length} latest</span>
          </div>
          <div className={s.timeline}>
            {recentActivity.map((e, i) => {
              const ci    = getCatInfo(e.category, customCats)
              const color = PIE_CLR[byCat.findIndex(([c]) => c === e.category) % PIE_CLR.length] || '#888'
              return (
                <div key={e.id} className={s.tlItem}>
                  {/* Left: timeline track */}
                  <div className={s.tlTrack}>
                    <div className={s.tlDot} style={{ background: color }}>
                      <span>{ci?.e || '📦'}</span>
                    </div>
                    {i < recentActivity.length - 1 && <div className={s.tlLine} />}
                  </div>
                  {/* Right: content */}
                  <div className={s.tlContent}>
                    <div className={s.tlHeader}>
                      <div className={s.tlPerson}>{e.person || '—'}</div>
                      <Money amount={e.amount} sym={sym} size="sm" />
                    </div>
                    <div className={s.tlMeta}>
                      <span className={s.tlCat}
                        style={{ background: color + '18', color }}>
                        {e.category}
                      </span>
                      {e.pay_mode && (
                        <span className={s.tlMode}>{e.pay_mode}</span>
                      )}
                      <span className={s.tlDate}>{fmtDay(e.date)}</span>
                    </div>
                    {e.description && (
                      <div className={s.tlDesc}>{e.description}</div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      )}

      {/* ── BY DAY ── */}
      {byDay.length > 0 && (
        <section className={s.section}>
          <div className={s.sectionHdr}>
            <span className={s.sectionTitle}>By Day</span>
            <span className={s.sectionHint}>tap to expand</span>
          </div>
          <div className={s.dayList}>
            {byDay.map(([date, dayEntries]) => {
              const dayTotal = dayEntries.reduce((t, e) => t + (e.amount || 0), 0)
              const isOpen   = expandDay === date
              return (
                <div key={date} className={s.dayItem}>
                  <button
                    className={s.dayRow + (isOpen ? ' ' + s.dayRowOpen : '')}
                    onClick={() => setExpandDay(isOpen ? null : date)}>
                    <div className={s.dayInfo}>
                      <div className={s.dayDate}>{fmtDay(date)}</div>
                      <div className={s.dayCount}>{dayEntries.length} {dayEntries.length === 1 ? 'entry' : 'entries'}</div>
                    </div>
                    <Money amount={dayTotal} sym={sym} size="md" className={s.dayAmt} />
                    <span className={s.catChev + (isOpen ? ' ' + s.catChevOpen : '')}>›</span>
                  </button>

                  {isOpen && (
                    <div className={s.dayExpanded}>
                      {dayEntries
                        .sort((a, b) => (b.amount || 0) - (a.amount || 0))
                        .map(e => {
                          const ci    = getCatInfo(e.category, customCats)
                          const color = PIE_CLR[byCat.findIndex(([c]) => c === e.category) % PIE_CLR.length] || '#888'
                          return (
                            <div key={e.id} className={s.dayEntry}>
                              <div className={s.dayEntryEmoji}
                                style={{ background: color + '18', color }}>
                                {ci?.e || '📦'}
                              </div>
                              <div className={s.dayEntryMid}>
                                <div className={s.dayEntryPerson}>{e.person}</div>
                                <div className={s.dayEntryMeta}>{e.category}</div>
                              </div>
                              {config.isMulti && e.partner && (
                                <div className={s.dayEntryPartner}
                                  style={{ background: pBg(e.partner), color: pColor(e.partner) }}>
                                  {e.partner}
                                </div>
                              )}
                              <Money amount={e.amount} sym={sym} size="sm" />
                            </div>
                          )
                        })}
                      <div className={s.dayFooter}>
                        <span>Day total</span>
                        <Money amount={dayTotal} sym={sym} size="sm" />
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </section>
      )}

    </div>
  )
}
