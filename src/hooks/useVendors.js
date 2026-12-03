import { useQuery, useMutation } from '@tanstack/react-query'
import { supabase, fmtDate } from '../lib/supabase'
import { useStore, usePersistedStore } from '../store'

const VENDOR_LEDGER_PAGE_SIZE = 1000

// ── Hook ─────────────────────────────────────────────────────────────────────

export function useVendors() {
  const {
    user,
    setVendorLedger,
    addVendorLedger, dropVendorLedger,
    setSyncStatus,
  } = useStore()
  const { activeCompany } = usePersistedStore()
  const companyId = activeCompany?.id

  // ── Fetch all vendor_ledger rows for this company ─────────────────────────
  const query = useQuery({
    queryKey:  ['vendor_ledger', companyId],
    enabled:   !!companyId && !!user,
    staleTime: 30_000,
    queryFn:   async () => {
      setSyncStatus('sync')
      try {
        const rows = []
        for (let offset = 0; ; offset += VENDOR_LEDGER_PAGE_SIZE) {
          const { data, error } = await supabase
            .from('vendor_ledger')
            .select('*')
            .eq('company_id', companyId)
            .order('created_at', { ascending: false })
            .order('id', { ascending: false })
            .range(offset, offset + VENDOR_LEDGER_PAGE_SIZE - 1)
          if (error) throw error
          const page = data || []
          rows.push(...page)
          if (page.length < VENDOR_LEDGER_PAGE_SIZE) break
        }
        setVendorLedger(rows)
        setSyncStatus('live')
        return rows
      } catch (error) {
        setSyncStatus('err')
        throw error
      }
    },
  })

  // ── Save (insert) a credit or payment row ─────────────────────────────────
  const saveMut = useMutation({
    mutationFn: async ({ vendorName, type, date, description, amount }) => {
      const row = {
        company_id:  companyId,
        vendor_name: vendorName,
        type,                             // 'credit' | 'payment'
        date:        fmtDate(date),       // DD/MM/YYYY
        description: description?.trim() || null,
        amount:      Number(amount) || 0,
        created_by:  user?.id || null,
      }
      const { data, error } = await supabase
        .from('vendor_ledger')
        .insert([row])
        .select()
      if (error) throw error
      addVendorLedger(data[0])
      return data[0]
    },
  })

  // ── Delete a row ──────────────────────────────────────────────────────────
  const deleteMut = useMutation({
    mutationFn: async (id) => {
      const { error } = await supabase
        .from('vendor_ledger')
        .delete()
        .eq('id', id)
      if (error) throw error
      dropVendorLedger(id)
    },
  })

  // ── Realtime subscription ─────────────────────────────────────────────────
  const startRealtime = () =>
    supabase
      .channel('vendor_ledger-' + companyId)
      .on(
        'postgres_changes',
        {
          event:  '*',
          schema: 'public',
          table:  'vendor_ledger',
          filter: `company_id=eq.${companyId}`,
        },
        payload => {
          if (payload.eventType === 'INSERT') addVendorLedger(payload.new)
          if (payload.eventType === 'DELETE') dropVendorLedger(payload.old.id)
        }
      )
      .subscribe()

  return {
    isLoading:  query.isLoading,
    refetch:    query.refetch,
    save:       saveMut.mutateAsync,
    isSaving:   saveMut.isPending,
    remove:     deleteMut.mutateAsync,
    startRealtime,
  }
}
