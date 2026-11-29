import { useState, useMemo, useRef, useEffect } from 'react'
import { useStore, usePersistedStore, ROLE } from '../store'
import { supabase, fmt } from '../lib/supabase'
import { useToast } from '../components/Toast'
import { useDialogAccessibility } from '../hooks/useDialogAccessibility'
import { useI18n } from '../hooks/useI18n'
import { DEFAULT_EMPLOYEE_AUTO_APPROVAL_LIMIT } from '../lib/expenseApproval'
import s from './Approvals.module.css'

export default function Approvals() {
  const { t } = useI18n()
  const toast = useToast()
  const { entries, role, patchEntry } = useStore()
  const { activeCompany, setActiveCompany } = usePersistedStore()
  const sym = activeCompany?.currency === 'USD' ? '$' : activeCompany?.currency === 'EUR' ? '€' : '₹'

  const [rejectId,  setRejectId]  = useState(null)
  const [reason,    setReason]    = useState('')
  const [loading,   setLoading]   = useState({})
  const [approvalLimit, setApprovalLimit] = useState(String(
    activeCompany?.employee_auto_approval_limit ?? DEFAULT_EMPLOYEE_AUTO_APPROVAL_LIMIT
  ))
  const [savingLimit, setSavingLimit] = useState(false)
  const rejectDialogRef = useRef(null)

  useDialogAccessibility(!!rejectId, rejectDialogRef, () => setRejectId(null))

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
  const rejected = useMemo(() => entries.filter(e => e.status === 'rejected'), [entries])
  const approved = useMemo(() => entries.filter(e => e.status === 'approved').slice(0,20), [entries])

  const setLoad = (id, v) => setLoading(l => ({ ...l, [id]: v }))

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
    setLoad(id, true)
    const { error } = await supabase.from('expenses').update({ status: 'approved', rejection_reason: null }).eq('id', id)
    if (error) { toast(t('Failed: {error}', { error: error.message })) }
    else { patchEntry(id, { status: 'approved', rejection_reason: null }); toast(t('✅ Approved')) }
    setLoad(id, false)
  }

  const reject = async () => {
    if (!canApprove) { toast(t('Only owners/partners can reject')); return }
    setLoad(rejectId, true)
    const { error } = await supabase.from('expenses').update({ status: 'rejected', rejection_reason: reason || t('No reason given') }).eq('id', rejectId)
    if (error) { toast(t('Failed: {error}', { error: error.message })) }
    else { patchEntry(rejectId, { status: 'rejected', rejection_reason: reason || t('No reason given') }); toast(t('✕ Rejected')) }
    setLoad(rejectId, false)
    setRejectId(null); setReason('')
  }

  const reopen = async (id) => {
    setLoad(id, true)
    const { error } = await supabase.from('expenses').update({ status: 'pending', rejection_reason: null }).eq('id', id)
    if (error) { toast(t('Failed: {error}', { error: error.message })) }
    else { patchEntry(id, { status: 'pending', rejection_reason: null }); toast(t('↩ Moved back to pending')) }
    setLoad(id, false)
  }

  const EntryCard = ({ e, actions }) => (
    <div className={s.card}>
      <div className={s.cardTop}>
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
        {pending.length === 0 ? (
          <div className={s.empty}>{t("No pending entries — you're all caught up ✅")}</div>
        ) : pending.map(e => (
          <EntryCard key={e.id} e={e} actions={canApprove && (
            <>
              <button
                className={s.approveBtn}
                disabled={loading[e.id]}
                onClick={() => approve(e.id)}
              >✅ {t('Approve')}</button>
              <button
                className={s.rejectBtn}
                disabled={loading[e.id]}
                onClick={() => { setRejectId(e.id); setReason('') }}
              >✕ {t('Reject')}</button>
            </>
          )} />
        ))}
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
      {rejectId && (
        <>
          <div className={s.overlay} onClick={() => setRejectId(null)} />
          <div ref={rejectDialogRef} className={s.modal + ' rise'} role="dialog" aria-modal="true" aria-labelledby="reject-entry-title" tabIndex={-1}>
            <div className={s.modalHdr}>
              <h3 id="reject-entry-title">{t('Reject Entry')}</h3>
              <button className={s.closeBtn} aria-label={t('Close reject entry dialog')} onClick={() => setRejectId(null)}>✕</button>
            </div>
            <p style={{ fontSize:13, color:'var(--txt3)', marginBottom:12 }}>{t('Provide a reason (shown to the submitter)')}</p>
            <textarea
              className="inp"
              placeholder={t("e.g. Amount doesn't match receipt…")}
              rows={3}
              value={reason}
              onChange={e => setReason(e.target.value)}
              style={{ resize:'none' }}
            />
            <div style={{ display:'flex', gap:8, marginTop:12 }}>
              <button className="btn-ghost" onClick={() => setRejectId(null)}>{t('Cancel')}</button>
              <button className={s.rejectBtn} style={{ flex:1 }} onClick={reject}>{t('Confirm Reject')}</button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
