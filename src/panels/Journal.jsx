import { useEffect, useState, useMemo } from 'react'
import { useStore, usePersistedStore } from '../store'
import { useJournal } from '../hooks/useJournal'
import { useToast } from '../components/Toast'
import { parseDate } from '../lib/supabase'
import { useProjectOptions } from '../hooks/useProjectOptions'
import { useI18n } from '../hooks/useI18n'
import { shareWhatsAppText } from '../lib/shareUtils'
import s from './Journal.module.css'

/* ── Constants ───────────────────────────────────────────────────────────── */
const WEATHER = [
  { v: 'sunny',   e: '☀️',  l: 'Sunny'   },
  { v: 'hot',     e: '🌡️', l: 'Hot'     },
  { v: 'cloudy',  e: '⛅',  l: 'Cloudy'  },
  { v: 'windy',   e: '💨',  l: 'Windy'   },
  { v: 'rainy',   e: '🌧️', l: 'Rainy'   },
  { v: 'stormy',  e: '⛈️', l: 'Stormy'  },
]

const PROGRESS = [
  { v: 'ahead',    e: '🚀', l: 'Ahead of schedule',  cls: 'progAhead'    },
  { v: 'on_track', e: '✅', l: 'On track',            cls: 'progOnTrack'  },
  { v: 'delayed',  e: '⚠️', l: 'Slightly delayed',   cls: 'progDelayed'  },
  { v: 'blocked',  e: '🔴', l: 'Blocked / stopped',  cls: 'progBlocked'  },
]

const SECTIONS = [
  { key: 'activities',   icon: '⚙️',  label: 'Work Activities',      ph: "What construction work was done today?\ne.g. Foundation concreting completed for block A, drain walls up to 1m height…" },
  { key: 'materials',    icon: '🧱',  label: 'Materials',             ph: "Materials received or used today\ne.g. 200 bags cement received from Sai Traders, 50 steel rods used…" },
  { key: 'equipment',    icon: '🚜',  label: 'Equipment & Machinery', ph: "Equipment on site today\ne.g. JCB hired 4hrs, concrete mixer running, vibrator used…" },
  { key: 'observations', icon: '👁️', label: 'Observations & Issues', ph: "Safety notes, delays, quality issues, anything unusual\ne.g. Crack found on block B wall, reported to engineer…" },
  { key: 'visitors',     icon: '🤝',  label: 'Visitors',              ph: "Who visited the site today\ne.g. Site engineer Raju, client inspection, government inspector…" },
  { key: 'notes',        icon: '📝',  label: 'Other Notes',           ph: "Any other observations, reminders, or notes…" },
]

const AVATARS = ['#3a6652','#e8920a','#7c3aed','#0891b2','#dc2626','#be185d']
const avatarColor = s => AVATARS[(s?.charCodeAt(0) || 0) % AVATARS.length]

/* ── Helpers ─────────────────────────────────────────────────────────────── */
const todayDMY = () => {
  const d = new Date()
  return `${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}/${d.getFullYear()}`
}
const todayISO = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
}
const isoToDMY = iso => {
  if (!iso) return todayDMY()
  const [y,m,d] = iso.split('-')
  return `${d}/${m}/${y}`
}
const dmyToISO = dmy => {
  if (!dmy) return todayISO()
  const [d,m,y] = dmy.split('/')
  return `${y}-${m}-${d}`
}
const fmtDateLabel = (dmy, t, locale) => {
  if (!dmy) return ''
  const [d,m,y] = dmy.split('/')
  const dt = new Date(+y, +m-1, +d)
  if (isNaN(dt)) return dmy
  const now = new Date(); now.setHours(0,0,0,0)
  const dd  = new Date(dt); dd.setHours(0,0,0,0)
  const diff = Math.round((now-dd)/86400000)
  if (diff === 0) return t('Today')
  if (diff === 1) return t('Yesterday')
  return dt.toLocaleDateString(locale === 'hi' ? 'hi-IN' : locale === 'te' ? 'te-IN' : 'en-IN', { weekday:'short', day:'numeric', month:'short', year:'numeric' })
}

/* ── Blank form ──────────────────────────────────────────────────────────── */
const blankForm = (date = todayDMY(), projectId = '') => ({
  date, project_id: projectId || '', weather: 'sunny', progress: 'on_track',
  workers_count: 0, workers_notes: '',
  activities: '', materials: '', equipment: '',
  observations: '', visitors: '', notes: '',
})

