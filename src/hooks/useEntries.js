

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase, decodeEntry, encodeDesc, fmtDate } from '../lib/supabase'
import { useStore, usePersistedStore } from '../store'
import { addAuditEvent } from '../lib/businessTools'
import { getExpenseApprovalState, isApprovedExpenseProtectedEdit } from '../lib/expenseApproval'
import { translate } from '../i18n'

const EXPENSE_PAGE_SIZE = 500

const makeReceiptPath = (companyId, userId, extension) => {
  const fileId = globalThis.crypto?.randomUUID
    ? globalThis.crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`
  return `${companyId}/${userId}/${fileId}.${extension}`
}

let toastFn = null
export const registerToast = fn => { toastFn = fn }
const toast = msg => toastFn?.(msg)

export function useEntries() {
  const { user, role, projectIds, setEntries, setCustomCats, addEntry, patchEntry, dropEntry, setSyncStatus } = useStore()
  const { activeCompany, locale, offlineQueue, addToOfflineQueue, removeFromOfflineQueue, updateOfflineQueueRow } = usePersistedStore()
  const queryClient = useQueryClient()
  const companyId = activeCompany?.id
  const assertCanModifyEntry = (entry, action) => {
    if (role === 'owner') return
    if (role === 'partner' && entry?.created_by === user?.id) return
    if (role === 'employee'
      && entry?.created_by === user?.id
      && (entry.status === 'pending' || (action === 'edit' && entry.status === 'approved'))) return
    if (role === 'partner') {
      throw new Error(`Partners can only ${action} expenses they created.`)
    }
    if (role === 'employee') {
      const rule = action === 'edit'
        ? 'edit your own pending expenses or request corrections to your approved expenses'
        : 'delete your own expenses while they are pending approval'
      throw new Error(`You can only ${rule}.`)
    }
    throw new Error(`You do not have permission to ${action} this expense.`)
  }

  // ── Load entries + categories ──────────────────────────────
  const query = useQuery({
    queryKey: ['entries', companyId, projectIds],
    enabled:  !!companyId && !!user,
    staleTime: 30_000,
    queryFn: async () => {
      setSyncStatus('sync')
      try {
        const fetchExpenses = async () => {
          const allRows = []
          for (let offset = 0; ; offset += EXPENSE_PAGE_SIZE) {
            let expenseQuery = supabase.from('expenses').select('*')
              .eq('company_id', companyId)
              .is('voided_at', null)
              .order('created_at', { ascending: false })
              .order('id', { ascending: false })
            if (role === 'employee') expenseQuery = expenseQuery.eq('created_by', user.id)
            if (projectIds.length) expenseQuery = expenseQuery.in('project_id', projectIds)

            const { data, error } = await expenseQuery.range(offset, offset + EXPENSE_PAGE_SIZE - 1)
            if (error) throw error
            const page = data || []
            allRows.push(...page)
            if (page.length < EXPENSE_PAGE_SIZE) return allRows
          }
        }

        const [catsRes, expenseRows] = await Promise.all([
          supabase.from('categories').select('*').eq('company_id', companyId).order('created_at'),
          fetchExpenses(),
        ])

        if (catsRes.error) throw catsRes.error

        const cats = (catsRes.data || []).map(r => ({ n: r.name, e: r.emoji, c: r.color }))
        setCustomCats(cats)

        const entries = expenseRows.map(decodeEntry)
        setEntries(entries)
        setSyncStatus('live')
        return entries
      } catch (error) {
        setSyncStatus('err')
        throw error
      }
    },
  })

  // ── Save (insert or update) ────────────────────────────────
  const saveMut = useMutation({
    mutationFn: async ({ date, person, description, amount, category, notes, payMode,
                         photoFile, existingPhotoUrl, partnerCode, projectId, stage,
                         editingId, correctionReason, advanceId }) => {

      const editingEntry = editingId
        ? useStore.getState?.().entries?.find(row => row.id === editingId)
        : null
      if (editingId) {
        assertCanModifyEntry(editingEntry, 'edit')
      }

      if (projectIds.length && !projectIds.includes(String(projectId || ''))) {
        throw new Error('You can only add entries to your assigned project.')
      }

      const willRequireCorrection = isApprovedExpenseProtectedEdit(editingEntry, {
        amount,
        photoUrl: existingPhotoUrl || '',
        hasNewPhoto: Boolean(photoFile),
      })

      if (!navigator.onLine) {
        if (willRequireCorrection) {
          throw new Error('Price changes or screenshot removals on approved expenses require an internet connection.')
        }
        if (editingId && !Number.isInteger(editingEntry?.version)) {
          throw new Error('Refresh this expense before editing it offline.')
        }
        const approvalState = getExpenseApprovalState(
          role,
          amount,
          activeCompany?.employee_auto_approval_limit
        )
        let photoData = null
        if (existingPhotoUrl?.startsWith('data:image/')) {
          photoData = existingPhotoUrl
        }
        const queuedId = globalThis.crypto?.randomUUID
          ? `offline-${globalThis.crypto.randomUUID()}`
          : `offline-${Date.now()}-${Math.random().toString(36).slice(2)}`
        const queued = {
          id: queuedId,
          date, person, description, amount, category, notes, payMode,
          existingPhotoUrl: existingPhotoUrl?.startsWith('data:') ? null : (existingPhotoUrl || null),
          partnerCode, editingId,
          advanceId: advanceId || null,
          expectedVersion: editingEntry?.version,
          photoData,
          projectId,
          stage: stage || null,
          queuedAt: new Date().toISOString(),
        }
        const offlineStatus = editingEntry?.status === 'approved'
          ? 'approved'
          : approvalState.status
        const offlineApprovalRequired = editingEntry?.status === 'approved'
          ? (editingEntry?.approval_required ?? false)
          : approvalState.approval_required
        addToOfflineQueue(queued)
        addEntry({
          id: queued.id, date: fmtDate(date), person, description, amount, category,
          notes, payMode, photoUrl: existingPhotoUrl, partner: partnerCode,
          project_id: projectId || null,
          advance_id: advanceId || null,
          stage: stage || null,
          status: offlineStatus,
          approval_required: offlineApprovalRequired,
        })
        setSyncStatus('offline')
        toast('📴 Saved offline — queued for sync')
        addAuditEvent(companyId, { action:'Offline entry queued', details:`${person} · ₹${amount}`, icon:'📴', actor:user?.email })
        return 'queued'
      }

      let finalPhotoUrl = existingPhotoUrl?.startsWith('data:') ? null : existingPhotoUrl
      if (photoFile) {
        if (!user?.id) throw new Error('Sign in again before uploading a receipt.')
        const ext = photoFile.name?.split('.').pop() || (photoFile.type === 'image/png' ? 'png' : 'jpg')
        const fn = makeReceiptPath(companyId, user.id, ext)
        const { error: upErr } = await supabase.storage.from('receipts').upload(fn, photoFile)
        if (upErr) throw new Error('Photo upload failed: ' + upErr.message)
        finalPhotoUrl = supabase.storage.from('receipts').getPublicUrl(fn).data.publicUrl
      }

      const finalDesc = encodeDesc(description, { notes, payMode, stage })
      const isEmp = role === 'employee'
      const approvalState = getExpenseApprovalState(
        role,
        amount,
        activeCompany?.employee_auto_approval_limit
      )
      const dbRow = {
        company_id: companyId,
        date:       fmtDate(date),  // date is YYYY-MM-DD from <input type='date'>
        partner:    isEmp ? null : (partnerCode || null),
        person,
        description: finalDesc,
        amount,
        category,
        photo_url: finalPhotoUrl || null,
        project_id: projectId || null,
        advance_id: advanceId || null,
        created_by:       user?.id || null,
        status:           approvalState.status,
        approval_required: approvalState.approval_required,
      }

      if (editingId) {
        if (!Number.isInteger(editingEntry?.version)) {
          throw new Error('This expense is missing its version. Refresh and try again.')
        }
        if (isApprovedExpenseProtectedEdit(editingEntry, {
          amount,
          photoUrl: finalPhotoUrl,
          hasNewPhoto: Boolean(photoFile),
        })) {
          if (String(correctionReason || '').trim().length < 4) {
            throw new Error('Enter a reason with at least four characters for this correction.')
          }
          const proposedData = {
            date: dbRow.date,
            person,
            description: finalDesc,
            amount,
            category,
            partner: dbRow.partner,
            photo_url: dbRow.photo_url,
            project_id: dbRow.project_id,
          }
          const { data, error } = await supabase.rpc('request_expense_correction', {
            p_expense_id: editingId,
            p_reason: correctionReason.trim(),
            p_proposed_data: proposedData,
            p_expected_version: editingEntry.version,
          })
          if (error) {
            if (error.code === '23505' || /expense_change_requests_one_pending_per_expense_idx/i.test(error.message || '')) {
              throw new Error('A correction request is already pending review for this expense in Approvals.')
            }
            throw error
          }
          if (!data) throw new Error('The correction request was not saved.')
          addAuditEvent(companyId, {
            action: 'Expense correction requested',
            details: `${person} · ${category} · ₹${amount}`,
            icon: '📝',
            actor: user?.email,
          })
          toast(translate(locale, 'Correction request submitted for approval'))
          return 'correction_requested'
        }

        const keepApproved = editingEntry?.status === 'approved'
        const updateRow = {
          ...dbRow,
          created_by: editingEntry?.created_by || dbRow.created_by,
          ...(keepApproved
            ? {
                status: 'approved',
                approval_required: editingEntry?.approval_required ?? false,
              }
            : {}),
        }
        delete updateRow.company_id
        const { data, error } = await supabase.from('expenses')
          .update(updateRow)
          .eq('id', editingId)
          .eq('version', editingEntry.version)
          .select()
          .maybeSingle()
        if (error) {
          if (keepApproved && /Approved expenses can only change through an approved correction request|row-level security/i.test(error.message || '')) {
            throw new Error('Run supabase/allow_safe_approved_expense_edits.sql in Supabase SQL Editor to allow editing approved entries without approval.')
          }
          throw error
        }
        if (!data) throw new Error('This expense changed since you opened it. Refresh and try again.')
        patchEntry(editingId, {
          date: dbRow.date,
          person,
          description,
          amount,
          category,
          notes,
          payMode,
          stage: stage || null,
          photoUrl: dbRow.photo_url,
          project_id: dbRow.project_id,
          partner: dbRow.partner,
          status: data?.status || updateRow.status,
          approval_required: data?.approval_required ?? updateRow.approval_required,
          version: data.version,
          updated_at: data.updated_at,
        })
        addAuditEvent(companyId, { action:'Entry updated', details:`${person} · ${category} · ₹${amount}`, icon:'✏️', actor:user?.email })
        toast('✓ Entry updated')
        return 'updated'
      } else {
        const { data, error } = await supabase.from('expenses').insert([dbRow]).select()
        if (error) throw error
        if (!data || !data[0]) throw new Error('No data returned from insert')
        const savedEntry = decodeEntry(data[0])
        addEntry(savedEntry)
        const approvalRequired = savedEntry.status === 'pending'
        addAuditEvent(companyId, {
          action: approvalRequired ? 'Entry submitted' : 'Entry created',
          details:`${person} · ${category} · ₹${amount}`,
          icon: approvalRequired ? '📤' : '➕',
          actor:user?.email,
        })
        toast(approvalRequired ? '📤 Submitted for approval' : isEmp ? '✓ Auto-approved' : '✓ Saved')
        return 'inserted'
      }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['employee-cash-advances', companyId] }),
    onError: err => { setSyncStatus('err'); toast('Save failed: ' + err.message) }
  })

  // ── Delete ─────────────────────────────────────────────────
  const deleteMut = useMutation({
    mutationFn: async ({ id, reason }) => {
      const entry = useStore.getState?.().entries?.find(row => row.id === id)
      assertCanModifyEntry(entry, 'delete')
      if (!navigator.onLine) throw new Error('Voiding an expense requires an internet connection.')
      if (projectIds.length && !projectIds.includes(String(entry?.project_id || ''))) {
        throw new Error('You can only delete entries from your assigned project.')
      }
      if (String(reason || '').trim().length < 4) {
        throw new Error('Enter a reason with at least four characters.')
      }
      const { error } = await supabase.rpc('void_expense', {
        p_expense_id: id,
        p_reason: reason.trim(),
      })
      if (error) throw error
      dropEntry(id)
      addAuditEvent(companyId, { action:'Entry voided', details:`${entry?.person || id} · ${reason.trim()}`, icon:'🧾', actor:user?.email })
      toast(translate(locale, 'Expense voided'))
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['employee-cash-advances', companyId] })
  })

  // ── Bulk delete ────────────────────────────────────────────
  const bulkDeleteMut = useMutation({
    mutationFn: async ({ ids, reason }) => {
      const entries = useStore.getState().entries
      ids.forEach(id => assertCanModifyEntry(entries.find(row => row.id === id), 'delete'))
      if (!navigator.onLine) throw new Error('Voiding expenses requires an internet connection.')
      if (String(reason || '').trim().length < 4) {
        throw new Error('Enter a reason with at least four characters.')
      }
      if (projectIds.length && ids.some(id => !projectIds.includes(String(entries.find(row => row.id === id)?.project_id || '')))) {
        throw new Error('You can only delete entries from your assigned project.')
      }
      const { data, error } = await supabase.rpc('void_expenses', {
        p_expense_ids: ids,
        p_reason: reason.trim(),
      })
      if (error) throw error
      if (data !== ids.length) throw new Error('Not all selected expenses were voided. Refresh and verify the entries.')
      ids.forEach(id => dropEntry(id))
      addAuditEvent(companyId, { action:'Expenses voided', details:`${ids.length} entries · ${reason.trim()}`, icon:'🧾', actor:user?.email })
      toast(translate(locale, '{count} expenses voided', { count: ids.length }))
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['employee-cash-advances', companyId] })
  })

  // ── Realtime subscription ──────────────────────────────────
  const startRealtime = () => {
    const hasProjectAccess = row => !projectIds.length || projectIds.includes(String(row?.project_id || ''))
    const ch = supabase
      .channel('exp-' + companyId)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'expenses', filter: `company_id=eq.${companyId}` },
        payload => {
          if (payload.eventType === 'INSERT' && !payload.new.voided_at && hasProjectAccess(payload.new)) {
            const entry = decodeEntry(payload.new)
            addEntry(entry)
            if (['owner', 'partner'].includes(role) && entry.status === 'pending') {
              toast(`🔔 ${translate(locale, 'New expense awaiting approval: {person}', {
                person: entry.person || 'Employee',
              })}`)
            }
          }
          if (payload.eventType === 'DELETE')  dropEntry(payload.old.id)
          if (payload.eventType === 'UPDATE') {
            if (payload.new.voided_at) dropEntry(payload.new.id)
            else if (hasProjectAccess(payload.new)) patchEntry(payload.new.id, decodeEntry(payload.new))
            else dropEntry(payload.new.id)
          }
        })
      .subscribe()
    return ch
  }

  const syncOfflineQueue = async () => {
    if (!navigator.onLine || offlineQueue.length === 0) return 0
    let synced = 0
    for (const row of [...offlineQueue]) {
      if ((row.retryCount || 0) >= 10) {
        toast('An offline entry has exceeded retries. Open the offline queue to retry or remove it.')
        continue
      }
      if (row.nextRetryAt && Date.now() < row.nextRetryAt) continue
      if (projectIds.length && !projectIds.includes(String(row.projectId || ''))) {
        toast('An offline entry is outside your assigned project and was not synced.')
        continue
      }
      const queuedEntry = row.editingId
        ? useStore.getState().entries.find(entry => entry.id === row.editingId)
        : null
      if (row.editingId) {
        try {
          assertCanModifyEntry(queuedEntry, 'edit')
        } catch (error) {
          toast(error.message)
          continue
        }
        if (!Number.isInteger(row.expectedVersion) || isApprovedExpenseProtectedEdit(queuedEntry, {
          amount: row.amount,
          photoUrl: row.existingPhotoUrl || '',
          hasNewPhoto: Boolean(row.photoData),
        })) {
          toast('An offline edit is stale or requires an approved-expense correction. Reopen it online.')
          continue
        }
      }
      const approvalState = getExpenseApprovalState(
        role,
        row.amount,
        activeCompany?.employee_auto_approval_limit
      )
      const keepApprovedOffline = queuedEntry?.status === 'approved'
      const dbRow = {
        company_id: companyId,
        date: fmtDate(row.date),
        partner: role === 'employee' ? null : (row.partnerCode || null),
        person: row.person,
        description: encodeDesc(row.description, { notes: row.notes, payMode: row.payMode, stage: row.stage }),
        amount: row.amount,
        category: row.category,
        photo_url: row.existingPhotoUrl?.startsWith('data:') ? null : (row.existingPhotoUrl || null),
        project_id: row.projectId || null,
        advance_id: row.advanceId || null,
        created_by: queuedEntry?.created_by || user?.id || null,
        status: keepApprovedOffline ? 'approved' : approvalState.status,
        approval_required: keepApprovedOffline
          ? (queuedEntry?.approval_required ?? false)
          : approvalState.approval_required,
      }
      let resultError = null
      for (let attempt = 0; attempt < 3; attempt++) {
        if (row.photoData && !dbRow.photo_url) {
          const response = await fetch(row.photoData)
          const blob = await response.blob()
          const ext = blob.type === 'image/png' ? 'png' : 'jpg'
          const fn = makeReceiptPath(companyId, user.id, ext)
          const uploadPayload = typeof File !== 'undefined'
            ? new File([blob], `receipt.${ext}`, { type: blob.type || 'image/jpeg' })
            : blob
          const { error: upErr } = await supabase.storage.from('receipts').upload(fn, uploadPayload)
          if (upErr) {
            resultError = upErr
          } else {
            dbRow.photo_url = supabase.storage.from('receipts').getPublicUrl(fn).data.publicUrl
          }
        }
        if (resultError) {
          await new Promise(resolve => setTimeout(resolve, 150 * (2 ** attempt)))
          continue
        }
        const result = row.editingId
          ? await supabase.from('expenses').update(dbRow)
            .eq('id', row.editingId)
            .eq('version', row.expectedVersion)
            .select('id')
            .maybeSingle()
          : await supabase.from('expenses').insert([dbRow])
        resultError = result.error
        if (!resultError && row.editingId && !result.data) {
          resultError = new Error('The expense changed while this edit was offline. Reopen and review it.')
        }
        if (!resultError) break
        if (attempt < 2) {
          await new Promise(resolve => setTimeout(resolve, 150 * (2 ** attempt)))
        }
      }
      if (!resultError) {
        synced++
        removeFromOfflineQueue(row.id)
      } else {
        const retryCount = (row.retryCount || 0) + 1
        updateOfflineQueueRow(row.id, {
          retryCount,
          nextRetryAt: Date.now() + Math.min(60_000, 1000 * (2 ** Math.min(retryCount, 6))),
          lastError: resultError.message || 'Sync failed',
        })
      }
    }
    if (synced) {
      setSyncStatus('live')
      toast(`✓ Synced ${synced} offline entry${synced === 1 ? '' : 'ies'}`)
      query.refetch()
      queryClient.invalidateQueries({ queryKey: ['employee-cash-advances', companyId] })
    }
    return synced
  }

  return {
    isLoading:   query.isLoading,
    isFetching:  query.isFetching,
    refetch:     query.refetch,
    save:        saveMut.mutateAsync,
    isSaving:    saveMut.isPending,
    remove:      ({ id, reason }) => deleteMut.mutateAsync({ id, reason }),
    bulkDelete:  ({ ids, reason }) => bulkDeleteMut.mutateAsync({ ids, reason }),
    startRealtime,
    syncOfflineQueue,
  }
}