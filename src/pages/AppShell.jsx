import { Suspense, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore, usePersistedStore, ROLE } from '../store'
import { useEntries } from '../hooks/useEntries'
import { useVendors } from '../hooks/useVendors'
import { useAuth } from '../hooks/useAuth'
import { useToast } from '../components/Toast'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { useDialogAccessibility } from '../hooks/useDialogAccessibility'
import { supabase } from '../lib/supabase'
import { lazyWithRetry } from '../lib/lazyWithRetry'
import DemoWelcome from '../components/DemoWelcome'
import CashAdvanceOverview from '../components/CashAdvanceOverview'
import AddEntry   from '../panels/AddEntry'
import Entries    from '../panels/Entries'
const Summary    = lazyWithRetry(() => import('../panels/Summary'))
const DailyDash  = lazyWithRetry(() => import('../panels/DailyDash'))
const Approvals  = lazyWithRetry(() => import('../panels/Approvals'))
const Budget     = lazyWithRetry(() => import('../panels/Budget'))
const Categories = lazyWithRetry(() => import('../panels/Categories'))
const Projects   = lazyWithRetry(() => import('../panels/Projects'))
const Team       = lazyWithRetry(() => import('../panels/Team'))
const Workers    = lazyWithRetry(() => import('../panels/Workers'))
const Templates  = lazyWithRetry(() => import('../panels/Templates'))
const WA         = lazyWithRetry(() => import('../panels/WA'))
const SharePanel = lazyWithRetry(() => import('../panels/Share'))
const Vendors    = lazyWithRetry(() => import('../panels/Vendors'))
const Invoice = lazyWithRetry(() => import('../panels/Invoice'))
const PaidPurchases = lazyWithRetry(() => import('../panels/PaidPurchases'))
const CashAdvances = lazyWithRetry(() => import('../panels/CashAdvances'))
const Inventory = lazyWithRetry(() => import('../panels/Inventory'))
const AddIncome  = lazyWithRetry(() => import('../panels/AddIncome'))
const IncomeLedger = lazyWithRetry(() => import('../panels/IncomeLedger'))
const PnL        = lazyWithRetry(() => import('../panels/PnL'))
const Journal    = lazyWithRetry(() => import('../panels/Journal'))
const GSTLedger = lazyWithRetry(() => import('../panels/GSTLedger'))
const EquipmentTracker = lazyWithRetry(() => import('../panels/EquipmentTracker'))
const AuditLog = lazyWithRetry(() => import('../panels/AuditLog'))
const AI = lazyWithRetry(() => import('../panels/AI'))
const ComplianceDocuments = lazyWithRetry(() => import('../panels/ComplianceDocuments'))
import StubPanel  from '../panels/StubPanel'
import { useProjectOptions } from '../hooks/useProjectOptions'
import { useI18n } from '../hooks/useI18n'
import LanguageSelect from '../components/LanguageSelect'
import AlertsBell from '../components/AlertsBell'
import { APP_VERSION } from '../lib/appVersion'
import { nextTheme, normalizeTheme } from '../lib/theme'
import { pullWorkspaceSlices } from '../lib/companySync'
import s from './AppShell.module.css'

