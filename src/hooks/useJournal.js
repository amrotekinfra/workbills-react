import { useQuery, useMutation } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import { useStore, usePersistedStore } from '../store'

export function useJournal() {
  const { user, projectIds, setSyncStatus } = useStore()
  const { activeCompany } = usePersistedStore()
  const cid = activeCompany?.id

  const query = useQuery({
    queryKey: ['site_journal', cid, projectIds],
    enabled: !!cid && !!user,
    staleTime: 30_000,
    queryFn: async () => {
      setSyncStatus('sync')
      try {
        let journalQuery = supabase
          .from('site_journal')
          .select('*')
          .eq('company_id', cid)
          .order('date', { ascending: false })
          .limit(365)
        if (projectIds.length) journalQuery = journalQuery.in('project_id', projectIds)
        const { data, error } = await journalQuery
        if (error) throw error
        setSyncStatus('live')
        return data || []
      } catch (error) {
        setSyncStatus('err')
        throw error
      }
    },
  })

  const saveMut = useMutation({
    mutationFn: async (entry) => {
      if (projectIds.length && !projectIds.includes(String(entry.project_id || ''))) {
        throw new Error('You can only add journal entries to your assigned project.')
      }
      const row = {
        company_id:     cid,
        date:           entry.date,
        project_id:     entry.project_id || '',
        weather:        entry.weather        || 'sunny',
        progress:       entry.progress       || 'on_track',
        workers_count:  entry.workers_count  || 0,
        workers_notes:  entry.workers_notes  || null,
        activities:     entry.activities     || null,
        materials:      entry.materials      || null,
        equipment:      entry.equipment      || null,
        observations:   entry.observations   || null,
        visitors:       entry.visitors       || null,
        notes:          entry.notes          || null,
        created_by:     user?.id             || null,
        updated_at:     new Date().toISOString(),
      }
      const request = entry.id
        ? supabase.from('site_journal').update(row).eq('id', entry.id)
        : supabase.from('site_journal').upsert([row], { onConflict: 'company_id,date,project_id' })
      const { data, error } = await request.select()
      if (error) throw error
      return data[0]
    },
    onSuccess: () => query.refetch(),
  })

  const deleteMut = useMutation({
    mutationFn: async (id) => {
      const journal = query.data?.find(row => row.id === id)
      if (projectIds.length && !projectIds.includes(String(journal?.project_id || ''))) {
        throw new Error('You can only delete journal entries from your assigned project.')
      }
      const { error } = await supabase
        .from('site_journal')
        .delete()
        .eq('id', id)
      if (error) throw error
    },
    onSuccess: () => query.refetch(),
  })

  const startRealtime = () =>
    supabase
      .channel('journal-' + cid)
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'site_journal', filter: `company_id=eq.${cid}` },
        () => query.refetch()
      )
      .subscribe()

  return {
    journals:    query.data || [],
    isLoading:   query.isLoading,
    refetch:     query.refetch,
    save:        saveMut.mutateAsync,
    isSaving:    saveMut.isPending,
    remove:      deleteMut.mutateAsync,
    startRealtime,
  }
}
