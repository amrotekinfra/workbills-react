import { useEffect, useMemo } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import { useStore, usePersistedStore } from '../store'

export const cashAdvancesQueryKey = companyId => ['employee-cash-advances', companyId]

export const calculateCashAdvanceBalances = (advances, expenses) => {
  const spentByAdvance = new Map()
  for (const expense of expenses || []) {
    if (!expense.advance_id || expense.voided_at || expense.status === 'rejected') continue
    spentByAdvance.set(
      expense.advance_id,
      (spentByAdvance.get(expense.advance_id) || 0) + (Number(expense.amount) || 0)
    )
  }

  return (advances || []).map(advance => {
    const spent = spentByAdvance.get(advance.id) || 0
    return {
      ...advance,
      spent,
      balance: Math.max(0, (Number(advance.amount) || 0) - spent),
    }
  })
}

export function useCashAdvances({ realtime = false } = {}) {
  const { user, isDemo } = useStore()
  const { activeCompany } = usePersistedStore()
  const queryClient = useQueryClient()
  const companyId = activeCompany?.id
  const queryKey = useMemo(() => cashAdvancesQueryKey(companyId), [companyId])
  const enabled = Boolean(companyId && user?.id && !isDemo)

  const query = useQuery({
    queryKey,
    enabled,
    queryFn: async () => {
      const { data: advances, error: advancesError } = await supabase
        .from('employee_cash_advances')
        .select('*')
        .eq('company_id', companyId)
        .order('received_date', { ascending: false })
        .order('created_at', { ascending: false })
      if (advancesError) throw advancesError
      if (!advances?.length) return []

      const { data: expenses, error: expensesError } = await supabase
        .from('expenses')
        .select('advance_id, amount, status, voided_at')
        .eq('company_id', companyId)
        .not('advance_id', 'is', null)
      if (expensesError) throw expensesError

      return calculateCashAdvanceBalances(advances, expenses)
    },
  })

  useEffect(() => {
    if (!realtime || !enabled || !supabase?.channel) return undefined

    const channel = supabase.channel(`employee-cash-advances-${companyId}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'employee_cash_advances',
        filter: `company_id=eq.${companyId}`,
      }, () => {
        queryClient.invalidateQueries({ queryKey })
      })
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'expenses',
        filter: `company_id=eq.${companyId}`,
      }, () => {
        queryClient.invalidateQueries({ queryKey })
      })
      .subscribe()

    return () => { supabase.removeChannel(channel) }
  }, [companyId, enabled, queryClient, queryKey, realtime])

  const recordMutation = useMutation({
    mutationFn: async ({ receivedDate, amount, paymentMethod, projectId, note }) => {
      const { data, error } = await supabase.rpc('record_employee_cash_advance', {
        p_company_id: companyId,
        p_received_date: receivedDate,
        p_amount: amount,
        p_payment_method: paymentMethod,
        p_project_id: projectId || null,
        p_note: note || '',
      })
      if (error) throw error
      if (!data) throw new Error('The advance receipt was not saved.')
      return data
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
  })

  const acknowledgeMutation = useMutation({
    mutationFn: async advanceId => {
      const { data, error } = await supabase.rpc('acknowledge_employee_cash_advance', {
        p_advance_id: advanceId,
      })
      if (error) throw error
      if (!data) throw new Error('The advance could not be marked as reviewed.')
      return data
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
  })

  return {
    advances: query.data || [],
    isLoading: query.isLoading,
    error: query.error,
    recordAdvance: recordMutation.mutateAsync,
    isRecording: recordMutation.isPending,
    acknowledgeAdvance: acknowledgeMutation.mutateAsync,
    isAcknowledging: acknowledgeMutation.isPending,
  }
}
