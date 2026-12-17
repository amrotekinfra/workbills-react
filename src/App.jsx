import { Routes, Route, Navigate } from 'react-router-dom'
import { Suspense, useEffect } from 'react'
import { useAuth } from './hooks/useAuth'
import { useStore, usePersistedStore } from './store'
import { registerToast } from './hooks/useEntries'
import { useToast, Toast } from './components/Toast'
import { ErrorBoundary } from './components/ErrorBoundary'
import { useI18n } from './hooks/useI18n'
import { lazyWithRetry } from './lib/lazyWithRetry'
import { applyTheme } from './lib/theme'
import PwaStatus from './components/PwaStatus'

const LandingPage  = lazyWithRetry(() => import('./pages/LandingPage'))
const LoginPage    = lazyWithRetry(() => import('./pages/LoginPage'))
const RegisterPage = lazyWithRetry(() => import('./pages/RegisterPage'))
const AppShell     = lazyWithRetry(() => import('./pages/AppShell'))
const AdminPage    = lazyWithRetry(() => import('./pages/AdminPage'))

export default function App() {
  const { initAuth } = useAuth()
  const { isOnline, setIsOnline } = useStore()
  const { offlineQueue, theme = 'system' } = usePersistedStore()
  const toast = useToast()
  const { locale, t } = useI18n()

  // Register toast for useEntries hook
  useEffect(() => { registerToast(toast) }, [toast])

  // Init auth on mount
  useEffect(() => { initAuth() }, [])

  useEffect(() => {
    document.documentElement.lang = locale
  }, [locale])

  useEffect(() => {
    applyTheme(theme)
    if (theme !== 'system' || typeof window.matchMedia !== 'function') return undefined
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => applyTheme('system')
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', onChange)
      return () => media.removeEventListener('change', onChange)
    }
    media.addListener?.(onChange)
    return () => media.removeListener?.(onChange)
  }, [theme])

  // Online/offline
  useEffect(() => {
    const on  = () => setIsOnline(true)
    const off = () => setIsOnline(false)
    window.addEventListener('online',  on)
    window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [setIsOnline])

  return (
    <>
      <div className={'offline-bar' + (isOnline ? '' : ' visible')}>
        <span>
          ⚡ {offlineQueue.length
            ? t('Offline — {count} queued entries will sync when connected', { count: offlineQueue.length })
            : t('Offline — sync when connected')}
        </span>
        {offlineQueue.length > 0 && (
          <button
            type="button"
            className="offline-bar-btn"
            onClick={() => window.dispatchEvent(new Event('wb-open-offline-queue'))}
          >
            {t('Review queue')}
          </button>
        )}
      </div>

      <ErrorBoundary t={t} goBackLabel={t('Back to Home')} onGoBack={() => window.location.assign('/')}>
        <Suspense fallback={<div className="offline-bar visible">{t('Loading WorkBills…')}</div>}>
          <Routes>
            <Route path="/"         element={<LandingPage />} />
            <Route path="/login"    element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/app"      element={<AppShell />} />
            <Route path="/admin"    element={<AdminPage />} />
            <Route path="/:slug/*"  element={<AppShell />} />
            <Route path="*"         element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </ErrorBoundary>

      <PwaStatus />
      <Toast />
    </>
  )
}

