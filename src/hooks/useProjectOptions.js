import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import { useStore, usePersistedStore } from '../store'

const localProjects = companyId => {
  try { return JSON.parse(localStorage.getItem(`wb_projects_${companyId || 'demo'}`) || '[]') } catch { return [] }
}

export function useProjectOptions() {
  const { user, isDemo } = useStore()
  const { activeCompany } = usePersistedStore()
  const companyId = activeCompany?.id

  const query = useQuery({
    queryKey: ['project-options', companyId],
    enabled: Boolean(companyId && user && !isDemo),
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('projects')
        .select('id,name,emoji,color')
        .eq('company_id', companyId)
        .order('created_at', { ascending: false })
      if (error) throw error
      return data || []
    },
  })

  const demoProjects = useMemo(() => isDemo ? localProjects(companyId) : [], [companyId, isDemo])
  return {
    projects: isDemo ? demoProjects : query.data || [],
    error: isDemo ? null : query.error,
    isLoading: !isDemo && query.isLoading,
  }
}
