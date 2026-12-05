import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore, usePersistedStore } from '../store'
import { useEquipment } from '../hooks/useEquipment'
import { useComplianceDocuments } from '../hooks/useComplianceDocuments'
import { useCashAdvances } from '../hooks/useCashAdvances'
import { loadInventoryData } from '../lib/inventoryStore'
import { buildAlerts } from '../lib/alerts'
import { useI18n } from '../hooks/useI18n'
import s from './AlertsBell.module.css'

export default function AlertsBell({ onNavigate }) {
  const { t } = useI18n()
  const { role, isDemo, entries, vendorLedger } = useStore()
  const { activeCompany } = usePersistedStore()
  const { hires } = useEquipment()
  const { documents: complianceDocs } = useComplianceDocuments()
  const { advances: cashAdvances, error: cashAdvancesError } = useCashAdvances({ realtime: true })
  const [open, setOpen] = useState(false)
  const [inventoryData, setInventoryData] = useState(() => loadInventoryData(activeCompany?.id))
  const wrapRef = useRef(null)

  useEffect(() => {
    const cid = activeCompany?.id || 'demo'
    setInventoryData(loadInventoryData(cid))
    const onSync = event => {
      if (event.detail?.companyId === cid && event.detail.namespaces?.includes('inventory')) {
        setInventoryData(loadInventoryData(cid))
      }
    }
    window.addEventListener('wb-workspace-sync', onSync)
    return () => window.removeEventListener('wb-workspace-sync', onSync)
  }, [activeCompany?.id])

  useEffect(() => {
    if (!open) return
    const onKey = event => {
      if (event.key === 'Escape') setOpen(false)
    }
    const onClickOutside = event => {
      if (wrapRef.current && !wrapRef.current.contains(event.target)) setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onClickOutside)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onClickOutside)
    }
  }, [open])

  const alerts = useMemo(() => buildAlerts({
    role,
    isDemo,
    entries,
    vendorLedger,
    hires,
    complianceDocs,
    cashAdvances,
    cashAdvancesError,
    inventoryData,
  }), [role, isDemo, entries, vendorLedger, hires, complianceDocs, cashAdvances, cashAdvancesError, inventoryData])

  return (
    <div ref={wrapRef} className={s.wrap}>
      <button
        type="button"
        className={s.bellBtn}
        aria-label={t('Alerts ({count})', { count: alerts.length })}
        aria-expanded={open}
        onClick={() => setOpen(v => !v)}
      >
        <span>🔔</span>
        {alerts.length > 0 && <span className={s.badge}>{alerts.length}</span>}
      </button>

      {open && (
        <div className={s.popover} role="dialog" aria-label={t('Actionable Alerts')}>
          <div className={s.popHdr}>
            <strong>{t('Alerts')}</strong>
            <button type="button" className={s.closeBtn} aria-label={t('Close')} onClick={() => setOpen(false)}>✕</button>
          </div>
          {alerts.length === 0 ? (
            <div className={s.empty}>{t('All clear — no pending actions')}</div>
          ) : (
            <div className={s.list}>
              {alerts.map(alert => (
                <button
                  key={alert.id}
                  type="button"
                  className={`${s.item} ${s[`sev_${alert.severity}`] || ''}`}
                  onClick={() => {
                    setOpen(false)
                    onNavigate?.(alert.panel)
                  }}
                >
                  <span className={s.itemIcon}>{alert.icon}</span>
                  <span className={s.itemBody}>
                    <span className={s.itemTitle}>{t(alert.title)}</span>
                    <span className={s.itemSub}>{t(alert.subtitle)}</span>
                  </span>
                  <span className={s.chev}>›</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
