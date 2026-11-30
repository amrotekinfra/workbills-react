import { useState, useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useStore, usePersistedStore, ROLE } from '../store'
import { supabase } from '../lib/supabase'
import { useToast } from '../components/Toast'
import { fmt, pCode } from '../lib/supabase'
import { partnerConfig } from '../store'
import { withApiError } from '../lib/apiError'
import { sanitizeName } from '../lib/validators'
import { useDialogAccessibility } from '../hooks/useDialogAccessibility'
import { useI18n } from '../hooks/useI18n'
import { getProjects, saveProject, deleteProject } from '../lib/localData'
import {
  calculateProjectPartnerFinance,
  calculateProjectRetention,
  calculateProjectStages,
  DEFAULT_PROJECT_STAGES,
  equalPartnerShares,
  isValidPartnerShares,
  resolvePartnerShares,
} from '../lib/projectFinance'
import { readLocalSlice, syncWorkspaceSlice } from '../lib/companySync'
import s from './Projects.module.css'

const COLORS = ['#3a6652','#ea580c','#7c3aed','#0891b2','#e8920a','#dc2626','#16a34a','#9333ea']
const EMOJIS = ['📁','🏗️','🏠','🏢','🏭','🌿','⚡','🚧','🔑','📐']

const getProjectSetupErrorMessage = (error, t) => {
  if (error?.code === '42P01' || error?.code === 'PGRST205') {
    return t('Project storage is not set up. Run supabase/project_access.sql in the Supabase SQL Editor.')
  }
  if (error?.code === 'PGRST204') {
    return t('Project database schema is out of date. Run supabase/project_access.sql in the Supabase SQL Editor, then try again.')
  }
  return null
}