/* ── Main component ──────────────────────────────────────────────────────── */
export default function Journal() {
  const { t, locale } = useI18n()
  const toast = useToast()
  const { entries } = useStore()
  const { activeCompany, activeProjectId } = usePersistedStore()
  const { journals, isLoading, save, isSaving, remove } = useJournal()
  const { projects, error: projectsError } = useProjectOptions()

  const [view,    setView]    = useState('list')   // 'list' | 'write' | 'detail'
  const [search,  setSearch]  = useState('')
  const [form,    setForm]    = useState(() => blankForm(todayDMY(), activeProjectId))
  const [editingJournalId, setEditingJournalId] = useState(null)
  const [selJournalId, setSelJournalId] = useState(null)
  const [openSec, setOpenSec] = useState({ activities: true })

  useEffect(() => {
    if (view === 'write' && !editingJournalId) {
      setForm(current => ({ ...current, project_id: activeProjectId || '' }))
    }
  }, [activeProjectId, editingJournalId, view])

  /* ── Derived state ── */
  const filtered = useMemo(() => {
    if (!search.trim()) return journals
    const q = search.toLowerCase()
    return journals.filter(j =>
      j.date?.includes(q) ||
      j.activities?.toLowerCase().includes(q) ||
      j.materials?.toLowerCase().includes(q) ||
      j.observations?.toLowerCase().includes(q) ||
      j.workers_notes?.toLowerCase().includes(q) ||
      j.notes?.toLowerCase().includes(q)
    )
  }, [journals, search])

  /* Dates that have journal entries */
  const entryDates = useMemo(() => new Set(journals.map(j => j.date)), [journals])

  /* Day's expense entries cross-reference */
  const detailJournal = selJournalId ? journals.find(j => j.id === selJournalId) : null
  const projectLabel = id => id ? projects.find(project => project.id === id)?.name || t('Project') : t('Company-wide')
  const dayExpenses = useMemo(() => {
    if (!detailJournal) return []
    return entries.filter(e => e.date === detailJournal.date &&
      (e.project_id || '') === (detailJournal.project_id || ''))
  }, [entries, detailJournal])

  const weatherInfo   = w => WEATHER.find(x => x.v === w) || WEATHER[0]
  const progressInfo  = p => PROGRESS.find(x => x.v === p) || PROGRESS[1]

  /* ── Handlers ── */
  const openNew = (date = todayDMY(), journalId = null) => {
    const existing = journalId ? journals.find(j => j.id === journalId) : null
    if (existing) {
      setEditingJournalId(existing.id)
      setForm({
        date:           existing.date,
        project_id:     existing.project_id || '',
        weather:        existing.weather        || 'sunny',
        progress:       existing.progress       || 'on_track',
        workers_count:  existing.workers_count  || 0,
        workers_notes:  existing.workers_notes  || '',
        activities:     existing.activities     || '',
        materials:      existing.materials      || '',
        equipment:      existing.equipment      || '',
        observations:   existing.observations   || '',
        visitors:       existing.visitors       || '',
        notes:          existing.notes          || '',
      })
    } else {
      setEditingJournalId(null)
      setForm(blankForm(date, activeProjectId))
    }
    setOpenSec({ activities: true })
    setView('write')
  }

  const openDetail = (j) => {
    setSelJournalId(j.id)
    setView('detail')
  }

  const handleSave = async () => {
    if (!form.activities?.trim() && !form.notes?.trim() &&
        !form.materials?.trim() && !form.observations?.trim()) {
      toast(t('Write at least one section before saving')); return
    }
    if (!editingJournalId) {
      const duplicate = journals.find(j => j.date === form.date &&
        (j.project_id || '') === (form.project_id || ''))
      if (duplicate) {
        toast(t('A journal already exists for this project and date. Open it to edit.'))
        return
      }
    }
    try {
      await save({ ...form, id: editingJournalId })
      toast(t('📓 Journal saved'))
      setEditingJournalId(null)
      setView('list')
    } catch (err) {
      toast(t('Save failed: {error}', { error: err.message }))
    }
  }

  const handleDelete = async (id) => {
    if (!confirm(t('Delete this journal entry?'))) return
    await remove(id)
    toast(t('Deleted'))
    setView('list')
  }

  const upd = (key, val) => setForm(f => ({ ...f, [key]: val }))

  /* ══════════════════════════════════════
     VIEW: WRITE / EDIT
  ══════════════════════════════════════ */
  if (view === 'write') return (
    <div className={s.panel}>
      <div className={s.writeHdr}>
        <button className={s.backBtn} onClick={() => setView('list')}>← {t('Back')}</button>
        <div className={s.writeTitle}>
          <span className={s.writeTitleMain}>📓 {t('Site Journal')}</span>
          <span className={s.writeTitleDate}>{fmtDateLabel(form.date, t, locale)}</span>
        </div>
        <button className={s.saveBtn} onClick={handleSave} disabled={isSaving}>
          {isSaving ? t('Saving…') : t('Save')}
        </button>
      </div>

      {/* Date picker */}
      <div className={s.writeSection}>
        <div className={s.writeSectionHdr}>📅 {t('Date')}</div>
        <div className={s.writeSectionBody}>
          <input className="inp" type="date"
            value={dmyToISO(form.date)}
            onChange={e => upd('date', isoToDMY(e.target.value))} />
        </div>
      </div>

      <div className={s.writeSection}>
        <div className={s.writeSectionHdr}>📁 {t('Project / Site')}</div>
        <div className={s.writeSectionBody}>
          <select className="inp" value={form.project_id || ''} onChange={e => upd('project_id', e.target.value)}>
            <option value="">{t('Company-wide journal')}</option>
            {projects.map(project => (
              <option key={project.id} value={project.id}>{project.emoji || '📁'} {project.name}</option>
            ))}
          </select>
          {projectsError && <div style={{fontSize:11,color:'var(--red)',marginTop:5}}>{t('Could not load projects: {error}', { error: projectsError.message })}</div>}
        </div>
      </div>

      {/* Weather + Progress — side by side */}
      <div className={s.writeSection}>
        <div className={s.writeSectionHdr}>☀️ {t('Weather & Progress')}</div>
        <div className={s.writeSectionBody}>
          <label className="lbl">{t('Weather Conditions')}</label>
          <div className={s.weatherRow}>
            {WEATHER.map(w => (
              <button key={w.v}
                className={s.weatherBtn + (form.weather === w.v ? ' ' + s.weatherBtnOn : '')}
                onClick={() => upd('weather', w.v)}>
                <span className={s.weatherEmoji}>{w.e}</span>
                <span className={s.weatherLbl}>{t(w.l)}</span>
              </button>
            ))}
          </div>

          <label className="lbl" style={{ marginTop: 14 }}>{t("Today's Progress")}</label>
          <div className={s.progressRow}>
            {PROGRESS.map(p => (
              <button key={p.v}
                className={s.progressBtn + (form.progress === p.v ? ' ' + s[p.cls] : '')}
                onClick={() => upd('progress', p.v)}>
                <span>{p.e}</span>
                <span>{t(p.l)}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Workers */}
      <div className={s.writeSection}>
        <div className={s.writeSectionHdr}>👷 {t('Workforce')}</div>
        <div className={s.writeSectionBody}>
          <label className="lbl">{t('Workers Present Today')}</label>
          <div className={s.workerCountRow}>
            <button className={s.countBtn}
              onClick={() => upd('workers_count', Math.max(0, (form.workers_count||0) - 1))}>−</button>
            <div className={s.countVal}>{form.workers_count || 0}</div>
            <button className={s.countBtn}
              onClick={() => upd('workers_count', (form.workers_count||0) + 1)}>+</button>
            <span className={s.countLbl}>{t('workers on site')}</span>
          </div>
          <label className="lbl" style={{ marginTop: 12 }}>
            {t('Worker Details')} <span className={s.optLbl}>({t('optional')})</span>
          </label>
          <textarea className={s.ta} rows={2}
            value={form.workers_notes || ''}
            onChange={e => upd('workers_notes', e.target.value)}
            placeholder={t('e.g. Raju gang (8 men), Suresh mason (2), JCB operator Krishna…')} />
        </div>
      </div>

      {/* Dynamic sections */}
      {SECTIONS.map(sec => (
        <div key={sec.key} className={s.writeSection}>
          <button
            className={s.writeSectionHdr + ' ' + s.writeSectionHdrBtn}
            onClick={() => setOpenSec(o => ({ ...o, [sec.key]: !o[sec.key] }))}>
            <span>{sec.icon} {t(sec.label)}</span>
            <span className={s.secChev + (openSec[sec.key] ? ' ' + s.secChevOpen : '')}>›</span>
          </button>
          {openSec[sec.key] && (
            <div className={s.writeSectionBody}>
              <textarea className={s.ta} rows={4}
                value={form[sec.key] || ''}
                onChange={e => upd(sec.key, e.target.value)}
                placeholder={t(sec.ph)} />
            </div>
          )}
        </div>
      ))}

      {/* Save button at bottom */}
      <div className={s.writeFooter}>
        <button className="btn-amber" onClick={handleSave} disabled={isSaving}>
          {isSaving           ? t('Saving…') : t('📓 Save Journal Entry')}
        </button>
        <button className="btn-ghost" style={{ marginTop: 8 }} onClick={() => { setEditingJournalId(null); setView('list') }}>
          {t('Cancel')}
        </button>
      </div>
    </div>
  )

  /* ══════════════════════════════════════
     VIEW: DETAIL
  ══════════════════════════════════════ */
  if (view === 'detail' && detailJournal) {
    const j  = detailJournal
    const wi = weatherInfo(j.weather)
    const pi = progressInfo(j.progress)
    return (
      <div className={s.panel}>
        <div className={s.detailHdr}>
          <button className={s.backBtn} onClick={() => setView('list')}>← {t('Back')}</button>
          <div className={s.detailTitleWrap}>
            <div className={s.detailDate}>{fmtDateLabel(j.date, t, locale)}</div>
            <div className={s.detailMeta}>
              <span className={s.weatherBadge}>{wi.e} {t(wi.l)}</span>
              <span className={s[pi.cls + 'Badge'] || s.progBadge}>{pi.e} {t(pi.l)}</span>
            </div>
            <div className={s.detailSection}>
              <div className={s.detailSectionHdr}>📁 {t('Project / Site')}</div>
              <div className={s.detailSectionBody}>{projectLabel(j.project_id)}</div>
            </div>
          </div>
          <button className={s.editBtn} onClick={() => openNew(j.date, j.id)}>✏️</button>
        </div>

        {/* Workers KPI */}
        {(j.workers_count > 0 || j.workers_notes) && (
          <div className={s.workerKpi}>
            <div className={s.workerKpiCount}>
              <span className={s.workerKpiNum}>{j.workers_count}</span>
              <span className={s.workerKpiLbl}>{t('Workers on site')}</span>
            </div>
            {j.workers_notes && (
              <div className={s.workerKpiNotes}>{j.workers_notes}</div>
            )}
          </div>
        )}

        {/* Journal sections */}
        {SECTIONS.map(sec => j[sec.key] ? (
          <div key={sec.key} className={s.detailSection}>
            <div className={s.detailSectionHdr}>{sec.icon} {t(sec.label)}</div>
            <div className={s.detailSectionBody}>{j[sec.key]}</div>
          </div>
        ) : null)}

        {/* Linked expenses from same day */}
        {dayExpenses.length > 0 && (
          <div className={s.detailSection}>
            <div className={s.detailSectionHdr}>💰 {t('Expenses This Day')}</div>
            <div className={s.expenseList}>
              {dayExpenses.map(e => (
                <div key={e.id} className={s.expRow}>
                  <div className={s.expMid}>
                    <div className={s.expPerson}>{e.person}</div>
                    <div className={s.expCat}>{t(e.category)}</div>
                  </div>
                  <div className={s.expAmt}>
                    <span className={s.expSym}>₹</span>
                    <span className={s.expNum}>
                      {Math.round(e.amount||0).toLocaleString('en-IN')}
                    </span>
                  </div>
                </div>
              ))}
              <div className={s.expFooter}>
                <span>{t('Day total')}</span>
                <span className={s.expTotal}>
                  ₹{Math.round(dayExpenses.reduce((t,e)=>t+(e.amount||0),0)).toLocaleString('en-IN')}
                </span>
              </div>
            </div>
          </div>
        )}

        <div className={s.detailActions}>
          <button
            type="button"
            className="btn-prim"
            onClick={async () => {
              const dayTot = dayExpenses.reduce((sum, e) => sum + (e.amount || 0), 0)
              const brief = [
                `*${projectLabel(j.project_id)} — ${j.date}*`,
                `Weather: ${t(wi.l)} · Progress: ${t(pi.l)}`,
                j.workers_count > 0 ? `Workers on site: ${j.workers_count}` : null,
                j.activities ? `Work: ${j.activities}` : null,
                j.materials ? `Materials: ${j.materials}` : null,
                j.observations ? `Issues/Notes: ${j.observations}` : null,
                dayTot > 0 ? `Day Spend: ₹${Math.round(dayTot).toLocaleString('en-IN')} (${dayExpenses.length} entries)` : null,
              ].filter(Boolean).join('\n')
              const res = await shareWhatsAppText(brief, { title: `${t('Site Journal')} · ${j.date}` })
              if (res === 'copied') toast(t('✓ Daily brief copied'))
            }}
          >
            💬 {t('Share Brief')}
          </button>
          <button className="btn-ghost" onClick={() => openNew(j.date, j.id)}>✏️ {t('Edit Entry')}</button>
          <button className={s.deleteBtn} onClick={() => handleDelete(j.id)}>🗑 {t('Delete')}</button>
        </div>
      </div>
    )
  }

  /* ══════════════════════════════════════
     VIEW: LIST (default)
  ══════════════════════════════════════ */
  return (
    <div className={s.panel}>

      {/* Header */}
      <div className={s.listHdr}>
        <div>
          <h2 className={s.listTitle}>📓 {t('Site Journal')}</h2>
          <div className={s.listSub}>{t('{count} entries', { count: journals.length })}</div>
        </div>
        <button className={s.newBtn} onClick={() => openNew()}>{t('+ New Entry')}</button>
      </div>

      {/* Today's quick-entry banner if no entry yet */}
      {!entryDates.has(todayDMY()) && (
        <div className={s.todayBanner}>
          <div>
            <div className={s.todayBannerTitle}>{t('No journal for today')}</div>
            <div className={s.todayBannerSub}>{t("Record today's site progress, workforce and activities")}</div>
          </div>
          <button className={s.todayBannerBtn} onClick={() => openNew()}>
            {t('Write Now →')}
          </button>
        </div>
      )}

      {/* Search */}
      <div className={s.searchBar}>
        <span>🔍</span>
        <input className={s.searchIn} placeholder={t('Search journal entries…')}
          value={search} onChange={e => setSearch(e.target.value)} />
        {search && <button className={s.searchClr} onClick={() => setSearch('')}>✕</button>}
      </div>

      {/* List */}
      {isLoading ? (
        <div className={s.loading}>{t('Loading journal…')}</div>
      ) : filtered.length === 0 ? (
        <div className={s.empty}>
          <div className={s.emptyIcon}>📓</div>
          <div className={s.emptyTitle}>
            {search ? t('No entries match your search') : t('No journal entries yet')}
          </div>
          <p className={s.emptySub}>
            {!search && t('Start recording daily site activities, workforce, materials and observations')}
          </p>
          {!search && (
            <button className="btn-amber" style={{ maxWidth: 240, margin: '16px auto 0' }}
              onClick={() => openNew()}>
              {t('Write First Entry')}
            </button>
          )}
        </div>
      ) : (
        <div className={s.journalList}>
          {filtered.map(j => {
            const wi = weatherInfo(j.weather)
            const pi = progressInfo(j.progress)
            const dayExp = entries.filter(e => e.date === j.date &&
              (e.project_id || '') === (j.project_id || ''))
            const dayTotal = dayExp.reduce((t,e) => t+(e.amount||0), 0)
            const preview = j.activities || j.notes || j.observations || ''
            return (
              <div key={j.id} className={s.journalCard} onClick={() => openDetail(j)}>

                {/* Progress colour bar */}
                <div className={s.cardAccent + ' ' + s[pi.cls + 'Bar']} />

                <div className={s.cardMain}>
                  {/* Top row */}
                  <div className={s.cardTop}>
                    <div className={s.cardDateWrap}>
                      <div className={s.cardDate}>{fmtDateLabel(j.date, t, locale)}</div>
                      <div className={s.cardRawDate}>{j.date}</div>
                    </div>
                    <div className={s.cardBadges}>
                      <span className={s.weatherTag}>{wi.e} {t(wi.l)}</span>
                      <span className={s[pi.cls + 'Badge'] || s.progBadge}>{pi.e}</span>
                    </div>
                  </div>

                  {/* Preview text */}
                  {preview ? (
                    <div className={s.cardPreview}>
                      {preview.length > 120 ? preview.slice(0, 120) + '…' : preview}
                    </div>
                  ) : (
                    <div className={s.cardNoContent}>{t('No activities recorded')}</div>
                  )}

                  {/* Footer row */}
                  <div className={s.cardFooter}>
                    <span className={s.cardChip}>📁 {projectLabel(j.project_id)}</span>
                    {j.workers_count > 0 && (
                      <span className={s.cardChip}>👷 {t('{count} workers', { count: j.workers_count })}</span>
                    )}
                    {j.materials && (
                      <span className={s.cardChip}>🧱 {t('Materials')}</span>
                    )}
                    {j.observations && (
                      <span className={s.cardChipWarn}>{t('⚠️ Issues noted')}</span>
                    )}
                    {dayTotal > 0 && (
                      <span className={s.cardChipAmt}>
                        💰 ₹{Math.round(dayTotal).toLocaleString('en-IN')}
                      </span>
                    )}
                    <span className={s.cardChev}>›</span>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
