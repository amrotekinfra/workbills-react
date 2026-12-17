import { useEffect, useRef, useState } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { useStore, usePersistedStore } from '../store'
import { captureMessage } from '../lib/sentry'
import { useI18n } from '../hooks/useI18n'
import s from './PwaStatus.module.css'

const FORM_COMPOSING_PANELS = new Set(['add', 'addincome', 'invoice', 'templates', 'budget'])

export default function PwaStatus() {
  const { t } = useI18n()
  const updateCheckCleanupRef = useRef(null)
  const [installPrompt, setInstallPrompt] = useState(null)
  const [showInstall, setShowInstall] = useState(false)
  const [showIosInstall, setShowIosInstall] = useState(false)
  const [showQueue, setShowQueue] = useState(false)
  const [updateDismissed, setUpdateDismissed] = useState(false)
  const { editingId, editingIncomeId, panel } = useStore()
  const offlineQueue = usePersistedStore(state => state.offlineQueue)
  const removeOfflineQueueRow = usePersistedStore(state => state.removeFromOfflineQueue)
  const resetOfflineQueueRetries = usePersistedStore(state => state.resetOfflineQueueRetries)

  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(swUrl, registration) {
      if (!registration) return
      const registerBackgroundSync = () => {
        if ('sync' in registration) {
          registration.sync.register('workbills-offline-sync').catch(() => {})
        }
      }
      let updateCheckInProgress = false
      const checkForUpdates = () => {
        if (registration.waiting) setNeedRefresh?.(true)
        if (!navigator.onLine || document.visibilityState === 'hidden' || updateCheckInProgress) return
        updateCheckInProgress = true
        registration.update()
          .then(() => {
            if (registration.waiting) setNeedRefresh?.(true)
          })
          .catch(error => captureMessage(`Service worker update check failed: ${error.message || String(error)}`))
          .finally(() => { updateCheckInProgress = false })
      }
      const checkWhenVisible = () => {
        if (document.visibilityState === 'visible') checkForUpdates()
      }
      const onOnline = () => {
        registerBackgroundSync()
        checkForUpdates()
      }

      updateCheckCleanupRef.current?.()
      if (offlineQueue.length > 0) registerBackgroundSync()
      const updateTimer = window.setInterval(checkForUpdates, 60_000)
      window.addEventListener('online', onOnline)
      window.addEventListener('focus', checkForUpdates)
      window.addEventListener('pageshow', checkForUpdates)
      document.addEventListener('visibilitychange', checkWhenVisible)
      updateCheckCleanupRef.current = () => {
        window.clearInterval(updateTimer)
        window.removeEventListener('online', onOnline)
        window.removeEventListener('focus', checkForUpdates)
        window.removeEventListener('pageshow', checkForUpdates)
        document.removeEventListener('visibilitychange', checkWhenVisible)
      }
      checkForUpdates()
    },
  })

  useEffect(() => () => updateCheckCleanupRef.current?.(), [])

  const activeEditor = Boolean(
    editingId || editingIncomeId || FORM_COMPOSING_PANELS.has(panel)
  )

  useEffect(() => {
    if (!needRefresh) {
      setUpdateDismissed(false)
    }
  }, [needRefresh])

  useEffect(() => {
    if (!needRefresh || activeEditor || updateDismissed) return
    const timer = window.setTimeout(() => updateServiceWorker(true), 400)
    return () => window.clearTimeout(timer)
  }, [needRefresh, activeEditor, updateDismissed, updateServiceWorker])

  useEffect(() => {
    const media = window.matchMedia('(display-mode: standalone)')
    if (media.matches) return

    const onInstallPrompt = event => {
      if (localStorage.getItem('wb-install-dismissed') === 'true') return
      event.preventDefault()
      setInstallPrompt(event)
      setShowInstall(true)
    }
    const onInstalled = () => {
      setInstallPrompt(null)
      setShowInstall(false)
      setShowIosInstall(false)
    }

    const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent)
    const isSafari = /safari/i.test(navigator.userAgent) && !/chrome|crios|fxios/i.test(navigator.userAgent)
    if (isIos && isSafari && localStorage.getItem('wb-ios-install-dismissed') !== 'true') setShowIosInstall(true)

    window.addEventListener('beforeinstallprompt', onInstallPrompt)
    window.addEventListener('appinstalled', onInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', onInstallPrompt)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [])

  useEffect(() => {
    const onOpenQueue = () => setShowQueue(true)
    window.addEventListener('wb-open-offline-queue', onOpenQueue)
    return () => window.removeEventListener('wb-open-offline-queue', onOpenQueue)
  }, [])

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return
    const onMessage = event => {
      if (event.data?.type === 'WB_OFFLINE_SYNC') {
        window.dispatchEvent(new Event('wb-offline-sync'))
      }
    }
    navigator.serviceWorker.addEventListener('message', onMessage)
    return () => {
      navigator.serviceWorker.removeEventListener('message', onMessage)
    }
  }, [])

  useEffect(() => {
    if (!offlineQueue.length || !navigator.serviceWorker || !('SyncManager' in window)) return
    navigator.serviceWorker.ready
      .then(registration => registration.sync?.register('workbills-offline-sync'))
      .catch(() => {})
  }, [offlineQueue.length])

  const install = async () => {
    if (!installPrompt) return
    await installPrompt.prompt()
    await installPrompt.userChoice
    captureMessage('PWA install prompt completed')
    setInstallPrompt(null)
    setShowInstall(false)
  }

  return (
    <>
      {showInstall && (
        <div className={s.banner} role="dialog" aria-label={t('Install WorkBills')}>
          <span>{t('Install WorkBills for quick access')}</span>
          <button type="button" className={s.primary} onClick={install}>{t('Install')}</button>
          <button type="button" className={s.secondary} onClick={() => {
            localStorage.setItem('wb-install-dismissed', 'true')
            setShowInstall(false)
          }} aria-label={t('Dismiss install prompt')}>{t('Later')}</button>
        </div>
      )}
      {showIosInstall && (
        <div className={s.banner} role="dialog" aria-label={t('Install WorkBills on iPhone')}>
          <span>{t('Tap Share, then “Add to Home Screen”')}</span>
          <button type="button" className={s.secondary} onClick={() => {
            localStorage.setItem('wb-ios-install-dismissed', 'true')
            setShowIosInstall(false)
          }} aria-label={t('Dismiss install instructions')}>{t('Dismiss')}</button>
        </div>
      )}
      {offlineQueue.length > 0 && (
        <div className={s.queueControl}>
          <button type="button" className={s.queueButton} onClick={() => setShowQueue(value => !value)}>
            {offlineQueue.length === 1
              ? t('{count} offline entry', { count: offlineQueue.length })
              : t('{count} offline entries', { count: offlineQueue.length })}
          </button>
          {showQueue && (
            <div className={s.queuePanel} role="dialog" aria-label={t('Offline queue')}>
              <div className={s.queueHeading}>
                <strong>{t('Offline queue')}</strong>
                <button type="button" onClick={() => setShowQueue(false)} aria-label={t('Close offline queue')}>✕</button>
              </div>
              {offlineQueue.map(row => (
                <div className={s.queueRow} key={row.id}>
                  <div>
                    <strong>{row.person}</strong>
                    <span>{row.retryCount
                      ? t('Retry {count} · {error}', { count: row.retryCount, error: row.lastError || t('Sync failed') })
                      : t('Waiting to sync')}</span>
                  </div>
                  <button type="button" onClick={() => removeOfflineQueueRow(row.id)}>{t('Remove')}</button>
                </div>
              ))}
              <button type="button" className={s.primary} onClick={resetOfflineQueueRetries}>{t('Retry all')}</button>
            </div>
          )}
        </div>
      )}
      {needRefresh && activeEditor && !updateDismissed && (
        <div className={s.banner} role="dialog" aria-label={t('Update available')}>
          <span>✨ {t('New version available')}</span>
          <button type="button" className={s.primary} onClick={() => updateServiceWorker(true)}>
            {t('Update now')}
          </button>
          <button type="button" className={s.secondary} onClick={() => setUpdateDismissed(true)}>
            {t('Later')}
          </button>
        </div>
      )}
      {needRefresh && !activeEditor && !updateDismissed && (
        <div className={s.updateOverlay} role="status" aria-label={t('Updating WorkBills')}>
          <div className={s.updateCard}>
            <span className={s.updateSpinner} aria-hidden="true" />
            <strong>{t('Updating WorkBills…')}</strong>
            <span>{t('Installing the latest version. WorkBills will reopen automatically.')}</span>
          </div>
        </div>
      )}
    </>
  )
}
