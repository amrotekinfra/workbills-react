import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import { useStore, usePersistedStore } from '../store'

let _toast = null
export const registerEquipmentToast = fn => { _toast = fn }
const toast = msg => _toast?.(msg)

export function useEquipment() {
  const qc = useQueryClient()
  const { user }        = useStore()
  const { activeCompany } = usePersistedStore()
  const companyId = activeCompany?.id

  // ── Fetch ──────────────────────────────────────────────────────────────────
  const query = useQuery({
    queryKey:  ['equipment_hires', companyId],
    enabled:   !!companyId && !!user,
    staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('equipment_hires')
        .select('*')
        .eq('company_id', companyId)
        .order('hire_start', { ascending: false })
        .limit(500)
      if (error) throw error
      return data || []
    },
  })

  // ── Save (insert or update) ────────────────────────────────────────────────
  const saveMut = useMutation({
    mutationFn: async (row) => {
      const dbRow = { ...row, company_id: companyId, created_by: user?.id || null }
      if (row.id) {
        const { error } = await supabase.from('equipment_hires').update(dbRow).eq('id', row.id)
        if (error) throw error
        toast('✓ Equipment record updated')
      } else {
        const { error } = await supabase.from('equipment_hires').insert([dbRow])
        if (error) throw error
        toast('✓ Equipment hire logged')
      }
      qc.invalidateQueries({ queryKey: ['equipment_hires', companyId] })
    },
    onError: err => toast('Save failed: ' + err.message),
  })

  // ── Record payment (partial update) ───────────────────────────────────────
  const payMut = useMutation({
    mutationFn: async ({ id, newPaid, totalCost }) => {
      const status = newPaid <= 0 ? 'pending'
        : newPaid >= totalCost   ? 'paid'
        : 'partial'
      const { error } = await supabase
        .from('equipment_hires')
        .update({ paid_amount: newPaid, payment_status: status })
        .eq('id', id)
      if (error) throw error
      qc.invalidateQueries({ queryKey: ['equipment_hires', companyId] })
      toast(status === 'paid' ? '✅ Fully paid' : '💸 Payment recorded')
    },
    onError: err => toast('Payment failed: ' + err.message),
  })

  // ── Mark returned (close the hire) ────────────────────────────────────────
  const returnMut = useMutation({
    mutationFn: async ({ id, endDate, units, totalCost }) => {
      const { error } = await supabase
        .from('equipment_hires')
        .update({ hire_end: endDate, is_ongoing: false, units_used: units, total_cost: totalCost })
        .eq('id', id)
      if (error) throw error
      qc.invalidateQueries({ queryKey: ['equipment_hires', companyId] })
      toast('Equipment marked as returned')
    },
    onError: err => toast('Error: ' + err.message),
  })

  // ── Delete ─────────────────────────────────────────────────────────────────
  const deleteMut = useMutation({
    mutationFn: async (id) => {
      const { error } = await supabase.from('equipment_hires').delete().eq('id', id)
      if (error) throw error
      qc.invalidateQueries({ queryKey: ['equipment_hires', companyId] })
      toast('Equipment record deleted')
    },
    onError: err => toast('Delete failed: ' + err.message),
  })

  return {
    hires:      query.data || [],
    isLoading:  query.isLoading,
    refetch:    query.refetch,
    save:       saveMut.mutateAsync,
    isSaving:   saveMut.isPending,
    recordPay:  payMut.mutateAsync,
    isPaying:   payMut.isPending,
    markReturn: returnMut.mutateAsync,
    remove:     deleteMut.mutateAsync,
  }
}
