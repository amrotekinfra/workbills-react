import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import { useStore, usePersistedStore } from '../store'

const localProjects = companyId => {
  try { return JSON.parse(localStorage.getItem(`wb_projects_${companyId || 'demo'}`) || '[]') } catch { return [] }
}

export function useProjectOptions() {
  const { user, isDemo, projectIds } = useStore()
  const { activeCompany } = usePersistedStore()
  const companyId = activeCompany?.id
  const projectScope = useMemo(
    () => (Array.isArray(projectIds) ? projectIds.map(String) : []),
    [projectIds]
  )

  const query = useQuery({
    queryKey: ['project-options', companyId, projectScope],
    enabled: Boolean(companyId && user && !isDemo),
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('projects')
        .select('*')
        .eq('company_id', companyId)
        .order('created_at', { ascending: false })
      if (error) throw error
      return data || []
    },
  })

  const demoProjects = useMemo(() => isDemo ? localProjects(companyId) : [], [companyId, isDemo])
  const visibleProjects = useMemo(() => {
    const availableProjects = isDemo ? demoProjects : (query.data || [])
    return projectScope.length
      ? availableProjects.filter(project => projectScope.includes(String(project.id)))
      : availableProjects
  }, [demoProjects, isDemo, projectScope, query.data])

  return {
    projects: visibleProjects,
    error: isDemo ? null : query.error,
    isLoading: !isDemo && query.isLoading,
  }
}
