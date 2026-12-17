import { useState, useMemo, useRef, useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useStore, usePersistedStore, ROLE } from '../store'
import { supabase, fmt, decodeEntry } from '../lib/supabase'
import { useToast } from '../components/Toast'
import { useDialogAccessibility } from '../hooks/useDialogAccessibility'
import { useI18n } from '../hooks/useI18n'
import { DEFAULT_EMPLOYEE_AUTO_APPROVAL_LIMIT } from '../lib/expenseApproval'
import s from './Approvals.module.css'

export default function Approvals() {
  const { t } = useI18n()
  const toast = useToast()
  const { entries, role, user, patchEntry } = useStore()
  const { activeCompany, setActiveCompany } = usePersistedStore()
  const queryClient = useQueryClient()
  const sym = activeCompany?.currency === 'USD' ? '$' : activeCompany?.currency === 'EUR' ? '€' : '₹'

  const [rejectId,  setRejectId]  = useState(null)
  const [correctionRejectId, setCorrectionRejectId] = useState(null)
  const [reason,    setReason]    = useState('')
  const [loading,   setLoading]   = useState({})
  const [selectedIds, setSelectedIds] = useState(() => new Set())
  const [batchApproving, setBatchApproving] = useState(false)
  const [correctionRequests, setCorrectionRequests] = useState([])
  const [correctionsLoading, setCorrectionsLoading] = useState(false)
  const [approvalLimit, setApprovalLimit] = useState(String(
    activeCompany?.employee_auto_approval_limit ?? DEFAULT_EMPLOYEE_AUTO_APPROVAL_LIMIT
  ))
  const [savingLimit, setSavingLimit] = useState(false)
  const rejectDialogRef = useRef(null)

  useDialogAccessibility(Boolean(rejectId || correctionRejectId), rejectDialogRef, () => {
    setRejectId(null)
    setCorrectionRejectId(null)
  })

  const canApprove = ROLE.canApprove(role)
  const canManageApprovalLimit = role === 'owner'
    && Boolean(activeCompany?.id)
    && activeCompany.id !== 'demo'

  useEffect(() => {
    setApprovalLimit(String(
      activeCompany?.employee_auto_approval_limit ?? DEFAULT_EMPLOYEE_AUTO_APPROVAL_LIMIT
    ))
  }, [activeCompany?.id, activeCompany?.employee_auto_approval_limit])

  const pending  = useMemo(() => entries.filter(e => e.status === 'pending'),  [entries])
  const reviewablePending = useMemo(
    () => pending.filter(e => e.created_by !== user?.id && Number.isInteger(e.version)),
    [pending, user?.id]
  )
  const selectedReviewable = useMemo(
    () => reviewablePending.filter(e => selectedIds.has(e.id)),
    [reviewablePending, selectedIds]
  )
  const allReviewableSelected = reviewablePending.length > 0 && selectedReviewable.length === reviewablePending.length
  const rejected = useMemo(() => entries.filter(e => e.status === 'rejected'), [entries])
  const approved = useMemo(() => entries.filter(e => e.status === 'approved').slice(0,20), [entries])

  const setLoad = (id, v) => setLoading(l => ({ ...l, [id]: v }))

  useEffect(() => {
    let active = true
    const loadCorrectionRequests = async () => {
      setCorrectionRequests([])
      setCorrectionsLoading(false)
      if (!activeCompany?.id || activeCompany.id === 'demo' || !canApprove) {
        return
      }

      setCorrectionsLoading(true)
      try {
        const { data, error } = await supabase.from('expense_change_requests')
          .select('*')
          .eq('company_id', activeCompany.id)
          .eq('status', 'pending')
          .order('requested_at', { ascending: true })
          .limit(100)
        if (!active) return
        if (error) {
          toast(t('Could not load correction requests: {error}', { error: error.message }))
        } else {
          setCorrectionRequests(data || [])
        }
      } catch (error) {
        if (active) {
          toast(t('Could not load correction requests: {error}', {
            error: error?.message || String(error),
          }))
        }
      } finally {
        if (active) setCorrectionsLoading(false)
      }
    }

    loadCorrectionRequests()
    return () => { active = false }
  }, [activeCompany?.id, canApprove, t, toast])

  const saveApprovalLimit = async event => {
    event.preventDefault()
    const limit = Number(approvalLimit)
    if (!activeCompany?.id || approvalLimit.trim() === '' || !Number.isFinite(limit) || limit < 0) {
      toast(t('Enter a valid non-negative amount.'))
      return
    }

    setSavingLimit(true)
    try {
      const { error } = await supabase.rpc('set_employee_expense_auto_approval_limit', {
        p_company_id: activeCompany.id,
        p_limit: limit,
      })
      if (error) {
        toast(t('Could not update approval limit: {error}', { error: error.message }))
        return
      }

      setActiveCompany({
        ...activeCompany,
        employee_auto_approval_limit: limit,
      })
      toast(t('✓ Approval limit updated'))
    } catch (error) {
      toast(t('Could not update approval limit: {error}', {
        error: error?.message || String(error),
      }))
    } finally {
      setSavingLimit(false)
    }
  }

  const approve = async (id) => {
    if (!canApprove) { toast(t('Only owners/partners can approve')); return }
    const entry = entries.find(item => item.id === id)
    if (entry?.created_by === user?.id) {
      toast(t('You cannot approve an expense you submitted.'))
      return
    }
    if (!Number.isInteger(entry?.version)) {
      toast(t('Refresh this expense before approving it.'))
      return
    }
    setLoad(id, true)
    try {
      const { data, error } = await supabase.from('expenses')
        .update({ status: 'approved', rejection_reason: null })
        .eq('id', id)
        .eq('status', 'pending')
        .eq('version', entry.version)
        .select('id')
        .maybeSingle()
      if (error) throw error
      if (!data) throw new Error('This expense changed. Refresh the approvals list and try again.')
      patchEntry(id, { status: 'approved', rejection_reason: null, version: entry.version + 1 })
      setSelectedIds(prev => {
        if (!prev.has(id)) return prev
        const next = new Set(prev)
        next.delete(id)
        return next
      })
      toast(t('✅ Approved'))
    } catch (error) {
      toast(t('Failed: {error}', { error: error.message || String(error) }))
    } finally {
      setLoad(id, false)
    }
  }

  const toggleSelect = id => {
    setSelectedIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleSelectAll = () => {
    if (allReviewableSelected) {
      setSelectedIds(new Set())
    } else {
      setSelectedIds(new Set(reviewablePending.map(e => e.id)))
    }
  }

  const approveSelected = async () => {
    if (!canApprove || selectedReviewable.length === 0 || batchApproving) return
    setBatchApproving(true)
    let approvedCount = 0
    let failedCount = 0
    const succeededIds = []

    try {
      for (const entry of selectedReviewable) {
        try {
          const { data, error } = await supabase.from('expenses')
            .update({ status: 'approved', rejection_reason: null })
            .eq('id', entry.id)
            .eq('status', 'pending')
            .eq('version', entry.version)
            .select('id')
            .maybeSingle()
          if (error || !data) {
            failedCount += 1
          } else {
            approvedCount += 1
            succeededIds.push(entry.id)
            patchEntry(entry.id, {
              status: 'approved',
              rejection_reason: null,
              version: entry.version + 1,
            })
          }
        } catch {
          failedCount += 1
        }
      }

      if (succeededIds.length > 0) {
        setSelectedIds(prev => {
          const next = new Set(prev)
          succeededIds.forEach(id => next.delete(id))
          return next
        })
      }

      if (failedCount === 0) {
        toast(t('✅ Approved {count} entries', { count: approvedCount }))
      } else if (approvedCount > 0) {
        toast(t('Approved {ok}, failed {fail} — refresh and retry', { ok: approvedCount, fail: failedCount }))
      } else {
        toast(t('Could not approve selected entries. Refresh and try again.'))
      }
    } finally {
      setBatchApproving(false)
    }
  }

  const reject = async () => {
    if (!canApprove) { toast(t('Only owners/partners can reject')); return }
    if (correctionRejectId) {
      const id = correctionRejectId
      setLoad(`correction-${id}`, true)
      try {
        const { error } = await supabase.rpc('review_expense_correction', {
          p_request_id: id,
          p_approve: false,
          p_reason: reason,
        })
        if (error) throw error
        setCorrectionRequests(items => items.filter(item => item.id !== id))
        toast(t('Correction request rejected'))
      } catch (error) {
        toast(t('Failed: {error}', { error: error.message || String(error) }))
      } finally {
        setLoad(`correction-${id}`, false)
      }
    } else {
      const entry = entries.find(item => item.id === rejectId)
      if (entry?.created_by === user?.id) {
        toast(t('You cannot review an expense you submitted.'))
        return
      }
      if (!Number.isInteger(entry?.version)) {
        toast(t('Refresh this expense before rejecting it.'))
        return
      }
      setLoad(rejectId, true)
      try {
        const rejectionReason = reason || t('No reason given')
        const { data, error } = await supabase.from('expenses')
          .update({ status: 'rejected', rejection_reason: rejectionReason })
          .eq('id', rejectId)
          .eq('status', 'pending')
          .eq('version', entry.version)
          .select('id')
          .maybeSingle()
        if (error) throw error
        if (!data) throw new Error('This expense changed. Refresh the approvals list and try again.')
        patchEntry(rejectId, {
          status: 'rejected',
          rejection_reason: rejectionReason,
          version: entry.version + 1,
        })
        toast(t('✕ Rejected'))
      } catch (error) {
        toast(t('Failed: {error}', { error: error.message || String(error) }))
      } finally {
        setLoad(rejectId, false)
      }
    }
    setRejectId(null)
    setCorrectionRejectId(null)
    setReason('')
  }

  const reopen = async (id) => {
    if (!canApprove) return
    const entry = entries.find(item => item.id === id)
    if (!Number.isInteger(entry?.version)) {
      toast(t('Refresh this expense before reopening it.'))
      return
    }
    setLoad(id, true)
    try {
      const { data, error } = await supabase.from('expenses')
        .update({ status: 'pending', rejection_reason: null })
        .eq('id', id)
        .eq('status', 'rejected')
        .eq('version', entry.version)
        .select('id')
        .maybeSingle()
      if (error) throw error
      if (!data) throw new Error('This expense changed. Refresh the approvals list and try again.')
      patchEntry(id, { status: 'pending', rejection_reason: null, version: entry.version + 1 })
      toast(t('↩ Moved back to pending'))
    } catch (error) {
      toast(t('Failed: {error}', { error: error.message || String(error) }))
    } finally {
      setLoad(id, false)
    }
  }

  const approveCorrection = async request => {
    if (!canApprove || request.requested_by === user?.id) {
      toast(t('You cannot review your own correction request.'))
      return
    }
    setLoad(`correction-${request.id}`, true)
    try {
      const { error } = await supabase.rpc('review_expense_correction', {
        p_request_id: request.id,
        p_approve: true,
        p_reason: null,
      })
      if (error) throw error
      setCorrectionRequests(items => items.filter(item => item.id !== request.id))
      await queryClient.invalidateQueries({ queryKey: ['entries', activeCompany?.id] })
      toast(t('Correction approved'))
    } catch (error) {
      toast(t('Failed: {error}', { error: error.message || String(error) }))
    } finally {
      setLoad(`correction-${request.id}`, false)
    }
  }

  const EntryCard = ({ e, actions, selectable = false }) => (
    <div className={s.card}>
      <div className={s.cardTop}>
        {selectable && (
          <input
            type="checkbox"
            className={s.cardCheck}
            aria-label={t('Select {person} for approval', { person: e.person })}
            checked={selectedIds.has(e.id)}
            disabled={batchApproving}
            onChange={() => toggleSelect(e.id)}
          />
        )}
        <div className={s.cardLeft}>
          <div className={s.person}>{e.person}</div>
          <div className={s.desc}>{e.description || t(e.category)}</div>
          <div className={s.meta}>
            <span className={s.tag}>{t(e.category)}</span>
            <span className={s.tag}>{e.date}</span>
            {e.payMode && <span className={s.tag}>{t(e.payMode)}</span>}
          </div>
          {e.rejection_reason && (
            <div className={s.rejectReason}>{t('Reason')}: {e.rejection_reason}</div>
          )}
        </div>
        <div className={s.cardRight}>
          <div className={s.amt}>{fmt(e.amount, sym)}</div>
        </div>
      </div>
      {actions && (
        <div className={s.cardActions}>
          {actions}
        </div>
      )}
    </div>
  )

  return (
    <div className={s.panel}>

      {canManageApprovalLimit && (
        <form className={s.approvalSettings} onSubmit={saveApprovalLimit}>
          <label htmlFor="employee-auto-approval-limit" className={s.approvalSettingsTitle}>
            {t('Employee auto-approval limit ({currency})', {
              currency: activeCompany.currency || 'INR',
            })}
          </label>
          <div className={s.approvalSettingsControls}>
            <input
              id="employee-auto-approval-limit"
              className="inp"
              type="number"
              min="0"
              step="0.01"
              required
              value={approvalLimit}
              onChange={event => setApprovalLimit(event.target.value)}
            />
            <button className={s.saveLimit} type="submit" disabled={savingLimit}>
              {savingLimit ? t('Saving…') : t('Save approval limit')}
            </button>
          </div>
          <div className={s.approvalSettingsHelp}>
            {t('Expenses at or below this amount are approved automatically; larger expenses require approval.')}
          </div>
        </form>
      )}

      {/* Pending */}
      <div className={s.section}>
        <div className={s.sectionHdr}>
          <span className={s.sectionTitle}>{t('⏳ Pending')}</span>
          <span className={s.badge + ' ' + s.badgePending}>{pending.length}</span>
        </div>
        {canApprove && reviewablePending.length > 1 && (
          <div className={s.batchBar}>
            <div className={s.batchBarActions}>
              <button
                type="button"
                className={s.batchToggleBtn}
                disabled={batchApproving}
                onClick={toggleSelectAll}
              >
                {allReviewableSelected ? t('Clear selection') : t('Select all ({count})', { count: reviewablePending.length })}
              </button>
              {selectedReviewable.length > 0 && (
                <button
                  type="button"
                  className={s.batchApproveBtn}
                  disabled={batchApproving}
                  onClick={approveSelected}
                >
                  {batchApproving
                    ? t('Approving…')
                    : t('✅ Approve selected ({count})', { count: selectedReviewable.length })}
                </button>
              )}
            </div>
          </div>
        )}
        {pending.length === 0 ? (
          <div className={s.empty}>{t("No pending entries — you're all caught up ✅")}</div>
        ) : pending.map(e => {
          const canSelect = canApprove && e.created_by !== user?.id && Number.isInteger(e.version)
          return (
          <EntryCard key={e.id} e={e} selectable={canSelect && reviewablePending.length > 1} actions={canApprove && (
            e.created_by === user?.id ? (
              <p className={s.approvalSettingsHelp}>{t('You cannot review an expense you submitted.')}</p>
            ) : (
              <>
                <button
                  className={s.approveBtn}
                  disabled={loading[e.id] || batchApproving}
                  onClick={() => approve(e.id)}
                >✅ {t('Approve')}</button>
                <button
                  className={s.rejectBtn}
                  disabled={loading[e.id] || batchApproving}
                  onClick={() => { setRejectId(e.id); setReason('') }}
                >✕ {t('Reject')}</button>
              </>
            )
          )} />
        )})}
      </div>

      {/* Rejected */}
      {rejected.length > 0 && (
        <div className={s.section}>
          <div className={s.sectionHdr}>
            <span className={s.sectionTitle}>{t('✕ Rejected')}</span>
            <span className={s.badge + ' ' + s.badgeRejected}>{rejected.length}</span>
          </div>
          {rejected.map(e => (
            <EntryCard key={e.id} e={e} actions={canApprove && (
              <button className={s.reopenBtn} disabled={loading[e.id]} onClick={() => reopen(e.id)}>
                ↩ {t('Move to Pending')}
              </button>
            )} />
          ))}
        </div>
      )}

      {(correctionsLoading || correctionRequests.length > 0) && (
        <div className={s.section}>
          <div className={s.sectionHdr}>
            <span className={s.sectionTitle}>{t('✏️ Approved-expense corrections')}</span>
            <span className={s.badge + ' ' + s.badgePending}>{correctionRequests.length}</span>
          </div>
          {correctionsLoading && <div className={s.empty}>{t('Loading correction requests…')}</div>}
          {correctionRequests.map(request => {
            const current = decodeEntry({ ...request.before_data, id: request.expense_id })
            const proposed = decodeEntry({
              ...request.before_data,
              ...request.proposed_data,
              id: request.expense_id,
            })
            const changedFields = [
              ['Date', current.date, proposed.date],
              ['Person / Company', current.person, proposed.person],
              ['Amount', fmt(current.amount, sym), fmt(proposed.amount, sym)],
              ['Category', current.category, proposed.category],
              ['Description', current.description, proposed.description],
              ['Partner', current.partner || t('Unassigned'), proposed.partner || t('Unassigned')],
              ['Project / Site', current.project_id || t('Unassigned'), proposed.project_id || t('Unassigned')],
            ].filter(([, before, after]) => before !== after)
            const isOwnRequest = request.requested_by === user?.id

            return (
              <div className={s.card} key={request.id}>
                <div className={s.person}>{current.person || t('Expense correction')}</div>
                <div className={s.desc}>{t('Requested by {email}', { email: request.requested_by_email || t('Team member') })}</div>
                <div className={s.rejectReason}>{t('Reason')}: {request.reason}</div>
                <div className={s.meta}>
                  {changedFields.map(([label, before, after]) => (
                    <div className={s.tag} key={label}>
                      {t(label)}: {before || '—'} → {after || '—'}
                    </div>
                  ))}
                </div>
                {isOwnRequest ? (
                  <div className={s.empty}>{t('Another owner or partner must review your correction request.')}</div>
                ) : (
                  <div className={s.cardActions}>
                    <button
                      className={s.approveBtn}
                      disabled={loading[`correction-${request.id}`]}
                      onClick={() => approveCorrection(request)}
                    >✅ {t('Approve correction')}</button>
                    <button
                      className={s.rejectBtn}
                      disabled={loading[`correction-${request.id}`]}
                      onClick={() => { setCorrectionRejectId(request.id); setReason('') }}
                    >✕ {t('Reject correction')}</button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Recently approved */}
      {approved.length > 0 && (
        <div className={s.section}>
          <div className={s.sectionHdr}>
            <span className={s.sectionTitle}>{t('✅ Recently Approved')}</span>
            <span className={s.badge + ' ' + s.badgeApproved}>{approved.length}</span>
          </div>
          {approved.slice(0,5).map(e => (
            <EntryCard key={e.id} e={e} actions={null} />
          ))}
        </div>
      )}

      {/* Reject reason modal */}
      {(rejectId || correctionRejectId) && (
        <>
          <div className={s.overlay} onClick={() => { setRejectId(null); setCorrectionRejectId(null) }} />
          <div ref={rejectDialogRef} className={s.modal + ' rise'} role="dialog" aria-modal="true" aria-labelledby="reject-entry-title" tabIndex={-1}>
            <div className={s.modalHdr}>
              <h3 id="reject-entry-title">{correctionRejectId ? t('Reject correction request') : t('Reject Entry')}</h3>
              <button className={s.closeBtn} aria-label={t('Close reject entry dialog')} onClick={() => { setRejectId(null); setCorrectionRejectId(null) }}>✕</button>
            </div>
            <p style={{ fontSize:13, color:'var(--txt3)', marginBottom:12 }}>
              {correctionRejectId
                ? t('Provide a reason with at least four characters.')
                : t('Provide a reason (shown to the submitter)')}
            </p>
            <textarea
              className="inp"
              placeholder={t("e.g. Amount doesn't match receipt…")}
              rows={3}
              value={reason}
              onChange={e => setReason(e.target.value)}
              style={{ resize:'none' }}
            />
            <div style={{ display:'flex', gap:8, marginTop:12 }}>
              <button className="btn-ghost" onClick={() => { setRejectId(null); setCorrectionRejectId(null) }}>{t('Cancel')}</button>
              <button
                className={s.rejectBtn}
                style={{ flex:1 }}
                onClick={reject}
                disabled={Boolean(correctionRejectId) && reason.trim().length < 4}
              >{t('Confirm Reject')}</button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
