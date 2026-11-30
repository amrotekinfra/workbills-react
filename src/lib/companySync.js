import { supabase } from './supabase'

const KEY_BUILDERS = {
  budgets: id => `wb_budgets_${id}`,
  templates: id => `wb_templates_${id}`,
  recurrences: id => `wb_recurrences_${id || 'demo'}`,
  inventory: id => `wb_inv_${id || 'demo'}`,
  attendance: id => `wb_attendance_${id || 'demo'}`,
  worker_rates: id => `wb_worker_rates_${id || 'demo'}`,
  invoices: id => `wb_invoices_${id}`,
  audit: id => `wb_audit_${id || 'demo'}`,
  project_meta: id => `wb_project_meta_${id || 'demo'}`,
}

const isMissingSyncTable = error =>
  error?.code === '42P01' || error?.code === 'PGRST205' || /company_workspace_data|schema cache/i.test(error?.message || '')

export const getWorkspaceStorageKey = (companyId, namespace) => {
  const builder = KEY_BUILDERS[namespace]
  return builder ? builder(companyId) : `wb_${namespace}_${companyId || 'demo'}`
}

export const readLocalSlice = (companyId, namespace, fallback) => {
  if (!companyId) return fallback
  try {
    const raw = localStorage.getItem(getWorkspaceStorageKey(companyId, namespace))
    return raw ? JSON.parse(raw) : fallback
  } catch {
    return fallback
  }
}

export const writeLocalSlice = (companyId, namespace, data) => {
  if (!companyId) return
  try {
    localStorage.setItem(getWorkspaceStorageKey(companyId, namespace), JSON.stringify(data))
  } catch {
    // Ignore storage quota errors
  }
}

export const syncWorkspaceSlice = async (companyId, namespace, data, { userId, isDemo } = {}) => {
  writeLocalSlice(companyId, namespace, data)
  if (!companyId || companyId === 'demo' || isDemo || !navigator.onLine || !supabase?.from) return { synced: false }

  try {
    const { error } = await supabase
      .from('company_workspace_data')
      .upsert(
        [{
          company_id: companyId,
          namespace,
          data,
          updated_by: userId || null,
          updated_at: new Date().toISOString(),
        }],
        { onConflict: 'company_id,namespace' }
      )
    if (error) {
      if (isMissingSyncTable(error)) return { synced: false, missingTable: true }
      return { synced: false, error }
    }
    return { synced: true }
  } catch (error) {
    return { synced: false, error }
  }
}

export const pullWorkspaceSlices = async (companyId, { isDemo } = {}) => {
  if (!companyId || companyId === 'demo' || isDemo || !navigator.onLine || !supabase?.from) return []

  try {
    const { data, error } = await supabase
      .from('company_workspace_data')
      .select('namespace, data')
      .eq('company_id', companyId)
    if (error || !Array.isArray(data)) return []

    const updated = []
    data.forEach(row => {
      if (!row?.namespace || row.data === undefined) return
      writeLocalSlice(companyId, row.namespace, row.data)
      updated.push(row.namespace)
    })
    if (updated.length && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('wb-workspace-sync', { detail: { companyId, namespaces: updated } }))
    }
    return updated
  } catch {
    return []
  }
}
