import { useCallback, useContext, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { QueryClientContext } from '@tanstack/react-query'
import { supabase, SUPER_ADMIN_EMAIL, TEST_EMAIL } from '../lib/supabase'
import { useStore, usePersistedStore } from '../store'
import { checkRateLimit, recordFailedAttempt, resetRateLimit, getCountdownString } from '../lib/rateLimiter'
import { findCompanyForUser } from '../lib/authCompany'

let inFlightShowApp = null
let authListenerCount = 0
let authSubscription = null
let latestAuthCallbacks = null

export function useAuth() {
  const navigate = useNavigate()
  const queryClient = useContext(QueryClientContext)
  const {
    setUser, setRole, setProjectIds, setIsDemo,
    setEntries, setCustomCats, setIncomes, setVendorLedger,
    setEditingId, setEditingIncomeId, setPanel, setAuthReady,
  } = useStore()
  const { setActiveCompany, clearActiveCompany } = usePersistedStore()

  const getPreferredSlug = () => {
    const next = new URLSearchParams(window.location.search).get('next')
    if (next) {
      const nextSegment = next.split('/').filter(Boolean)[0]
      if (nextSegment && !['app', 'admin', 'login', 'register', 'api'].includes(nextSegment)) return nextSegment
    }
    const segment = window.location.pathname.split('/').filter(Boolean)[0]
    if (!segment || ['app', 'admin', 'login', 'register', 'api'].includes(segment)) return null
    return segment
  }

  const findCompany = useCallback((user, preferredSlug = null) => findCompanyForUser({
    supabase,
    user,
    preferredSlug,
    setRole,
    setProjectIds,
  }), [setRole, setProjectIds])

  // ── Show app after login ───────────────────────────────────
  const showApp = useCallback((user) => {
    if (!user?.id) return Promise.resolve()
    if (inFlightShowApp?.userId === user.id) return inFlightShowApp.promise

    const storeSnapshot = typeof useStore.getState === 'function' ? useStore.getState() : null
    const persistedSnapshot = typeof usePersistedStore.getState === 'function' ? usePersistedStore.getState() : null
    const alreadyInitialized = Boolean(
      storeSnapshot?.user?.id === user.id
      && storeSnapshot?.authReady
      && persistedSnapshot?.activeCompany?.id
      && !storeSnapshot?.isDemo
      && window.location.pathname !== '/login'
    )
    if (alreadyInitialized) return Promise.resolve()

    const promise = (async () => {
      setAuthReady(false)
      setUser(user)
      setIsDemo(false)
      setProjectIds([])

      const superAdminEmail = SUPER_ADMIN_EMAIL || ''
      const userEmail = user.email?.trim().toLowerCase() || ''
      if (superAdminEmail && userEmail === superAdminEmail.toLowerCase()) {
        navigate('/admin', { replace: true })
        return
      }

      const preferredSlug = getPreferredSlug()
      const co = await findCompany(user, preferredSlug)
      if (!co) { navigate('/register', { replace: true }); return }

      setActiveCompany(co)
      navigate(preferredSlug ? `/${preferredSlug}` : '/app', { replace: true })
    })().finally(() => {
      if (inFlightShowApp?.promise === promise) inFlightShowApp = null
    })

    inFlightShowApp = { userId: user.id, promise }
    return promise
  }, [setUser, setProjectIds, setIsDemo, findCompany, setActiveCompany, setAuthReady, navigate])

  // ── Init on mount ──────────────────────────────────────────
  const initAuth = useCallback(async () => {
    // Do NOT strip hash here — Supabase needs it to establish session
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (session?.user) {
        await showApp(session.user)
        setAuthReady(true)
        return
      }
    } catch {
      console.error('[initAuth] Failed to initialize (safe)')
    }
    // No session found — auth check is complete, guards can now run
    setAuthReady(true)
  }, [showApp, setAuthReady])

  // ── Google OAuth ───────────────────────────────────────────
  const loginGoogle = useCallback(async () => {
    // Check rate limit
    const rateLimit = checkRateLimit(TEST_EMAIL || 'user@example.com')
    if (rateLimit.limited) {
      const countdown = getCountdownString(rateLimit.minutesRemaining)
      throw new Error(`Too many login attempts. Try again in ${countdown}`)
    }

    try {
      const preferredSlug = getPreferredSlug()
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: `${window.location.origin}${preferredSlug ? `/${preferredSlug}` : '/app'}`,
          queryParams: { prompt: 'select_account' }
        }
      })
      if (error) throw error
      // Success — reset rate limit
      resetRateLimit(TEST_EMAIL || 'user@example.com')
    } catch (error) {
      // Track failed attempt
      recordFailedAttempt(TEST_EMAIL || 'user@example.com')
      throw error
    }
  }, [])

  // ── Logout ─────────────────────────────────────────────────
  const logout = useCallback(() => {
    inFlightShowApp = null
    supabase.auth.signOut({ scope: 'local' }).catch(() => {})
    setUser(null); setRole('owner'); setProjectIds([])
    setIsDemo(false)
    setEntries([]); setCustomCats([])
    setIncomes([]); setVendorLedger([])
    setEditingId(null); setEditingIncomeId(null)
    setPanel('entries')
    clearActiveCompany()
    queryClient?.clear()
    navigate('/', { replace: true })
  }, [
    setUser, setRole, setProjectIds, setIsDemo,
    setEntries, setCustomCats, setIncomes, setVendorLedger,
    setEditingId, setEditingIncomeId, setPanel,
    clearActiveCompany, queryClient, navigate,
  ])

  // ── Demo mode ──────────────────────────────────────────────
  const loadDemo = useCallback(() => {
    const demoCompany = {
      id: 'demo', slug: 'demo', name: 'JP Construction', emoji: '🏗️',
      currency: 'INR', color: '#3a6652',
      partners: [
        { name: 'Subba Rao', email: '', role: 'owner'   },
        { name: 'Ramesh',    email: '', role: 'partner' },
      ]
    }
    const today = new Date()
    const d = (n) => {
      const dt = new Date(today); dt.setDate(today.getDate() - n)
      return `${String(dt.getDate()).padStart(2,'0')}/${String(dt.getMonth()+1).padStart(2,'0')}/${dt.getFullYear()}`
    }
    const demoEntries = [
      { id:'d1',  date:d(0),  person:'Guravaiah',        description:'53mm pipe cement 50 bags',    category:'Cement & Sand',       amount:28400, partner:'S', payMode:'Cash',   status:'approved' },
      { id:'d2',  date:d(0),  person:'Pullaiah',          description:'Diesel for JCB excavator',   category:'Fuel & Transport',    amount:4800,  partner:'R', payMode:'UPI',    status:'approved' },
      { id:'d3',  date:d(1),  person:'Sai Mestri',        description:'Drain wall labour 4 days',   category:'Labour',              amount:12000, partner:'S', payMode:'Cash',   status:'approved' },
      { id:'d4',  date:d(1),  person:'Raju Lorry',        description:'Sand 3 loads delivery',      category:'Cement & Sand',       amount:9600,  partner:'R', payMode:'UPI',    status:'approved' },
      { id:'d5',  date:d(2),  person:'Electrician Rao',   description:'Wiring first floor',         category:'Electrical',          amount:18500, partner:'S', payMode:'Cash',   status:'approved' },
      { id:'d6',  date:d(2),  person:'Mahesh Kumar',      description:'Advance for brickwork',      category:'Advance / Hand Loan', amount:10000, partner:'R', payMode:'Cash',   status:'approved' },
      { id:'d7',  date:d(3),  person:'Steel Mart',        description:'TMT bars 10mm 2 bundles',    category:'Steel & Iron',        amount:31200, partner:'S', payMode:'Cheque', status:'approved' },
      { id:'d8',  date:d(3),  person:'Venkatesh Pump',    description:'Water pump rental 1 week',   category:'Equipment Hire',      amount:3500,  partner:'R', payMode:'UPI',    status:'approved' },
      { id:'d9',  date:d(5),  person:'Ramana Plumber',    description:'Drain pipeline laying',      category:'Plumbing',            amount:8200,  partner:'S', payMode:'Cash',   status:'approved' },
      { id:'d10', date:d(5),  person:'Pullaiah',          description:'Diesel for generator',       category:'Fuel & Transport',    amount:2400,  partner:'R', payMode:'UPI',    status:'approved' },
      { id:'d11', date:d(7),  person:'Nagesh Tiles',      description:'Ceramic tiles 200 sqft',     category:'Tiles & Flooring',    amount:22000, partner:'S', payMode:'UPI',    status:'approved' },
      { id:'d12', date:d(7),  person:'Sai Mestri',        description:'Wall plastering labour',     category:'Labour',              amount:9000,  partner:'R', payMode:'Cash',   status:'approved' },
      { id:'d13', date:d(8),  person:'Krishna Hardware',  description:'Nuts bolts angles misc',     category:'Hardware & Tools',    amount:4600,  partner:'S', payMode:'Cash',   status:'approved' },
      { id:'d14', date:d(9),  person:'Suresh Driver',     description:'Material transport 3 trips', category:'Fuel & Transport',    amount:3600,  partner:'R', payMode:'Cash',   status:'approved' },
      { id:'d15', date:d(10), person:'RK Paints',         description:'Primer + exterior paint',    category:'Painting',            amount:16800, partner:'S', payMode:'Cheque', status:'approved' },
      { id:'d16', date:d(11), person:'Basha Mestri',      description:'Roof slab shuttering',       category:'Labour',              amount:14000, partner:'R', payMode:'Cash',   status:'approved' },
      { id:'d17', date:d(12), person:'Cement Depot',      description:'53 grade cement 100 bags',   category:'Cement & Sand',       amount:42000, partner:'S', payMode:'UPI',    status:'approved' },
      { id:'d18', date:d(13), person:'Ramana Plumber',    description:'Bathroom fittings',          category:'Plumbing',            amount:11200, partner:'R', payMode:'Cash',   status:'approved' },
      { id:'d19', date:d(14), person:'Nageswara Rao',     description:'Security deposit advance',   category:'Advance / Hand Loan', amount:15000, partner:'S', payMode:'Cash',   status:'approved' },
      { id:'d20', date:d(15), person:'Kiran Electrician', description:'Light points 12 nos',        category:'Electrical',          amount:7200,  partner:'R', payMode:'UPI',    status:'approved' },
      { id:'d21', date:d(16), person:'Reddy Tiles',       description:'Vitrified floor tiles',      category:'Tiles & Flooring',    amount:34000, partner:'S', payMode:'Cheque', status:'approved' },
      { id:'d22', date:d(17), person:'Sai Mestri',        description:'Column shuttering labour',   category:'Labour',              amount:11000, partner:'R', payMode:'Cash',   status:'approved' },
      { id:'d23', date:d(18), person:'Pullaiah',          description:'Diesel 40 litres',           category:'Fuel & Transport',    amount:3920,  partner:'S', payMode:'UPI',    status:'approved' },
      { id:'d24', date:d(20), person:'Anand Scaffolding', description:'Scaffolding rent 2 weeks',   category:'Equipment Hire',      amount:8000,  partner:'R', payMode:'Cash',   status:'approved' },
      { id:'d25', date:d(22), person:'Ravi Painter',      description:'Interior emulsion 3 rooms',  category:'Painting',            amount:12600, partner:'S', payMode:'Cash',   status:'approved' },
      { id:'d26', date:d(3),  person:'Suresh Mestri',     description:'Overtime — pending approval',category:'Labour',              amount:4500,  partner:'R', payMode:'Cash',   status:'pending'  },
    ]
    setIsDemo(true)
    setProjectIds([])
    setUser({ id:'demo', email:'demo@workbills.app', user_metadata:{ full_name:'Demo User', avatar_url:'' } })
    setRole('owner')
    setActiveCompany(demoCompany)
    setEntries(demoEntries)
    navigate('/app', { replace: true })
  }, [setIsDemo, setProjectIds, setUser, setRole, setActiveCompany, setEntries, navigate])

  // ── Auth state listener ─────────────────────────────────────
  // Register a single global listener across mounted components so OAuth
  // callbacks never trigger duplicate showApp/authReady teardowns.
  useEffect(() => {
    latestAuthCallbacks = { showApp, setAuthReady, navigate }
    authListenerCount += 1

    if (!authSubscription) {
      const { data: { subscription } } = supabase.auth.onAuthStateChange(
        (event, session) => {
          const handlers = latestAuthCallbacks
          if (!handlers) return
          if (event === 'SIGNED_IN' && session?.user) {
            const signedInUser = session.user
            window.setTimeout(() => {
              latestAuthCallbacks?.showApp(signedInUser)
                .catch(() => latestAuthCallbacks?.navigate('/login', { replace: true }))
                .finally(() => latestAuthCallbacks?.setAuthReady(true))
            }, 0)
          }
          if (event === 'SIGNED_OUT') {
            handlers.setAuthReady(true)
          }
        }
      )
      authSubscription = subscription
    }

    return () => {
      authListenerCount = Math.max(0, authListenerCount - 1)
      if (authListenerCount === 0 && authSubscription) {
        authSubscription.unsubscribe()
        authSubscription = null
        latestAuthCallbacks = null
      }
    }
  }, [showApp, setAuthReady, navigate])

  return { initAuth, loginGoogle, logout, loadDemo }
}
