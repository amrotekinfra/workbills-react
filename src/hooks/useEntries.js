

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase, decodeEntry, encodeDesc, fmtDate } from '../lib/supabase'
import { useStore, usePersistedStore } from '../store'
import { addAuditEvent } from '../lib/businessTools'

let toastFn = null
export const registerToast = fn => { toastFn = fn }
const toast = msg => toastFn?.(msg)

export function useEntries() {
  const qc = useQueryClient()
  const { user, role, setEntries, setCustomCats, addEntry, patchEntry, dropEntry, setSyncStatus } = useStore()
  const { activeCompany, offlineQueue, addToOfflineQueue, removeFromOfflineQueue } = usePersistedStore()
  const companyId = activeCompany?.id

  // ── Load entries + categories ──────────────────────────────
  const query = useQuery({
    queryKey: ['entries', companyId],
    enabled:  !!companyId && !!user,
    staleTime: 30_000,
    queryFn: async () => {
      setSyncStatus('sync')

      const [catsRes, expRes] = await Promise.all([
        supabase.from('categories').select('*').eq('company_id', companyId).order('created_at'),
        role === 'employee'
          ? supabase.from('expenses').select('*').eq('company_id', companyId).eq('created_by', user.id).order('created_at', { ascending: false }).limit(500)
          : supabase.from('expenses').select('*').eq('company_id', companyId).order('created_at', { ascending: false }).limit(500)
      ])

      if (catsRes.error) throw catsRes.error
      if (expRes.error)  throw expRes.error

      const cats = (catsRes.data || []).map(r => ({ n: r.name, e: r.emoji, c: r.color }))
      setCustomCats(cats)

      const entries = (expRes.data || []).map(decodeEntry)
      setEntries(entries)
      setSyncStatus('live')
      return entries
    },
    onError: () => setSyncStatus('err')
  })

  // ── Save (insert or update) ────────────────────────────────
  const saveMut = useMutation({
    mutationFn: async ({ date, person, description, amount, category, notes, payMode,
                         photoFile, existingPhotoUrl, partnerCode, projectId, editingId }) => {

      if (!navigator.onLine) {
        const queued = {
          id: `offline-${Date.now()}`,
          date, person, description, amount, category, notes, payMode,
          existingPhotoUrl, partnerCode, editingId,
          projectId,
          queuedAt: new Date().toISOString(),
        }
        addToOfflineQueue(queued)
        addEntry({
          id: queued.id, date: fmtDate(date), person, description, amount, category,
          notes, payMode, photoUrl: existingPhotoUrl, partner: partnerCode,
          project_id: projectId || null,
          status: role === 'employee' ? 'pending' : 'approved',
        })
        setSyncStatus('offline')
        toast('📴 Saved offline — queued for sync')
        addAuditEvent(companyId, { action:'Offline entry queued', details:`${person} · ₹${amount}`, icon:'📴', actor:user?.email })
        return 'queued'
      }

      let finalPhotoUrl = existingPhotoUrl
      if (photoFile) {
        const ext = photoFile.name.split('.').pop()
        const fn  = `${Date.now()}.${ext}`
        const { error: upErr } = await supabase.storage.from('receipts').upload(fn, photoFile)
        if (upErr) throw new Error('Photo upload failed: ' + upErr.message)
        finalPhotoUrl = supabase.storage.from('receipts').getPublicUrl(fn).data.publicUrl
      }

      const finalDesc = encodeDesc(description, { notes, payMode })
      const isEmp = role === 'employee'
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
        status:           isEmp ? 'pending' : 'approved',
        approval_required: isEmp,
      }

      if (editingId) {
        const { error } = await supabase.from('expenses').update(dbRow).eq('id', editingId)
        if (error) throw error
        patchEntry(editingId, { date: dbRow.date, person, description, amount, category, notes, payMode, photoUrl: dbRow.photo_url, project_id:dbRow.project_id, partner: dbRow.partner, status: dbRow.status })
        addAuditEvent(companyId, { action:'Entry updated', details:`${person} · ${category} · ₹${amount}`, icon:'✏️', actor:user?.email })
        toast('✓ Entry updated')
        return 'updated'
      } else {
        const { data, error } = await supabase.from('expenses').insert([dbRow]).select()
        if (error) throw error
        if (!data || !data[0]) throw new Error('No data returned from insert')
        addEntry(decodeEntry(data[0]))
        addAuditEvent(companyId, { action:isEmp ? 'Entry submitted' : 'Entry created', details:`${person} · ${category} · ₹${amount}`, icon:isEmp?'📤':'➕', actor:user?.email })
        toast(isEmp ? '📤 Submitted for approval' : '✓ Saved')
        return 'inserted'
      }
    },
    onError: err => { setSyncStatus('err'); toast('Save failed: ' + err.message) }
  })

  // ── Delete ─────────────────────────────────────────────────
  const deleteMut = useMutation({
    mutationFn: async id => {
      const { error } = await supabase.from('expenses').delete().eq('id', id)
      if (error) throw error
      dropEntry(id)
      addAuditEvent(companyId, { action:'Entry deleted', details:`Entry ${id}`, icon:'🗑️', actor:user?.email })
      toast('Deleted')
    },
    onError: err => toast('Delete failed: ' + err.message)
  })

  // ── Bulk delete ────────────────────────────────────────────
  const bulkDeleteMut = useMutation({
    mutationFn: async ids => {
      await Promise.all(ids.map(id => supabase.from('expenses').delete().eq('id', id)))
      ids.forEach(id => dropEntry(id))
      addAuditEvent(companyId, { action:'Bulk entries deleted', details:`${ids.length} entries`, icon:'🗑️', actor:user?.email })
      toast(`🗑 ${ids.length} entries deleted`)
    }
  })

  // ── Realtime subscription ──────────────────────────────────
  const startRealtime = () => {
    const ch = supabase
      .channel('exp-' + companyId)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'expenses', filter: `company_id=eq.${companyId}` },
        payload => {
          if (payload.eventType === 'INSERT')  addEntry(decodeEntry(payload.new))
          if (payload.eventType === 'DELETE')  dropEntry(payload.old.id)
          if (payload.eventType === 'UPDATE')  patchEntry(payload.new.id, decodeEntry(payload.new))
        })
      .subscribe()
    return ch
  }

  const syncOfflineQueue = async () => {
    if (!navigator.onLine || offlineQueue.length === 0) return 0
    let synced = 0
    for (const row of [...offlineQueue]) {
      const dbRow = {
        company_id: companyId,
        date: fmtDate(row.date),
        partner: role === 'employee' ? null : (row.partnerCode || null),
        person: row.person,
        description: encodeDesc(row.description, { notes: row.notes, payMode: row.payMode }),
        amount: row.amount,
        category: row.category,
        photo_url: row.existingPhotoUrl || null,
        project_id: row.projectId || null,
        created_by: user?.id || null,
        status: role === 'employee' ? 'pending' : 'approved',
        approval_required: role === 'employee',
      }
      const { error } = await supabase.from('expenses').insert([dbRow])
      if (!error) {
        synced++
        removeFromOfflineQueue(row.id)
      }
    }
    if (synced) {
      setSyncStatus('live')
      toast(`✓ Synced ${synced} offline entry${synced === 1 ? '' : 'ies'}`)
      refetch()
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