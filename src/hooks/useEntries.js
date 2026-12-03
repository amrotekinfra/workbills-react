

import { useQuery, useMutation } from '@tanstack/react-query'
import { supabase, decodeEntry, encodeDesc, fmtDate } from '../lib/supabase'
import { useStore, usePersistedStore } from '../store'
import { addAuditEvent } from '../lib/businessTools'
import { getExpenseApprovalState } from '../lib/expenseApproval'
import { translate } from '../i18n'

const EXPENSE_PAGE_SIZE = 500

let toastFn = null
export const registerToast = fn => { toastFn = fn }
const toast = msg => toastFn?.(msg)

export function useEntries() {
  const { user, role, projectIds, setEntries, setCustomCats, addEntry, patchEntry, dropEntry, setSyncStatus } = useStore()
  const { activeCompany, locale, offlineQueue, addToOfflineQueue, removeFromOfflineQueue, updateOfflineQueueRow } = usePersistedStore()
  const companyId = activeCompany?.id
  const assertCanModifyEntry = (entry, action) => {
    if (role === 'owner') return
    if (role === 'partner' && entry?.created_by === user?.id) return
    if (role === 'employee' && entry?.created_by === user?.id && entry.status === 'pending') return
    if (role === 'partner') {
      throw new Error(`Partners can only ${action} expenses they created.`)
    }
    if (role === 'employee') {
      throw new Error(`You can only ${action} your own expenses while they are pending approval.`)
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
                         photoFile, existingPhotoUrl, partnerCode, projectId, stage, editingId }) => {

      if (editingId) {
        const entry = useStore.getState?.().entries?.find(row => row.id === editingId)
        assertCanModifyEntry(entry, 'edit')
      }

      if (projectIds.length && !projectIds.includes(String(projectId || ''))) {
        throw new Error('You can only add entries to your assigned project.')
      }

      if (!navigator.onLine) {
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
          existingPhotoUrl, partnerCode, editingId,
          photoData,
          projectId,
          stage: stage || null,
          queuedAt: new Date().toISOString(),
        }
        addToOfflineQueue(queued)
        addEntry({
          id: queued.id, date: fmtDate(date), person, description, amount, category,
          notes, payMode, photoUrl: existingPhotoUrl, partner: partnerCode,
          project_id: projectId || null,
          stage: stage || null,
          status: approvalState.status,
          approval_required: approvalState.approval_required,
        })
        setSyncStatus('offline')
        toast('📴 Saved offline — queued for sync')
        addAuditEvent(companyId, { action:'Offline entry queued', details:`${person} · ₹${amount}`, icon:'📴', actor:user?.email })
        return 'queued'
      }

      let finalPhotoUrl = existingPhotoUrl
      if (photoFile) {
        const ext = photoFile.name?.split('.').pop() || (photoFile.type === 'image/png' ? 'png' : 'jpg')
        const fn  = `${Date.now()}.${ext}`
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
        created_by:       user?.id || null,
        status:           approvalState.status,
        approval_required: approvalState.approval_required,
      }

      if (editingId) {
        const { data, error } = await supabase.from('expenses')
          .update(dbRow)
          .eq('id', editingId)
          .select()
          .maybeSingle()
        if (error) throw error
        if (!data) throw new Error('This entry is no longer pending approval or you no longer have permission to edit it.')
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
          status: data?.status || dbRow.status,
          approval_required: data?.approval_required ?? dbRow.approval_required,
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
    onError: err => { setSyncStatus('err'); toast('Save failed: ' + err.message) }
  })

  // ── Delete ─────────────────────────────────────────────────
  const deleteMut = useMutation({
    mutationFn: async id => {
      const entry = useStore.getState?.().entries?.find(row => row.id === id)
      assertCanModifyEntry(entry, 'delete')
      if (projectIds.length && !projectIds.includes(String(entry?.project_id || ''))) {
        throw new Error('You can only delete entries from your assigned project.')
      }
      const { data, error } = await supabase.from('expenses').delete().eq('id', id).select('id').maybeSingle()
      if (error) throw error
      if (!data) throw new Error('This entry is no longer pending approval or you no longer have permission to delete it.')
      dropEntry(id)
      addAuditEvent(companyId, { action:'Entry deleted', details:`Entry ${id}`, icon:'🗑️', actor:user?.email })
      toast('Deleted')
    },
    onError: err => toast('Delete failed: ' + err.message)
  })

  // ── Bulk delete ────────────────────────────────────────────
  const bulkDeleteMut = useMutation({
    mutationFn: async ids => {
      const entries = useStore.getState().entries
      ids.forEach(id => assertCanModifyEntry(entries.find(row => row.id === id), 'delete'))
      if (projectIds.length && ids.some(id => !projectIds.includes(String(entries.find(row => row.id === id)?.project_id || '')))) {
        throw new Error('You can only delete entries from your assigned project.')
      }
      const results = await Promise.all(ids.map(id => supabase.from('expenses').delete().eq('id', id)))
      const failed = results.find(result => result.error)
      if (failed?.error) throw failed.error
      ids.forEach(id => dropEntry(id))
      addAuditEvent(companyId, { action:'Bulk entries deleted', details:`${ids.length} entries`, icon:'🗑️', actor:user?.email })
      toast(`🗑 ${ids.length} entries deleted`)
    }
  })

  // ── Realtime subscription ──────────────────────────────────
  const startRealtime = () => {
    const hasProjectAccess = row => !projectIds.length || projectIds.includes(String(row?.project_id || ''))
    const ch = supabase
      .channel('exp-' + companyId)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'expenses', filter: `company_id=eq.${companyId}` },
        payload => {
          if (payload.eventType === 'INSERT' && hasProjectAccess(payload.new)) {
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
            if (hasProjectAccess(payload.new)) patchEntry(payload.new.id, decodeEntry(payload.new))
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
      const approvalState = getExpenseApprovalState(
        role,
        row.amount,
        activeCompany?.employee_auto_approval_limit
      )
      const dbRow = {
        company_id: companyId,
        date: fmtDate(row.date),
        partner: role === 'employee' ? null : (row.partnerCode || null),
        person: row.person,
        description: encodeDesc(row.description, { notes: row.notes, payMode: row.payMode, stage: row.stage }),
        amount: row.amount,
        category: row.category,
        photo_url: row.existingPhotoUrl || null,
        project_id: row.projectId || null,
        created_by: user?.id || null,
        status: approvalState.status,
        approval_required: approvalState.approval_required,
      }
      let resultError = null
      for (let attempt = 0; attempt < 3; attempt++) {
        if (row.photoData && !dbRow.photo_url) {
          const response = await fetch(row.photoData)
          const blob = await response.blob()
          const ext = blob.type === 'image/png' ? 'png' : 'jpg'
          const fn = `${Date.now()}-${row.id}.${ext}`
          const { error: upErr } = await supabase.storage.from('receipts').upload(fn, blob)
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
          ? await supabase.from('expenses').update(dbRow).eq('id', row.editingId)
          : await supabase.from('expenses').insert([dbRow])
        resultError = result.error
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
    }
    return synced
  }

  return {
    isLoading:   query.isLoading,
    isFetching:  query.isFetching,
    refetch:     query.refetch,
    save:        saveMut.mutateAsync,
    isSaving:    saveMut.isPending,
    remove:      deleteMut.mutateAsync,
    bulkDelete:  bulkDeleteMut.mutateAsync,
    startRealtime,
    syncOfflineQueue,
  }
}