import { findCompanyForUser, normalizeCompany } from './authCompany'

const makeSupabase = ({ users, company }) => {
  const usersQuery = {
    select: jest.fn(() => usersQuery),
    eq: jest.fn().mockResolvedValue(users),
  }
  const companyQuery = {
    select: jest.fn(() => companyQuery),
    eq: jest.fn(() => companyQuery),
    maybeSingle: jest.fn().mockResolvedValue(company),
  }
  return {
    from: jest.fn(table => table === 'users' ? usersQuery : companyQuery),
    usersQuery,
    companyQuery,
  }
}

describe('findCompanyForUser', () => {
  const user = { email: 'Owner@Example.com' }
  let setRole
  let setProjectIds
  let storage

  beforeEach(() => {
    setRole = jest.fn()
    setProjectIds = jest.fn()
    storage = { getItem: jest.fn().mockReturnValue('[]') }
  })

  test('loads the company and assigned project scope for a database member', async () => {
    const company = {
      id: 'company-1',
      slug: 'sunshine',
      partners: '[{"name":"Murali"}]',
    }
    const supabase = makeSupabase({
      users: { data: [{ company_id: 'company-1', role: 'employee', project_ids: ['project-7'] }] },
      company: { data: company },
    })

    await expect(findCompanyForUser({
      supabase, user, preferredSlug: 'sunshine', setRole, setProjectIds, storage,
    })).resolves.toEqual({ ...company, partners: [{ name: 'Murali' }] })

    expect(supabase.usersQuery.eq).toHaveBeenCalledWith('email', 'owner@example.com')
    expect(setRole).toHaveBeenCalledWith('employee')
    expect(setProjectIds).toHaveBeenCalledWith(['project-7'])
    expect(storage.getItem).not.toHaveBeenCalled()
  })

  test('normalizes malformed partner data to an empty list', () => {
    expect(normalizeCompany({ id: 'company-1', partners: '{invalid' })).toEqual({
      id: 'company-1',
      partners: [],
    })
  })

  test('rejects a database membership when the requested company slug differs', async () => {
    const supabase = makeSupabase({
      users: { data: [{ company_id: 'company-1', role: 'owner', project_ids: [] }] },
      company: { data: { id: 'company-1', slug: 'sunshine' } },
    })

    await expect(findCompanyForUser({
      supabase, user, preferredSlug: 'different-company', setRole, setProjectIds, storage,
    })).resolves.toBeNull()
    expect(storage.getItem).not.toHaveBeenCalled()
  })

  test('does not use a local company when the requested slug belongs to another account', async () => {
    const supabase = makeSupabase({
      users: { data: [] },
      company: { data: { id: 'company-1', slug: 'sunshine' } },
    })

    await expect(findCompanyForUser({
      supabase, user, preferredSlug: 'sunshine', setRole, setProjectIds, storage,
    })).resolves.toBeNull()
    expect(storage.getItem).not.toHaveBeenCalled()
  })

  test('falls back to a matching local company and clears project restrictions', async () => {
    const localCompany = { name: 'Sunshine', ownerEmail: 'owner@example.com', slug: 'sunshine' }
    storage.getItem.mockReturnValue(JSON.stringify([localCompany]))
    const supabase = makeSupabase({
      users: { data: [] },
      company: { data: null },
    })

    await expect(findCompanyForUser({
      supabase, user, setRole, setProjectIds, storage,
    })).resolves.toEqual(localCompany)
    expect(setRole).toHaveBeenCalledWith('owner')
    expect(setProjectIds).toHaveBeenCalledWith([])
  })

  test('restores owner role when resolving a saved company by its UUID', async () => {
    const localCompany = {
      id: 'company-1',
      name: 'Sunshine',
      ownerEmail: 'owner@example.com',
    }
    const remoteCompany = { id: 'company-1', name: 'Sunshine', partners: [] }
    storage.getItem.mockReturnValue(JSON.stringify([localCompany]))
    const supabase = makeSupabase({
      users: { data: [] },
      company: { data: remoteCompany },
    })

    await expect(findCompanyForUser({
      supabase, user, setRole, setProjectIds, storage,
    })).resolves.toEqual(remoteCompany)
    expect(setRole).toHaveBeenCalledWith('owner')
    expect(setProjectIds).toHaveBeenCalledWith([])
  })

  test('uses the local company when its saved UUID no longer resolves remotely', async () => {
    const localCompany = {
      id: 'stale-company-id',
      name: 'Sunshine',
      ownerEmail: 'owner@example.com',
    }
    storage.getItem.mockReturnValue(JSON.stringify([localCompany]))
    const supabase = makeSupabase({
      users: { data: [] },
      company: { data: null },
    })

    await expect(findCompanyForUser({
      supabase, user, setRole, setProjectIds, storage,
    })).resolves.toEqual(localCompany)
    expect(setRole).toHaveBeenCalledWith('owner')
    expect(setProjectIds).toHaveBeenCalledWith([])
  })

  test('returns null and clears project restrictions when no company matches', async () => {
    const supabase = makeSupabase({ users: { data: [] }, company: { data: null } })

    await expect(findCompanyForUser({
      supabase, user, setRole, setProjectIds, storage,
    })).resolves.toBeNull()
    expect(setProjectIds).toHaveBeenCalledWith([])
  })

  test('handles invalid local company storage without throwing', async () => {
    storage.getItem.mockImplementation(() => { throw new Error('Storage unavailable') })
    const supabase = makeSupabase({ users: { data: [] }, company: { data: null } })
    const errorSpy = jest.spyOn(console, 'error').mockImplementation()

    await expect(findCompanyForUser({
      supabase, user, setRole, setProjectIds, storage,
    })).resolves.toBeNull()
    expect(errorSpy).toHaveBeenCalledWith('[findCompany] Unexpected error (safe)')
    errorSpy.mockRestore()
  })
})
