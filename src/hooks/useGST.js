import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import { useStore, usePersistedStore } from '../store'

let toastFn = null
export const registerGSTToast = fn => { toastFn = fn }
const toast = msg => toastFn?.(msg)

export function useGST() {
  const qc = useQueryClient()
  const { user } = useStore()
  const { activeCompany } = usePersistedStore()
  const companyId = activeCompany?.id

  // ── Load all GST entries for the company ───────────────────
  const query = useQuery({
    queryKey: ['gst_entries', companyId],
    enabled:  !!companyId && !!user,
    staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('gst_entries')
        .select('*')
        .eq('company_id', companyId)
        .order('txn_date', { ascending: false })
        .limit(500)
      if (error) throw error
      return data || []
    }
  })

  // ── Save (insert or update) ────────────────────────────────
  const saveMut = useMutation({
    mutationFn: async (row) => {
      const dbRow = {
        ...row,
        company_id: companyId,
        created_by: user?.id || null,
      }
      if (row.id) {
        const { error } = await supabase
          .from('gst_entries')
          .update(dbRow)
          .eq('id', row.id)
        if (error) throw error
        toast('✓ GST entry updated')
      } else {
        const { error } = await supabase
          .from('gst_entries')
          .insert([dbRow])
        if (error) throw error
        toast('✓ GST entry saved')
      }
      qc.invalidateQueries({ queryKey: ['gst_entries', companyId] })
    },
    onError: err => toast('Save failed: ' + err.message)
  })

  // ── Delete ─────────────────────────────────────────────────
  const deleteMut = useMutation({
    mutationFn: async (id) => {
      const { error } = await supabase
        .from('gst_entries')
        .delete()
        .eq('id', id)
      if (error) throw error
      qc.invalidateQueries({ queryKey: ['gst_entries', companyId] })
      toast('GST entry deleted')
    },
    onError: err => toast('Delete failed: ' + err.message)
  })

  return {
    gstEntries: query.data || [],
    isLoading:  query.isLoading,
    refetch:    query.refetch,
    save:       saveMut.mutateAsync,
    isSaving:   saveMut.isPending,
    remove:     deleteMut.mutateAsync,
    isRemoving: deleteMut.isPending,
  }
}
