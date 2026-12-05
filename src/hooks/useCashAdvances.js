import { useEffect, useMemo } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import { useStore, usePersistedStore } from '../store'

export const cashAdvancesQueryKey = companyId => ['employee-cash-advances', companyId]
const EXPENSE_PAGE_SIZE = 500

const dateOrder = value => {
  const raw = String(value || '')
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (iso) return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])).getTime()
  const local = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  if (local) return new Date(Number(local[3]), Number(local[2]) - 1, Number(local[1])).getTime()
  return Number.MAX_SAFE_INTEGER
}

export const calculateCashAdvanceBalances = (advances, expenses) => {
  const spentByAdvance = new Map()
  const activeExpenses = (expenses || []).filter(expense =>
    !expense.voided_at && expense.status !== 'rejected'
  )
  const advanceIds = new Set((advances || []).map(advance => advance.id))

  for (const expense of activeExpenses) {
    if (!expense.advance_id || !advanceIds.has(expense.advance_id)) continue
    spentByAdvance.set(expense.advance_id, (spentByAdvance.get(expense.advance_id) || 0) + (Number(expense.amount) || 0))
  }

  const advancesByEmployee = new Map()
  for (const advance of advances || []) {
    if (!advance.employee_id) continue
    const employeeAdvances = advancesByEmployee.get(advance.employee_id) || []
    employeeAdvances.push(advance)
    advancesByEmployee.set(advance.employee_id, employeeAdvances)
  }
  for (const employeeAdvances of advancesByEmployee.values()) {
    employeeAdvances.sort((left, right) =>
      dateOrder(left.received_date) - dateOrder(right.received_date)
      || String(left.created_at || '').localeCompare(String(right.created_at || ''))
    )
  }

  const unlinkedExpensesByEmployee = new Map()
  for (const expense of activeExpenses) {
    if (expense.advance_id || !expense.created_by) continue
    const employeeExpenses = unlinkedExpensesByEmployee.get(expense.created_by) || []
    employeeExpenses.push(expense)
    unlinkedExpensesByEmployee.set(expense.created_by, employeeExpenses)
  }

  for (const [employeeId, employeeExpenses] of unlinkedExpensesByEmployee) {
    const employeeAdvances = advancesByEmployee.get(employeeId) || []
    employeeExpenses.sort((left, right) =>
      dateOrder(left.date) - dateOrder(right.date)
      || String(left.created_at || '').localeCompare(String(right.created_at || ''))
    )

    for (const expense of employeeExpenses) {
      const candidates = [...employeeAdvances].sort((left, right) => {
        const leftMatch = left.project_id && String(left.project_id) === String(expense.project_id) ? 0 : 1
        const rightMatch = right.project_id && String(right.project_id) === String(expense.project_id) ? 0 : 1
        return leftMatch - rightMatch
          || dateOrder(left.received_date) - dateOrder(right.received_date)
          || String(left.created_at || '').localeCompare(String(right.created_at || ''))
      })
      let unallocated = Number(expense.amount) || 0
      for (const advance of candidates) {
        const remaining = Math.max(0, (Number(advance.amount) || 0) - (spentByAdvance.get(advance.id) || 0))
        if (!remaining) continue
        const applied = Math.min(unallocated, remaining)
        spentByAdvance.set(advance.id, (spentByAdvance.get(advance.id) || 0) + applied)
        unallocated -= applied
        if (unallocated <= 0) break
      }
      if (unallocated > 0 && candidates.length) {
        const overflowAdvance = candidates[candidates.length - 1]
        spentByAdvance.set(overflowAdvance.id, (spentByAdvance.get(overflowAdvance.id) || 0) + unallocated)
      }
    }
  }

  return (advances || []).map(advance => {
    const spent = spentByAdvance.get(advance.id) || 0
    return {
      ...advance,
      spent,
      balance: (Number(advance.amount) || 0) - spent,
    }
  })
}

export const summarizeEmployeeAdvances = (advances, expenses) => {
  const summaries = new Map()
  for (const advance of advances || []) {
    if (!advance.employee_id) continue
    const summary = summaries.get(advance.employee_id) || {
      employee_id: advance.employee_id,
      employee_name: advance.employee_name,
      employee_email: advance.employee_email,
      received: 0,
      spent: 0,
    }
    summary.received += Number(advance.amount) || 0
    summaries.set(advance.employee_id, summary)
  }
  for (const expense of expenses || []) {
    if (!expense.created_by || expense.voided_at || expense.status === 'rejected') continue
    const summary = summaries.get(expense.created_by)
    if (summary) summary.spent += Number(expense.amount) || 0
  }
  return [...summaries.values()].map(summary => ({
    ...summary,
    balance: summary.received - summary.spent,
  }))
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
      if (!advances?.length) return { advances: [], employeeSummaries: [] }

      const expenses = []
      for (let offset = 0; ; offset += EXPENSE_PAGE_SIZE) {
        const { data, error } = await supabase
          .from('expenses')
          .select('advance_id, amount, status, voided_at, created_by, project_id, date, created_at')
          .eq('company_id', companyId)
          .order('created_at', { ascending: true })
          .range(offset, offset + EXPENSE_PAGE_SIZE - 1)
        if (error) throw error
        const page = data || []
        expenses.push(...page)
        if (page.length < EXPENSE_PAGE_SIZE) break
      }

      return {
        advances: calculateCashAdvanceBalances(advances, expenses),
        employeeSummaries: summarizeEmployeeAdvances(advances, expenses),
      }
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
    advances: query.data?.advances || [],
    employeeSummaries: query.data?.employeeSummaries || [],
    isLoading: query.isLoading,
    error: query.error,
    recordAdvance: recordMutation.mutateAsync,
    isRecording: recordMutation.isPending,
    acknowledgeAdvance: acknowledgeMutation.mutateAsync,
    isAcknowledging: acknowledgeMutation.isPending,
  }
}
