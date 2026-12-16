export const normalizeCompany = company => {
  let partners = []
  try {
    partners = typeof company.partners === 'string'
      ? JSON.parse(company.partners || '[]')
      : (company.partners || [])
  } catch {
    partners = []
  }
  return { ...company, partners }
}

export const findCompanyForUser = async ({
  supabase,
  user,
  preferredSlug = null,
  setRole,
  setProjectIds,
  storage = globalThis.localStorage,
}) => {
  try {
    const email = (user?.email || '').trim().toLowerCase()
    if (!email) {
      setProjectIds([])
      return null
    }
    const { data: rows, error: usersError } = await supabase
      .from('users')
      .select('company_id, role, project_ids')
      .eq('email', email)

    if (usersError) console.error('[findCompany] DB error (safe)')

    if (rows?.length) {
      const { company_id, role } = rows[0]
      setRole(role || 'owner')
      setProjectIds(rows[0].project_ids || [])

      const { data: company, error: companyError } = await supabase
        .from('companies').select('*').eq('id', company_id).maybeSingle()

      if (companyError) console.error('[findCompany] fetch error (safe)')
      if (company) {
        if (preferredSlug && company.slug !== preferredSlug) return null
        return normalizeCompany(company)
      }
    }

    if (preferredSlug) {
      const { data: companyBySlug } = await supabase
        .from('companies').select('*').eq('slug', preferredSlug).maybeSingle()
      if (companyBySlug) return null
    }

    const localCompanies = JSON.parse(storage.getItem('wb_companies') || '[]')
    const match = localCompanies.find(company =>
      company.ownerEmail?.toLowerCase() === email
      && (!preferredSlug || company.slug === preferredSlug)
    )
    if (match) {
      setProjectIds([])
      if (match.id) {
        const { data: company } = await supabase
          .from('companies').select('*').eq('id', match.id).maybeSingle()
        if (company) {
          setRole('owner')
          return normalizeCompany(company)
        }
      }
      setRole('owner')
      return match
    }

    setProjectIds([])
    return null
  } catch {
    console.error('[findCompany] Unexpected error (safe)')
    return null
  }
}