export default function Projects() {
  const { t } = useI18n()
  const toast = useToast()
  const { entries, incomes, isDemo, role, projectIds, user } = useStore()
  const { activeCompany } = usePersistedStore()
  const queryClient = useQueryClient()
  const partnerNames = partnerConfig(activeCompany).partners
  const partnerCodes = partnerNames.map((_, index) => pCode(index))
  const canManageProjects = ROLE.canEdit(role)
  const canCreateProjects = canManageProjects && projectIds.length === 0
  const sym = activeCompany?.currency === 'USD' ? '$' : activeCompany?.currency === 'EUR' ? '€' : '₹'

  const [projects, setProjects] = useState([])
  const [loading,  setLoading]  = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editing,  setEditing]  = useState(null)

  const [name,   setName]   = useState('')
  const [site,   setSite]   = useState('')
  const [budget, setBudget] = useState('')
  const [color,  setColor]  = useState(COLORS[0])
  const [emoji,  setEmoji]  = useState('📁')
  const [partnerShares, setPartnerShares] = useState(() => equalPartnerShares(partnerCodes))
  const [stageBudgets, setStageBudgets] = useState({})
  const [retentionPct, setRetentionPct] = useState('')
  const [retentionReleased, setRetentionReleased] = useState('')
  const [projectMeta, setProjectMeta] = useState(() => readLocalSlice(activeCompany?.id || 'demo', 'project_meta', {}))
  const [saving, setSaving] = useState(false)
  const [loadError, setLoadError] = useState('')
  const projectDialogRef = useRef(null)

  useDialogAccessibility(showForm, projectDialogRef, () => setShowForm(false))

  useEffect(() => {
    setProjectMeta(readLocalSlice(activeCompany?.id || 'demo', 'project_meta', {}))
    load()
  }, [activeCompany?.id])

  useEffect(() => {
    const cid = activeCompany?.id || 'demo'
    const onSync = event => {
      if (event.detail?.companyId === cid && event.detail.namespaces?.includes('project_meta')) {
        setProjectMeta(readLocalSlice(cid, 'project_meta', {}))
      }
    }
    window.addEventListener('wb-workspace-sync', onSync)
    return () => window.removeEventListener('wb-workspace-sync', onSync)
  }, [activeCompany?.id])

  const load = async () => {
    if (!activeCompany?.id) {
      setProjects([])
      setLoading(false)
      return
    }
    setLoading(true)
    setLoadError('')
    if (isDemo) {
      setProjects(getProjects(activeCompany.id))
      setLoading(false)
      return
    }
    try {
      const { data, error } = await supabase
        .from('projects').select('*').eq('company_id', activeCompany.id).order('created_at', { ascending: false })
      if (error) throw error
      setProjects(data || [])
    } catch (error) {
      setProjects([])
      setLoadError(getProjectSetupErrorMessage(error, t) || error.message || t('Could not load projects.'))
    } finally {
      setLoading(false)
    }
  }

  const resetForm = () => {
    setName('')
    setSite('')
    setBudget('')
    setColor(COLORS[0])
    setEmoji('📁')
    setPartnerShares(equalPartnerShares(partnerCodes))
    setStageBudgets({})
    setRetentionPct('')
    setRetentionReleased('')
    setEditing(null)
  }
  const openNew = () => { resetForm(); setShowForm(true) }
  const openEdit = p => {
    const meta = projectMeta[p.id] || {}
    setName(p.name)
    setSite(p.site || '')
    setBudget(p.budget || '')
    setColor(p.color || COLORS[0])
    setEmoji(p.emoji || '📁')
    setPartnerShares(resolvePartnerShares(p.partner_shares, partnerCodes))
    setStageBudgets(meta.stage_budgets || p.stage_budgets || {})
    setRetentionPct(String(meta.retention_pct ?? p.retention_pct ?? ''))
    setRetentionReleased(String(meta.retention_released ?? p.retention_released ?? ''))
    setEditing(p)
    setShowForm(true)
  }

  const save = async () => {
    if (!name.trim()) { toast(t('Enter a project name')); return }
    if (!activeCompany?.id) { toast(t('Select a company before creating a project')); return }
    if (partnerCodes.length > 1 && !isValidPartnerShares(partnerShares, partnerCodes)) {
      toast(t('Project partner shares must be between 0 and 100 and total exactly 100%.'))
      return
    }
    setSaving(true)

    const row = {
      company_id: activeCompany.id,
      name: sanitizeName(name.trim()),
      site: sanitizeName(site.trim()),
      budget: +budget || null,
      color,
      emoji,
      partner_shares: partnerCodes.length > 1
        ? Object.fromEntries(partnerCodes.map(code => [code, Number(partnerShares[code])]))
        : {},
    }

    try {
      const cleanStages = Object.fromEntries(
        Object.entries(stageBudgets)
          .map(([stage, val]) => [stage, Number(val)])
          .filter(([, val]) => Number.isFinite(val) && val > 0)
      )
      const hasMeta = Object.keys(cleanStages).length > 0 || Number(retentionPct) > 0 || Number(retentionReleased) > 0
      const persistMeta = savedId => {
        if (!savedId) return
        if (!hasMeta && !projectMeta[savedId]) return
        const nextMeta = { ...projectMeta }
        if (hasMeta) {
          nextMeta[savedId] = {
            stage_budgets: cleanStages,
            retention_pct: Math.max(0, Math.min(100, Number(retentionPct) || 0)),
            retention_released: Math.max(0, Number(retentionReleased) || 0),
          }
        } else {
          delete nextMeta[savedId]
        }
        setProjectMeta(nextMeta)
        syncWorkspaceSlice(activeCompany.id, 'project_meta', nextMeta, { userId: user?.id, isDemo })
      }

      if (isDemo) {
        const saved = saveProject(activeCompany.id, { ...row, id: editing?.id || null })
        setProjects(saved)
        const savedItem = editing ? saved.find(item => item.id === editing.id) : saved[saved.length - 1]
        persistMeta(savedItem?.id)
        toast(t(editing ? '✓ Project updated' : '✓ Project created'))
      } else {
        const result = await withApiError(
          () => editing
            ? supabase.from('projects').update(row).eq('id', editing.id).select()
            : supabase.from('projects').insert([row]).select(),
          editing ? '[Projects] update' : '[Projects] insert'
        )
        if (!result.success) {
          const error = result.error
          toast(getProjectSetupErrorMessage(error, t) || error.causeMessage || error.message)
          return
        }
        if (!result.data?.[0]) {
          toast(t('Project was not returned after saving. Check project table permissions and try again.'))
          return
        }
        persistMeta(result.data[0].id)
        setProjects(current => editing
          ? current.map(project => project.id === editing.id ? result.data[0] : project)
          : [result.data[0], ...current])
        toast(t(editing ? '✓ Project updated' : '✓ Project created'))
      }
      queryClient.invalidateQueries({ queryKey: ['project-options', activeCompany.id] })
      setShowForm(false)
      resetForm()
    } catch (error) {
      toast(error.message || t('Could not save project.'))
    } finally {
      setSaving(false)
    }
  }

  const del = async (p) => {
    if (!confirm(t('Delete "{name}"?', { name: p.name }))) return

    if (isDemo) {
      setProjects(deleteProject(activeCompany.id, p.id))
      queryClient.invalidateQueries({ queryKey: ['project-options', activeCompany.id] })
      toast(t('Deleted'))
      return
    }

    const result = await withApiError(
      () => supabase.from('projects').delete().eq('id', p.id),
      '[Projects] delete'
    )

    if (result.success) {
      setProjects(current => current.filter(x => x.id !== p.id))
      queryClient.invalidateQueries({ queryKey:['project-options', activeCompany.id] })
      toast(t('Deleted'))
    } else {
      toast(result.error.causeMessage || result.error.message)
    }
  }

  // Compute spend per project from entries
  const spendMap = entries.reduce((acc, e) => {
    if (e.project_id && (!e.status || e.status === 'approved')) {
      acc[e.project_id] = (acc[e.project_id]||0) + (e.amount||0)
    }
    return acc
  }, {})
  const incomeMap = incomes.reduce((acc, income) => {
    if (income.project_id) {
      acc[income.project_id] ||= { billed:0, received:0, pending:0, partial:0 }
      acc[income.project_id].billed += income.amount || 0
      if (income.status === 'received') acc[income.project_id].received += income.amount || 0
      if (income.status === 'pending') acc[income.project_id].pending += income.amount || 0
      if (income.status === 'partial') acc[income.project_id].partial += income.amount || 0
    }
    return acc
  }, {})

  return (
    <div className={s.panel}>
      <div className={s.toolbar}>
        <h2 className={s.title}>{t('Projects & Sites')}</h2>
        {canCreateProjects && <button className="btn-prim" onClick={openNew}>{t('+ New Project')}</button>}
      </div>

      {loading ? (
        <div className="empty-state"><div className="icon">⏳</div><p>{t('Loading…')}</p></div>
      ) : loadError ? (
        <div className="empty-state"><div className="icon">⚠️</div><p>{loadError}</p></div>
      ) : projects.length === 0 ? (
        <div className="empty-state">
          <div className="icon">📁</div>
          <p>{t('No projects yet. Create one to tag expenses to a site.')}</p>
        </div>
      ) : (
        <div className={s.grid}>
          {projects.map(p => {
            const spent  = spendMap[p.id] || 0
            const income = incomeMap[p.id] || { billed:0, received:0, pending:0, partial:0 }
            const net = income.received - spent
            const partnerFinance = partnerCodes.length > 1
              ? calculateProjectPartnerFinance({
                  projectId: p.id,
                  entries,
                  incomes,
                  partnerCodes,
                  partnerShares: p.partner_shares,
                })
              : null
            const budget = p.budget || 0
            const pct    = budget > 0 ? Math.min(spent / budget * 100, 100) : 0
            const over   = budget > 0 && spent > budget
            const mergedProject = {
              ...p,
              stage_budgets: projectMeta[p.id]?.stage_budgets || p.stage_budgets || {},
              retention_pct: projectMeta[p.id]?.retention_pct ?? p.retention_pct ?? 0,
              retention_released: projectMeta[p.id]?.retention_released ?? p.retention_released ?? 0,
            }
            const stages = calculateProjectStages(entries, mergedProject)
            const retention = calculateProjectRetention(incomes, mergedProject)
            return (
              <div key={p.id} className={s.card} style={{ borderTop: `3px solid ${p.color||'var(--brand)'}` }}>
                <div className={s.cardHead}>
                  <div className={s.cardEmoji} style={{ background: (p.color||'var(--brand)')+'18' }}>{p.emoji||'📁'}</div>
                  <div className={s.cardInfo}>
                    <div className={s.cardName}>{p.name}</div>
                    {p.site && <div className={s.cardSite}>📍 {p.site}</div>}
                  </div>
                  {canManageProjects && (
                    <div className={s.cardActions}>
                      <button className={s.iconBtn} onClick={() => openEdit(p)} aria-label={t('Edit {name}', { name: p.name })}>✏️</button>
                      <button className={s.iconBtn} onClick={() => del(p)} aria-label={t('Delete {name}', { name: p.name })}>🗑</button>
                    </div>
                  )}
                </div>

                <div className={s.cardSpend}>
                  <div className={s.spendRow}>
                    <span className={s.spendLabel}>{t('Approved costs')}</span>
                    <span className={s.spendAmt + (over ? ' '+s.over : '')}>{fmt(spent, sym)}</span>
                  </div>
                  {income.billed > 0 && (
                    <div className={s.spendRow}>
                      <span className={s.spendLabel}>{t('Income billed')}</span>
                      <span className={s.spendAmt}>{fmt(income.billed, sym)}</span>
                    </div>
                  )}
                  <div className={s.spendRow}>
                    <span className={s.spendLabel}>{t('Income received')}</span>
                    <span className={s.spendAmt}>{fmt(income.received, sym)}</span>
                  </div>
                  <div className={s.spendRow}>
                    <span className={s.spendLabel}>{t('Received less costs')}</span>
                    <span className={s.spendAmt + (net < 0 ? ' '+s.over : '')}>{fmt(net, sym)}</span>
                  </div>
                  {income.pending > 0 && (
                    <div className={s.spendRow}>
                      <span className={s.spendLabel}>{t('Pending bills')}</span>
                      <span className={s.spendAmt}>{fmt(income.pending, sym)}</span>
                    </div>
                  )}
                  {income.partial > 0 && (
                    <div className={s.spendRow}>
                      <span className={s.spendLabel}>{t('Partial bills (full value)')}</span>
                      <span className={s.spendAmt}>{fmt(income.partial, sym)}</span>
                    </div>
                  )}
                  {budget > 0 && (
                    <>
                      <div className={s.spendRow}>
                        <span className={s.spendLabel}>{t('Budget')}</span>
                        <span className={s.spendAmt}>{fmt(budget, sym)}</span>
                      </div>
                      <div className={s.budgetBar}>
                        <div className={s.budgetFill + (over ? ' '+s.budgetOver : '')} style={{ width: pct+'%' }} />
                      </div>
                      {over && <div className={s.overMsg}>{t('⚠️ Over budget by {amount}', { amount: fmt(spent - budget, sym) })}</div>}
                    </>
                  )}
                  {retention.retentionPct > 0 && (
                    <div className={s.retentionBox}>
                      <div className={s.spendRow}>
                        <span className={s.spendLabel}>{t('Retention ({pct}%)', { pct: retention.retentionPct })}</span>
                        <span className={s.spendAmt}>{fmt(retention.heldTotal, sym)}</span>
                      </div>
                      <div className={s.retentionSub}>
                        <span>{t('Released: {amount}', { amount: fmt(retention.released, sym) })}</span>
                        <span>{t('Due: {amount}', { amount: fmt(retention.outstanding, sym) })}</span>
                      </div>
                    </div>
                  )}
                </div>

                {stages.length > 0 && (
                  <div className={s.stagesBox}>
                    <div className={s.partnerFinanceTitle}>{t('Stage BOQ Progress')}</div>
                    {stages.map(st => (
                      <div key={st.stage} className={s.stageRow}>
                        <div className={s.spendRow}>
                          <span className={s.spendLabel}>{t(st.stage)}</span>
                          <span className={s.spendAmt + (st.over ? ' ' + s.over : '')}>
                            {fmt(st.spent, sym)}{st.budget > 0 ? ` / ${fmt(st.budget, sym)}` : ''}
                          </span>
                        </div>
                        {st.budget > 0 && (
                          <div className={s.budgetBar}>
                            <div className={s.budgetFill + (st.over ? ' ' + s.budgetOver : '')} style={{ width: `${st.pct}%` }} />
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {partnerFinance && (
                  <div className={s.partnerFinance}>
                    <div className={s.partnerFinanceTitle}>{t('Partner split & settlement')}</div>
                    <div className={s.partnerFinanceHint}>
                      {t('Cost settlement uses approved spend; P&L shares use recorded income less non-rejected expenses, excluding advances.')}
                    </div>
                    {partnerFinance.partners.map(partner => {
                      const partnerName = partnerNames[partnerCodes.indexOf(partner.code)] || partner.code
                      const costVariance = partner.costBalance
                      return (
                        <div key={partner.code} className={s.partnerFinanceRow}>
                          <div className={s.partnerFinanceName}>
                            <strong>{partnerName}</strong>
                            <span>{t('{share}% share', { share: partner.share.toFixed(2) })}</span>
                          </div>
                          <div className={s.partnerFinanceValues}>
                            <span>{t('Paid {paid} · Cost share {share}', { paid: fmt(partner.paid, sym), share: fmt(partner.allocatedCost, sym) })}</span>
                            <span className={partner.profitShare < 0 ? s.over : s.profitShare}>
                              {t('P&L share {amount}', { amount: (partner.profitShare < 0 ? '−' : '') + fmt(Math.abs(partner.profitShare), sym) })}
                            </span>
                            {Math.abs(costVariance) >= 0.01 && (
                              <span className={costVariance > 0 ? s.profitShare : s.over}>
                                {t(costVariance > 0 ? 'Overpaid {amount}' : 'Underpaid {amount}', { amount: fmt(Math.abs(costVariance), sym) })}
                              </span>
                            )}
                          </div>
                        </div>
                      )
                    })}
                    {partnerFinance.costTotal > 0 && partnerFinance.settlement?.even && (
                      <div className={s.settlementMessage}>{t('✓ Project costs are settled between partners.')}</div>
                    )}
                    {partnerFinance.costTotal > 0 && partnerFinance.settlement && !partnerFinance.settlement.even && (
                      <div className={s.settlementMessage}>
                        {t('{from} owes {to} {amount} for project costs.', {
                          from: partnerNames[partnerCodes.indexOf(partnerFinance.settlement.from)],
                          to: partnerNames[partnerCodes.indexOf(partnerFinance.settlement.to)],
                          amount: fmt(partnerFinance.settlement.amount, sym),
                        })}
                      </div>
                    )}
                    {partnerFinance.unattributedCosts >= 0.01 && (
                      <div className={s.unattributedMessage}>
                        {t('{amount} in approved costs have no partner assigned; settlement is incomplete.', { amount: fmt(partnerFinance.unattributedCosts, sym) })}
                      </div>
                    )}
                  </div>
                )}

                <div className={s.cardCount}>
                  {t('{count} entries', { count: entries.filter(e => e.project_id === p.id).length })}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Form modal */}
      {showForm && (
        <>
          <div className={s.overlay} onClick={() => setShowForm(false)} />
          <div ref={projectDialogRef} className={s.modal + ' rise'} role="dialog" aria-modal="true" aria-labelledby="project-form-title" tabIndex={-1}>
            <div className={s.modalHdr}>
              <h3 id="project-form-title">{t(editing ? 'Edit Project' : 'New Project')}</h3>
              <button className={s.closeBtn} aria-label={t('Close project dialog')} onClick={() => setShowForm(false)}>✕</button>
            </div>

            <div className={s.emojiRow}>
              {EMOJIS.map(e => (
                <button key={e} className={s.emojiBtn + (emoji===e ? ' '+s.emojiBtnSel : '')} onClick={() => setEmoji(e)}>{e}</button>
              ))}
            </div>

            <div className={s.field}>
              <label className={s.lbl}>{t('Project Name')}</label>
              <input className="inp" placeholder={t('e.g. Block B Foundation')} value={name} onChange={e => setName(e.target.value)} />
            </div>
            <div className={s.field}>
              <label className={s.lbl}>{t('Site / Location')} <span style={{fontWeight:400,color:'var(--txt4)'}}>{t('optional')}</span></label>
              <input className="inp" placeholder={t('e.g. Jaggayyapet Ward 5')} value={site} onChange={e => setSite(e.target.value)} />
            </div>
            <div className={s.field}>
              <label className={s.lbl}>{t('Budget')} <span style={{fontWeight:400,color:'var(--txt4)'}}>{t('optional')}</span></label>
              <input className="inp" type="number" placeholder={t('Total budget amount')} value={budget} onChange={e => setBudget(e.target.value)} />
            </div>
            <div className={s.field}>
              <label className={s.lbl}>{t('Client Retention')} <span style={{fontWeight:400,color:'var(--txt4)'}}>{t('optional')}</span></label>
              <div className={s.retentionInputs}>
                <input className="inp" type="number" min="0" max="100" step="0.5" placeholder={t('Retention %')} value={retentionPct} onChange={e => setRetentionPct(e.target.value)} />
                <input className="inp" type="number" min="0" placeholder={t('Released amount')} value={retentionReleased} onChange={e => setRetentionReleased(e.target.value)} />
              </div>
            </div>
            <div className={s.field}>
              <label className={s.lbl}>{t('Stage BOQ Budgets')} <span style={{fontWeight:400,color:'var(--txt4)'}}>{t('optional')}</span></label>
              {DEFAULT_PROJECT_STAGES.map(stageName => (
                <div key={stageName} className={s.shareInputRow}>
                  <label htmlFor={`stage-budget-${stageName}`}>{t(stageName)}</label>
                  <div>
                    <input
                      id={`stage-budget-${stageName}`}
                      className="inp"
                      type="number"
                      min="0"
                      placeholder="0"
                      value={stageBudgets[stageName] ?? ''}
                      onChange={event => setStageBudgets(current => ({
                        ...current,
                        [stageName]: event.target.value,
                      }))}
                    />
                  </div>
                </div>
              ))}
            </div>
            {partnerCodes.length > 1 && (
              <div className={s.field}>
                <label className={s.lbl}>{t('Partner ownership shares')}</label>
                {partnerCodes.map((code, index) => (
                  <div key={code} className={s.shareInputRow}>
                    <label htmlFor={`partner-share-${code}`}>{partnerNames[index]}</label>
                    <div>
                      <input
                        id={`partner-share-${code}`}
                        className="inp"
                        type="number"
                        min="0"
                        max="100"
                        step="0.01"
                        inputMode="decimal"
                        value={partnerShares[code] ?? ''}
                        onChange={event => setPartnerShares(current => ({
                          ...current,
                          [code]: event.target.value,
                        }))}
                      />
                      <span>%</span>
                    </div>
                  </div>
                ))}
                <div className={s.shareTotal}>
                  {t('Total: {total}% — must equal 100%.', { total: partnerCodes.reduce((total, code) => total + (Number(partnerShares[code]) || 0), 0).toFixed(2) })}
                </div>
              </div>
            )}
            <div className={s.field}>
              <label className={s.lbl}>{t('Colour')}</label>
              <div className={s.colorRow}>
                {COLORS.map(c => (
                  <button key={c} className={s.colorDot + (color===c ? ' '+s.colorDotSel : '')} style={{ background: c }} onClick={() => setColor(c)} />
                ))}
              </div>
            </div>
            <button className="btn-prim" onClick={save} disabled={saving}>{saving ? t('Saving…') : editing ? t('Update') : t('Create Project')}</button>
          </div>
        </>
      )}
    </div>
  )
}