const NAV_ITEMS = [
  { id:'add',       icon:'＋', label:'Add Entry',    primary: true },
  { id:'entries',   icon:'📋', label:'Entries',       group:'core' },
  { id:'summary',   icon:'📊', label:'Summary',        group:'core' },
  { id:'journal',   icon:'📓', label:'Site Journal',   group:'core' },
  { id:'dash',      icon:'📅', label:'Daily',          group:'core' },
  { id:'approvals', icon:'✅', label:'Approvals',      group:'manage' },
  { id:'budget',    icon:'🎯', label:'Budget',         group:'manage' },
  { id:'templates', icon:'🔁', label:'Templates',      group:'manage' },
  { id:'projects',  icon:'📁', label:'Projects',       group:'manage' },
  { id:'subs',      icon:'👷', label:'Workers',        group:'manage' },
  { id:'vendors',   icon:'🏪', label:'Vendors',         group:'manage' },
  { id:'purchases', icon:'🧾', label:'Purchase Invoices', group:'manage' },
  { id:'advances',  icon:'💵', label:'Cash Advances', group:'manage' },
  { id:'equipment', icon:'🚜', label:'Equipment',       group:'manage' },
  { id:'team',      icon:'👥', label:'Team',           group:'manage' },
  { id:'cats',      icon:'🏷️', label:'Categories',    group:'manage' },
  { id:'ai',        icon:'🤖', label:'AI Assistant',   group:'tools' },
  { id:'wa',        icon:'💬', label:'WhatsApp',       group:'tools' },
  { id:'share',     icon:'🔗', label:'Share Report',   group:'tools' },
  { id:'invoice', icon:'📄', label:'Invoice',    group:'tools' },
  { id:'inventory', icon:'📦', label:'Inventory',  group:'manage' },
  { id:'addincome',  icon:'💰', label:'Add Income',     group:'income' },
  { id:'income',     icon:'📒', label:'Income Ledger',  group:'income' },
  { id:'pnl',        icon:'📊', label:'P&L',            group:'income' },
  { id:'gst',        icon:'🧾', label:'GST Ledger',      group:'income' },
  { id:'audit',      icon:'🛡️', label:'Audit Log',       group:'tools' },
  { id:'compliance', icon:'📑', label:'Compliance Docs', group:'tools' },
]

const BOTTOM_NAV_MANAGER = [
  { id:'add',     icon:'＋', label:'Add'     },
  { id:'entries', icon:'📋', label:'Entries' },
  { id:'summary', icon:'📊', label:'Summary' },
  { id:'dash',    icon:'📅', label:'Daily'   },
]

const BOTTOM_NAV_EMPLOYEE = [
  { id:'add',     icon:'＋', label:'Add'     },
  { id:'entries', icon:'📋', label:'Entries' },
  { id:'journal', icon:'📓', label:'Journal' },
  { id:'subs',    icon:'👷', label:'Workers' },
]

const canAccessPanel = (id, role, isDemo) => {
  if (id === 'summary') return ROLE.canSeeSummary(role)
  if (id === 'dash') return ROLE.canSeeDash(role)
  if (['addincome', 'income', 'pnl', 'share', 'invoice', 'budget'].includes(id)) {
    return ROLE.canSeeFinance(role)
  }
  if (id === 'gst') return ROLE.canManageGST(role)
  if (id === 'audit') return ROLE.canViewAudit(role)
  if (id === 'compliance') return ROLE.canManageCompliance(role) && !isDemo
  return true
}

export default function AppShell() {
  const nav   = useNavigate()
  const toast = useToast()
  const { t, formatNumber } = useI18n()
  const { logout } = useAuth()
  const { role, isDemo, authReady, projectIds, panel, setPanel, entries } = useStore()
  const [authLoading, setAuthLoading] = useState(true)
  const { activeCompany, activeProjectId, setActiveProjectId, offlineQueue, theme = 'system', setTheme } = usePersistedStore()
  const { projects, isLoading: projectsLoading } = useProjectOptions()
  const { refetch, startRealtime, syncOfflineQueue } = useEntries()
  const { refetch: refetchVendors, startRealtime: startVendorRT } = useVendors()
  const [showWelcome, setShowWelcome] = useState(false)
  const [showCod,     setShowCod]     = useState(false)
  const codDialogRef = useRef(null)
  const [moreOpen,    setMoreOpen]    = useState(false)
  const [navQuery,    setNavQuery]    = useState('')
  const [demoBannerDismissed, setDemoBannerDismissed] = useState(false)
  const showDemoBanner = isDemo && !demoBannerDismissed
  const chRef    = useRef(null)
  const chVLRef  = useRef(null)
  const mainRef  = useRef(null)
  const hdrRef   = useRef(null)

  useDialogAccessibility(showCod, codDialogRef, () => setShowCod(false))

  useEffect(() => {
    const el = hdrRef.current
    if (!el) return
    const updateHeaderHeight = () => {
      const h = Math.round(el.getBoundingClientRect().height)
      if (h > 0) document.documentElement.style.setProperty('--hdr-h', `${h}px`)
    }
    updateHeaderHeight()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(updateHeaderHeight)
    observer.observe(el)
    return () => {
      observer.disconnect()
      document.documentElement.style.removeProperty('--hdr-h')
    }
  }, [authLoading, activeCompany?.id, isDemo, projects.length])

  useEffect(() => {
    if (!activeCompany?.id || projectsLoading) return
    const activeProjectExists = projects.some(project => String(project.id) === String(activeProjectId))
    let nextProjectId = activeProjectId || null
    if (projectIds.length) {
      if (!activeProjectExists) nextProjectId = projects[0]?.id || null
    } else if (activeProjectId && !activeProjectExists) {
      nextProjectId = null
    }
    if ((nextProjectId || null) !== (activeProjectId || null)) {
      setActiveProjectId(nextProjectId)
    }
  }, [activeCompany?.id, activeProjectId, projectIds, projects, projectsLoading, setActiveProjectId])

  // Check session once on mount — prevents premature redirect while initAuth() is async
  useEffect(() => {
    let active = true
    supabase.auth.getSession()
      .then(({ data: { session } }) => {
        if (active && !session && !isDemo) {
          const next = window.location.pathname
          nav(next === '/app' ? '/login' : `/login?next=${encodeURIComponent(next)}`, { replace: true })
        }
      })
      .catch(() => {
        if (active && !isDemo) {
          const next = window.location.pathname
          nav(next === '/app' ? '/login' : `/login?next=${encodeURIComponent(next)}`, { replace: true })
        }
      })
      .finally(() => {
        if (active) setAuthLoading(false)
      })
    return () => { active = false }
  }, [isDemo, nav])

  useEffect(() => {
    if (isDemo) {
      const seen = sessionStorage.getItem('wb_demo_welcomed')
      if (!seen) { setShowWelcome(true); sessionStorage.setItem('wb_demo_welcomed','1') }
    }
  }, [isDemo])

  // Scroll to top on every panel switch.
  // Desktop: .main has overflow-y:auto so we scroll the element.
  // Mobile: window scrolls (main has no overflow), so we also scroll window.
  useEffect(() => {
    if (mainRef.current) mainRef.current.scrollTop = 0
    window.requestAnimationFrame(() => {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' })
    })
  }, [panel])

  useEffect(() => {
    if (offlineQueue.length > 0 && navigator.onLine) syncOfflineQueue()
  }, [offlineQueue.length, syncOfflineQueue])

  useEffect(() => {
    const syncFromBrowser = () => {
      if (navigator.onLine && offlineQueue.length > 0) syncOfflineQueue()
    }
    const openCod = () => setShowCod(true)
    window.addEventListener('wb-offline-sync', syncFromBrowser)
    window.addEventListener('wb-open-cod', openCod)
    return () => {
      window.removeEventListener('wb-offline-sync', syncFromBrowser)
      window.removeEventListener('wb-open-cod', openCod)
    }
  }, [offlineQueue.length, syncOfflineQueue])

  useEffect(() => {
    if (!activeCompany?.id || isDemo) return
    refetch()
    pullWorkspaceSlices(activeCompany.id, { isDemo })
    if (chRef.current)   supabase.removeChannel(chRef.current)
    if (chVLRef.current) supabase.removeChannel(chVLRef.current)
    chRef.current   = startRealtime()
    chVLRef.current = startVendorRT()
    refetchVendors()
    return () => {
      if (chRef.current)   supabase.removeChannel(chRef.current)
      if (chVLRef.current) supabase.removeChannel(chVLRef.current)
    }
  }, [activeCompany?.id])

  const go = id => {
    if (!canAccessPanel(id, role, isDemo)) {
      toast(t('Not available for your role'))
      setMoreOpen(false)
      setNavQuery('')
      return
    }
    setPanel(id); setMoreOpen(false); setNavQuery('')
  }

  const currentTheme = normalizeTheme(theme)
  const themeLabel = currentTheme === 'dark'
    ? `🌙 ${t('Dark')}`
    : currentTheme === 'light'
      ? `☀️ ${t('Light')}`
      : `🌓 ${t('Auto')}`
  const cycleTheme = () => setTheme?.(nextTheme(currentTheme))

  const normNavQuery = navQuery.trim().toLowerCase()
  const matchesNavQuery = item => {
    if (!normNavQuery) return true
    return (
      t(item.label).toLowerCase().includes(normNavQuery)
      || item.label.toLowerCase().includes(normNavQuery)
      || item.id.toLowerCase().includes(normNavQuery)
    )
  }

  const renderPanel = () => {
    if (!canAccessPanel(panel, role, isDemo)) {
      return (
        <div className={s.restrictedPanel}>
          <div className={s.restrictedIcon}>🔒</div>
          <h2 className={s.restrictedTitle}>{t('Restricted area')}</h2>
          <p className={s.restrictedText}>{t('Not available for your role')}</p>
          <button type="button" className="btn-prim" onClick={() => setPanel('entries')}>
            ← {t('Back to Entries')}
          </button>
        </div>
      )
    }

    switch (panel) {
      case 'add':       return <AddEntry />
      case 'entries':   return <><CashAdvanceOverview /><Entries /></>
      case 'summary':   return <Summary />
      case 'dash':      return <DailyDash />
      case 'journal':   return <Journal />
      case 'approvals': return <Approvals />
      case 'budget':    return <Budget />
      case 'cats':      return <Categories />
      case 'projects':  return <Projects />
      case 'team':      return <Team />
      case 'subs':      return <Workers />
      case 'vendors':   return <Vendors />
      case 'templates': return <Templates />
      case 'ai':        return <AI />
      case 'wa':        return <WA />
      case 'share':     return <SharePanel />
      case 'invoice':   return <Invoice />
      case 'purchases': return <PaidPurchases />
      case 'advances':  return <CashAdvances />
      case 'inventory': return <Inventory />
      case 'addincome': return <AddIncome />
      case 'income':    return <IncomeLedger />
      case 'pnl':       return <PnL />
      case 'gst':       return <GSTLedger />
      case 'equipment': return <EquipmentTracker />
      case 'audit':     return <AuditLog />
      case 'compliance': return <ComplianceDocuments />
      default:          return <StubPanel id={panel} />
    }
  }

  if ((authLoading || !authReady) && !isDemo) {
    return (
      <div className={s.authSkeleton} aria-busy="true" aria-label={t('Loading WorkBills…')}>
        <div className={s.skelHdr}>
          <div className={`skel ${s.skelAvatar}`} />
          <div className={s.skelCol}>
            <div className={`skel ${s.skelLineLg}`} />
            <div className={`skel ${s.skelLineSm}`} />
          </div>
          <span className={s.skelBadge}>⏳</span>
        </div>
        <div className={s.skelList}>
          {[0, 1, 2, 3].map(idx => (
            <div key={idx} className={s.skelCard}>
              <div className={`skel ${s.skelIcon}`} />
              <div className={s.skelCol}>
                <div className={`skel ${s.skelLineLg}`} />
                <div className={`skel ${s.skelLineSm}`} />
              </div>
            </div>
          ))}
        </div>
      </div>
    )
  }
  if (!activeCompany && !isDemo) return null

  const pendingCount = entries.filter(e => e.status === 'pending').length
  const bottomItems = role === 'employee' ? BOTTOM_NAV_EMPLOYEE : BOTTOM_NAV_MANAGER

  let rawPartners = activeCompany?.partners || []
  if (typeof rawPartners === 'string') {
    try { rawPartners = JSON.parse(rawPartners || '[]') } catch { rawPartners = [] }
  }
  const partnerList = Array.isArray(rawPartners) ? rawPartners : []
  const partnerLine = partnerList.map(p => p?.name || p).filter(Boolean).join(' & ')
    + ' · ' + (activeCompany?.currency || 'INR')

  const sym = activeCompany?.currency === 'USD' ? '$' : activeCompany?.currency === 'EUR' ? '€' : '₹'

  const todayStr = (() => {
    const d = new Date()
    return `${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}/${d.getFullYear()}`
  })()
  const todayTotal = entries.filter(e => e.date === todayStr && e.status !== 'rejected')
                            .reduce((s, e) => s + (e.amount||0), 0)

  const groups = [
    { label:'', ids: ['add'] },
    { label:'Track', ids: ['entries','summary','dash','journal'] },
    { label:'Manage', ids: ['approvals','budget','templates','projects','subs','vendors','purchases','equipment','inventory','team','cats'] },
    { label:'Tools', ids: ['ai','wa','share','invoice','audit','compliance'] },
    { label:'Income', ids: ['addincome','income','pnl','gst'] },
  ]

  return (
    <div className={s.shell}>
      {showWelcome && <DemoWelcome onClose={() => setShowWelcome(false)} />}

      {/* ── Header ── */}
      <header ref={hdrRef} className={s.hdr}>
        <div className={s.hdrLeft}>
          <div className={s.coIcon}>{activeCompany?.emoji || '🏢'}</div>
          <div>
            <div className={s.coName}>{activeCompany?.name || 'WorkBills'}</div>
            <div className={s.coSub}>{partnerLine}</div>
            <span
              className={s.appVersion}
              aria-label={`${t('App version')}: ${APP_VERSION}`}
              title={`${t('App version')}: ${APP_VERSION}`}
            >
              v{APP_VERSION}
            </span>
            {isDemo && <span className={s.demoBadge}>{t('Demo')}</span>}
          </div>
        </div>
        <div className={s.hdrActions}>
          {projects.length > 0 && (
            <select
              className={s.projectSelect}
              aria-label={t('Default project for new entries')}
              value={activeProjectId || ''}
              onChange={event => setActiveProjectId(event.target.value)}
              disabled={projectsLoading}
            >
              {!projectIds.length && <option value="">{t('All projects')}</option>}
              {projects.map(project => (
                <option key={project.id} value={project.id}>{project.emoji || '📁'} {project.name}</option>
              ))}
            </select>
          )}
          {isDemo && (
            <button className={s.demoBtn} onClick={() => setShowWelcome(true)}>
              <span className={s.liveDot}/>{t('Demo')}
            </button>
          )}
          {!isDemo && <button className={`${s.switchBtn} ${s.desktopOnlyHdr}`} onClick={() => nav('/login')}>⇄ {t('Switch')}</button>}
          <ErrorBoundary fallback={null}>
            <AlertsBell onNavigate={go} />
          </ErrorBoundary>
          <span className={s.desktopOnlyHdr}><LanguageSelect /></span>
          <button
            type="button"
            className={`${s.themeBtn} ${s.desktopOnlyHdr}`}
            aria-label={t('Switch color theme')}
            title={t('Switch color theme')}
            onClick={cycleTheme}
          >
            {themeLabel}
          </button>
          <button className={`${s.helpBtn} ${s.desktopOnlyHdr}`} aria-label={t('Help')} onClick={() => setMoreOpen(v=>!v)}>?</button>
          <button className={s.signOutBtn} onClick={logout}>{t('Sign out')}</button>
        </div>
      </header>

      {/* ── Body (sidebar + main on desktop) ── */}
      <div className={s.body}>

        {/* Desktop sidebar */}
        <aside className={s.sidebar}>
          <div className={s.sideSearchWrap}>
            <input
              type="search"
              className={s.sideSearchInput}
              aria-label={t('Quick jump to screen')}
              placeholder={`🔍 ${t('Jump to screen…')}`}
              value={navQuery}
              onChange={event => setNavQuery(event.target.value)}
            />
          </div>
          <nav className={s.sideNav}>
            {groups.map(g => {
              const visibleItems = g.ids
                .map(id => NAV_ITEMS.find(n => n.id === id))
                .filter(item => item && canAccessPanel(item.id, role, isDemo) && matchesNavQuery(item))
              if (visibleItems.length === 0) return null
              return (
                <div key={g.label} className={s.navGroup}>
                  {g.label && <div className={s.navGroupLbl}>{t(g.label)}</div>}
                  {visibleItems.map(item => (
                    <button
                      key={item.id}
                      className={s.sideItem + (panel===item.id ? ' '+s.sideItemActive : '') + (item.primary ? ' '+s.sideItemPrimary : '')}
                      onClick={() => go(item.id)}
                    >
                      <span className={s.sideIcon}>{item.icon}</span>
                      <span className={s.sideLbl}>{t(item.label)}</span>
                      {item.id === 'approvals' && pendingCount > 0 && ROLE.canApprove(role) && (
                        <span className={s.navBadge}>{pendingCount}</span>
                      )}
                    </button>
                  ))}
                </div>
              )
            })}
          </nav>
          <button className={s.sideSignOut} onClick={logout}>{t('Sign out')}</button>
        </aside>

        {/* Main content */}
        <main ref={mainRef} className={s.main}>
          {role && role !== 'owner' && (
            <div className={s.roleBanner}>
              <span className={s.rolePill}>{t(role.toUpperCase())}</span>
              {role==='employee' ? t('Employee access — expenses within your limit auto-approve.') : t('Partner access — full dashboard.')}
            </div>
          )}
          <div className={`${s.panelWrap} ${showDemoBanner ? s.panelWrapWithDemoBanner : ''}`}>
            <ErrorBoundary
              key={panel}
              resetKey={panel}
              compact
              t={t}
              onGoBack={() => setPanel('entries')}
              goBackLabel={t('Back to Entries')}
            >
              <Suspense fallback={<div style={{padding:24,textAlign:'center',color:'var(--txt3)'}}>{t('Loading…')}</div>}>
                {renderPanel()}
              </Suspense>
            </ErrorBoundary>
          </div>
        </main>
      </div>

      {/* ── Mobile bottom nav ── */}
      <nav className={s.bnav}>
        {bottomItems.map(item => {
          if (!canAccessPanel(item.id, role, isDemo)) return null
          return (
            <button key={item.id} className={s.nBtn+(panel===item.id?' '+s.nActive:'')} onClick={()=>go(item.id)}>
              {item.id==='add' ? <span className={s.addCircle}>＋</span> : <span className={s.nIcon}>{item.icon}</span>}
              <span className={s.nLbl}>{t(item.label)}</span>
            </button>
          )
        })}
        <button className={s.nBtn+(moreOpen?' '+s.nActive:'')} onClick={()=>setMoreOpen(v=>!v)}>
          <span className={s.nIcon}>
            ⋯
            {pendingCount > 0 && ROLE.canApprove(role) && <span className={s.navDot} aria-hidden="true" />}
          </span>
          <span className={s.nLbl}>{t('More')}</span>
        </button>
      </nav>

      {/* Mobile more-menu */}
      {moreOpen && (
        <>
          <div className={s.overlay} onClick={() => { setMoreOpen(false); setNavQuery('') }} />
          <div className={s.moreMenu}>
            <div className={s.moreSearchWrap}>
              <input
                type="search"
                className={s.moreSearchInput}
                aria-label={t('Search tools and screens')}
                placeholder={`🔍 ${t('Search screens (e.g. GST, Advances)…')}`}
                value={navQuery}
                onChange={event => setNavQuery(event.target.value)}
              />
            </div>
            <div className={s.moreGrid}>
              {(() => {
                const moreItems = NAV_ITEMS
                  .filter(n => normNavQuery ? true : !bottomItems.some(b => b.id === n.id))
                  .filter(n => canAccessPanel(n.id, role, isDemo) && matchesNavQuery(n))
                if (moreItems.length === 0) {
                  return <div className={s.moreEmpty}>{t('No matching screens')}</div>
                }
                return moreItems.map(item=>(
                  <button key={item.id} className={s.moreItem} onClick={()=>go(item.id)}>
                    <span className={s.moreIcon}>
                      {item.icon}
                      {item.id === 'approvals' && pendingCount > 0 && ROLE.canApprove(role) && (
                        <span className={s.moreBadge}>{pendingCount}</span>
                      )}
                    </span>
                    <span className={s.moreLbl}>{t(item.label)}</span>
                  </button>
                ))
              })()}
            </div>
            <div className={s.moreDivider}/>
            <div className={s.moreToolsRow}>
              <LanguageSelect />
              <button
                type="button"
                className={s.themeBtn}
                aria-label={t('Switch color theme')}
                onClick={cycleTheme}
              >
                {themeLabel}
              </button>
              {!isDemo && (
                <button type="button" className={s.switchBtn} onClick={() => { setMoreOpen(false); setNavQuery(''); nav('/login') }}>
                  ⇄ {t('Switch')}
                </button>
              )}
            </div>
            <button className={s.signOutMenu} onClick={logout}>{t('Sign out')}</button>
          </div>
        </>
      )}

      {/* Demo banner */}
      {showDemoBanner && (
        <aside className={s.demoBanner} aria-label={t('Demo Mode')}>
          <div className={s.demoBannerLeft}>
            <div className={s.demoBannerTitle}>{t('Demo Mode')}</div>
            <div className={s.demoBannerSub}>{t('Exploring sample data from {name}', { name: activeCompany?.name })}</div>
          </div>
          <button className={s.getStartedBtn} onClick={()=>nav('/register')}>{t('Get started')} →</button>
          <button className={s.demoBannerX} aria-label={t('Dismiss demo banner')} onClick={()=>setDemoBannerDismissed(true)}>✕</button>
        </aside>
      )}

      {/* Close of Day FAB */}
      {todayTotal > 0 && !isDemo && panel !== 'add' && (
        <button className={s.codFab} onClick={()=>setShowCod(true)}>📋 {t('Close of Day')}</button>
      )}

      {showCod && (
        <div className={s.codOverlay} onClick={()=>setShowCod(false)}>
          <div ref={codDialogRef} className={s.codSheet} role="dialog" aria-modal="true" aria-labelledby="cod-title" tabIndex={-1} onClick={e=>e.stopPropagation()}>
            <div className={s.codDrag}/>
            <div className={s.codIcon}>📋</div>
            <h3 id="cod-title" className={s.codTitle}>{t("Today's Summary")}</h3>
            <div className={s.codTotal}>
              <span className={s.codLbl}>{t('Total today')}</span>
              <span className={s.codVal}>{sym}{formatNumber(todayTotal)}</span>
            </div>
            <div className={s.codEntries}>
              {entries.filter(e=>e.date===todayStr&&e.status!=='rejected').map(e=>(
                <div key={e.id} className={s.codRow}>
                  <span className={s.codPerson}>{e.person}</span>
                  <span className={s.codCat}>{t(e.category)}</span>
                  <span className={s.codAmt}>{sym}{formatNumber(e.amount || 0)}</span>
                </div>
              ))}
            </div>
            <button className={`btn-secondary ${s.codClose}`} onClick={()=>setShowCod(false)}>{t('Close')}</button>
          </div>
        </div>
      )}
    </div>
  )
}
