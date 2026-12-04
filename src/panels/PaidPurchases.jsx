import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useStore, usePersistedStore, partnerConfig } from '../store'
import { supabase, fmt, fmtDate, SYS_CATS, pCode, pName } from '../lib/supabase'
import { useToast } from '../components/Toast'
import { useI18n } from '../hooks/useI18n'
import { useDialogAccessibility } from '../hooks/useDialogAccessibility'
import { useProjectOptions } from '../hooks/useProjectOptions'
import { compressImage } from '../lib/imageCompression'
import { getSafeComplianceFilename } from '../lib/compliance'
import { loadInventoryData, saveInventoryData } from '../lib/inventoryStore'
import s from './PaidPurchases.module.css'

const BUCKET = 'paid-purchase-invoices'
const PAYMENT_METHODS = ['UPI', 'Cash', 'Bank Transfer', 'Cheque']
const uid = () => globalThis.crypto?.randomUUID
  ? globalThis.crypto.randomUUID()
  : `${Date.now()}-${Math.random().toString(36).slice(2)}`
const localISODate = () => {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}
const makeInventoryRow = materialId => ({
  id: uid(),
  materialId,
  quantity: '',
})

export default function PaidPurchases() {
  const { t } = useI18n()
  const toast = useToast()
  const queryClient = useQueryClient()
  const { entries, user, role, isDemo, projectIds, customCats, selPartner } = useStore()
  const { activeCompany, activeProjectId } = usePersistedStore()
  const { projects, error: projectsError } = useProjectOptions()
  const companyId = activeCompany?.id
  const cfg = partnerConfig(activeCompany)
  const sym = activeCompany?.currency === 'USD' ? '$' : activeCompany?.currency === 'EUR' ? '€' : '₹'
  const allCategories = useMemo(() => [
    ...SYS_CATS,
    ...(customCats || []).filter(category => !SYS_CATS.some(item => item.n === category.n)),
  ], [customCats])

  const [invoiceNumber, setInvoiceNumber] = useState('')
  const [vendor, setVendor] = useState('')
  const [invoiceDate, setInvoiceDate] = useState(localISODate)
  const [receivedDate, setReceivedDate] = useState(localISODate)
  const [paidDate, setPaidDate] = useState(localISODate)
  const [amount, setAmount] = useState('')
  const [description, setDescription] = useState('')
  const [category, setCategory] = useState('Construction Supplies')
  const [paymentMethod, setPaymentMethod] = useState('UPI')
  const [projectId, setProjectId] = useState(activeProjectId || '')
  const [partnerCode, setPartnerCode] = useState(selPartner || 'S')
  const [photo, setPhoto] = useState(null)
  const [photoPreview, setPhotoPreview] = useState('')
  const [compressing, setCompressing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [addToInventory, setAddToInventory] = useState(false)
  const [inventoryRows, setInventoryRows] = useState([])
  const [inventorySyncWarning, setInventorySyncWarning] = useState('')
  const [search, setSearch] = useState('')
  const [loadingPhotoId, setLoadingPhotoId] = useState(null)
  const [photoDialog, setPhotoDialog] = useState(null)
  const photoDialogRef = useRef(null)
  const [inventoryData, setInventoryData] = useState(() => loadInventoryData(companyId))

  useDialogAccessibility(Boolean(photoDialog), photoDialogRef, () => setPhotoDialog(null))

  useEffect(() => {
    setProjectId(activeProjectId || '')
    setInventoryData(loadInventoryData(companyId))
    const onWorkspaceSync = event => {
      if (event.detail?.companyId === companyId && event.detail.namespaces?.includes('inventory')) {
        setInventoryData(loadInventoryData(companyId))
      }
    }
    window.addEventListener('wb-workspace-sync', onWorkspaceSync)
    return () => window.removeEventListener('wb-workspace-sync', onWorkspaceSync)
  }, [activeProjectId, companyId])

  const invoicesQuery = useQuery({
    queryKey: ['paid-purchase-invoices', companyId],
    enabled: Boolean(companyId && user && !isDemo),
    queryFn: async () => {
      const { data, error } = await supabase.from('paid_purchase_invoices')
        .select('*')
        .eq('company_id', companyId)
        .order('paid_date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(300)
      if (error) throw error
      return data || []
    },
  })

  const invoices = invoicesQuery.data || []
  const filteredInvoices = useMemo(() => {
    const needle = search.trim().toLowerCase()
    if (!needle) return invoices
    return invoices.filter(invoice =>
      `${invoice.invoice_number} ${invoice.vendor} ${invoice.description}`.toLowerCase().includes(needle)
    )
  }, [invoices, search])

  const resetForm = () => {
    setInvoiceNumber('')
    setVendor('')
    setInvoiceDate(localISODate())
    setReceivedDate(localISODate())
    setPaidDate(localISODate())
    setAmount('')
    setDescription('')
    setCategory('Construction Supplies')
    setPaymentMethod('UPI')
    setProjectId(activeProjectId || '')
    setPartnerCode(selPartner || 'S')
    setPhoto(null)
    setPhotoPreview('')
    setAddToInventory(false)
    setInventoryRows([])
  }

  const handlePhoto = async file => {
    if (!file) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      toast(t('Choose a JPG, PNG, or WebP invoice photo.'))
      return
    }
    setCompressing(true)
    try {
      const compressed = await compressImage(file)
      setPhoto({ blob: compressed.blob, name: compressed.name, type: compressed.type })
      setPhotoPreview(compressed.dataUrl)
    } catch (error) {
      toast(error?.message || t('Could not process the invoice photo.'))
    } finally {
      setCompressing(false)
    }
  }

  const changeInventoryRow = (id, field, value) => {
    setInventoryRows(rows => rows.map(row => row.id === id ? { ...row, [field]: value } : row))
  }

  const addInventoryRow = () => {
    const firstMaterialId = inventoryData.materials[0]?.id || ''
    setInventoryRows(rows => [...rows, makeInventoryRow(firstMaterialId)])
  }

  const uploadInvoicePhoto = async () => {
    if (!photo) return null
    const safeName = getSafeComplianceFilename(photo.name)
    const filePath = `${companyId}/${user.id}/${uid()}-${safeName}`
    const { error } = await supabase.storage.from(BUCKET).upload(filePath, photo.blob, {
      contentType: photo.type,
      upsert: false,
    })
    if (error) throw error
    return filePath
  }

  const addInventoryMovements = async invoiceId => {
    if (!addToInventory) return ''
    const current = loadInventoryData(companyId)
    const movements = inventoryRows.map((row, index) => {
      const material = current.materials.find(item => item.id === row.materialId)
      return {
        id: `paid-invoice-${invoiceId}-${index}`,
        materialId: row.materialId,
        type: 'in',
        qty: Number(row.quantity),
        desc: `${vendor.trim()} · ${t('Invoice')} ${invoiceNumber.trim()}`,
        date: fmtDate(receivedDate),
        projectId: projectId || null,
        source: 'paid_purchase_invoice',
        sourceId: invoiceId,
        materialName: material?.name || '',
        unit: material?.unit || '',
      }
    })
    const knownIds = new Set(current.movements.map(movement => movement.id))
    const next = {
      ...current,
      movements: [...current.movements, ...movements.filter(movement => !knownIds.has(movement.id))],
    }
    const result = await saveInventoryData(companyId, next, { userId: user?.id, isDemo })
    setInventoryData(next)
    window.dispatchEvent(new CustomEvent('wb-workspace-sync', {
      detail: { companyId, namespaces: ['inventory'] },
    }))
    if (result?.error) return result.error.message || t('Inventory sync failed.')
    if (result?.missingTable) return t('Inventory was updated on this device, but team sync needs the workspace sync migration.')
    return ''
  }

  const submit = async event => {
    event.preventDefault()
    if (saving) return
    if (!companyId || companyId === 'demo' || !user?.id) {
      toast(t('Select a connected company before recording a paid invoice.'))
      return
    }
    if (!navigator.onLine) {
      toast(t('Connect to the internet to save a paid invoice.'))
      return
    }
    const parsedAmount = Number(String(amount).replace(/,/g, ''))
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      toast(t('Enter a valid invoice amount.'))
      return
    }
    if (projectIds.length && !projectIds.includes(String(projectId || ''))) {
      toast(t('Choose a project assigned to your account.'))
      return
    }
    const selectedInventory = addToInventory
      ? inventoryRows.map(row => {
        const material = inventoryData.materials.find(item => item.id === row.materialId)
        return {
          materialId: row.materialId,
          materialName: material?.name || '',
          unit: material?.unit || '',
          quantity: Number(row.quantity),
        }
      })
      : []
    if (addToInventory && (
      selectedInventory.length === 0
      || selectedInventory.some(item => !item.materialId || !item.materialName || !Number.isFinite(item.quantity) || item.quantity <= 0)
    )) {
      toast(t('Add a valid material and quantity for each stock item.'))
      return
    }

    setSaving(true)
    setInventorySyncWarning('')
    let photoPath = null
    try {
      photoPath = await uploadInvoicePhoto()
      const { data, error } = await supabase.rpc('record_paid_purchase_invoice', {
        p_company_id: companyId,
        p_invoice_number: invoiceNumber.trim(),
        p_vendor: vendor.trim(),
        p_invoice_date: invoiceDate,
        p_received_date: receivedDate,
        p_paid_date: paidDate,
        p_amount: parsedAmount,
        p_payment_method: paymentMethod,
        p_category: category,
        p_description: description.trim(),
        p_project_id: projectId || null,
        p_partner_code: role === 'employee' || !cfg.isMulti ? null : partnerCode,
        p_photo_path: photoPath,
        p_add_to_inventory: addToInventory,
        p_inventory_items: selectedInventory,
      })
      if (error) {
        if (photoPath && error.code) {
          const { error: cleanupError } = await supabase.storage.from(BUCKET).remove([photoPath])
          if (cleanupError) {
            throw new Error(`Invoice was not saved (${error.message}); uploaded photo cleanup also failed (${cleanupError.message})`)
          }
        } else if (photoPath) {
          throw new Error(`${error.message || String(error)}. The save may have completed; refresh the invoice list before retrying.`)
        }
        throw error
      }
      if (!data) {
        throw new Error('The save could not be confirmed. Refresh the invoice list before retrying.')
      }

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['paid-purchase-invoices', companyId] }),
        queryClient.invalidateQueries({ queryKey: ['entries', companyId] }),
      ])
      try {
        const warning = await addInventoryMovements(data)
        if (warning) setInventorySyncWarning(warning)
      } catch (error) {
        setInventorySyncWarning(error?.message || t('Invoice saved, but inventory could not be updated.'))
      }

      resetForm()
      toast(t('✓ Paid invoice recorded and linked to expenses.'))
    } catch (error) {
      toast(t('Could not save paid invoice: {error}', {
        error: error?.message || String(error),
      }))
    } finally {
      setSaving(false)
    }
  }

  const openPhoto = async invoice => {
    if (!invoice.photo_path) return
    setLoadingPhotoId(invoice.id)
    try {
      const { data, error } = await supabase.storage.from(BUCKET)
        .createSignedUrl(invoice.photo_path, 60)
      if (error) throw error
      if (!data?.signedUrl) throw new Error(t('Could not create a secure photo link.'))
      setPhotoDialog({ url: data.signedUrl, name: `${invoice.vendor} · ${invoice.invoice_number}` })
    } catch (error) {
      toast(t('Could not open invoice photo: {error}', {
        error: error?.message || String(error),
      }))
    } finally {
      setLoadingPhotoId(null)
    }
  }

  if (isDemo) {
    return (
      <div className={s.panel}>
        <div className={s.empty}>{t('Paid purchase invoices are available for connected companies.')}</div>
      </div>
    )
  }

  return (
    <div className={s.panel}>
      <header className={s.header}>
        <div>
          <h1>{t('Paid Purchase Invoices')}</h1>
          <p>{t('Record supplier invoices already paid. Each invoice creates one linked expense.')}</p>
        </div>
      </header>

      {inventorySyncWarning && (
        <div className={s.warning} role="alert">
          {t('Invoice was saved. Inventory note: {message}', { message: inventorySyncWarning })}
        </div>
      )}
      {projectsError && (
        <div className={s.error} role="alert">
          {t('Could not load projects: {error}', { error: projectsError.message })}
        </div>
      )}
      {invoicesQuery.error && (
        <div className={s.error} role="alert">
          {t('Could not load paid invoices: {error}', {
            error: invoicesQuery.error.message || String(invoicesQuery.error),
          })}
        </div>
      )}

      <form className={s.form} onSubmit={submit}>
        <h2>{t('Record paid supplier invoice')}</h2>
        <div className={s.grid}>
          <label>
            <span>{t('Invoice number')}</span>
            <input className="inp" required maxLength={100} value={invoiceNumber}
              onChange={event => setInvoiceNumber(event.target.value)} />
          </label>
          <label>
            <span>{t('Supplier / Vendor')}</span>
            <input className="inp" required maxLength={200} value={vendor}
              onChange={event => setVendor(event.target.value)} />
          </label>
          <label>
            <span>{t('Invoice date')}</span>
            <input className="inp" type="date" required value={invoiceDate}
              onChange={event => setInvoiceDate(event.target.value)} />
          </label>
          <label>
            <span>{t('Material received')}</span>
            <input className="inp" type="date" required value={receivedDate}
              onChange={event => setReceivedDate(event.target.value)} />
          </label>
          <label>
            <span>{t('Paid date')}</span>
            <input className="inp" type="date" required value={paidDate}
              onChange={event => setPaidDate(event.target.value)} />
          </label>
          <label>
            <span>{t('Amount ({currency})', { currency: sym })}</span>
            <input className="inp" type="number" min="0.01" step="0.01" required value={amount}
              onChange={event => setAmount(event.target.value)} />
          </label>
          <label>
            <span>{t('Payment method')}</span>
            <select className="inp" value={paymentMethod} onChange={event => setPaymentMethod(event.target.value)}>
              {PAYMENT_METHODS.map(method => <option key={method} value={method}>{t(method)}</option>)}
            </select>
          </label>
          <label>
            <span>{t('Expense category')}</span>
            <select className="inp" value={category} onChange={event => setCategory(event.target.value)} required>
              {allCategories.map(item => <option key={item.n} value={item.n}>{item.e} {t(item.n)}</option>)}
            </select>
          </label>
          <label>
            <span>{t('Project / Site')}</span>
            <select className="inp" value={projectId} onChange={event => setProjectId(event.target.value)}
              required={projectIds.length > 0}>
              {projectIds.length === 0 && <option value="">{t('Company-wide / Unassigned')}</option>}
              {projects.map(project => (
                <option key={project.id} value={project.id}>{project.emoji || '📁'} {project.name}</option>
              ))}
            </select>
          </label>
          {cfg.isMulti && role !== 'employee' && (
            <label>
              <span>{t('Partner')}</span>
              <select className="inp" value={partnerCode} onChange={event => setPartnerCode(event.target.value)}>
                {cfg.partners.map((name, index) => {
                  const code = pCode(index)
                  return <option key={code} value={code}>{name || pName(code, activeCompany)}</option>
                })}
              </select>
            </label>
          )}
        </div>
        <label className={s.fullWidth}>
          <span>{t('What was purchased?')}</span>
          <textarea className="inp" rows={2} maxLength={500} required value={description}
            onChange={event => setDescription(event.target.value)}
            placeholder={t('e.g. Cement and steel delivered to site')} />
        </label>

        <section className={s.photoSection} aria-labelledby="paid-invoice-photo-title">
          <h3 id="paid-invoice-photo-title">{t('Invoice photo')} <small>{t('Optional')}</small></h3>
          {photoPreview ? (
            <div className={s.photoPreview}>
              <img src={photoPreview} alt={t('Invoice photo preview')} />
              <button type="button" className="btn-ghost" onClick={() => {
                setPhoto(null)
                setPhotoPreview('')
              }}>{t('Remove photo')}</button>
            </div>
          ) : (
            <div className={s.photoActions}>
              <label className={s.photoButton}>
                📷 {t('Camera')}
                <input type="file" accept="image/jpeg,image/png,image/webp" capture="environment"
                  onChange={event => { handlePhoto(event.target.files?.[0]); event.target.value = '' }} />
              </label>
              <label className={s.photoButton}>
                🖼️ {t('Choose photo')}
                <input type="file" accept="image/jpeg,image/png,image/webp"
                  onChange={event => { handlePhoto(event.target.files?.[0]); event.target.value = '' }} />
              </label>
            </div>
          )}
          {compressing && <p className={s.hint}>{t('Preparing invoice photo…')}</p>}
        </section>

        <section className={s.inventorySection}>
          <label className={s.checkboxLabel}>
            <input type="checkbox" checked={addToInventory}
              onChange={event => {
                const checked = event.target.checked
                setAddToInventory(checked)
                if (checked && inventoryRows.length === 0 && inventoryData.materials.length) {
                  setInventoryRows([makeInventoryRow(inventoryData.materials[0].id)])
                }
              }} />
            <span>{t('Also add received quantities to Inventory')}</span>
          </label>
          {addToInventory && (
            <div className={s.inventoryRows}>
              {inventoryData.materials.length === 0 ? (
                <p className={s.hint}>{t('Add a material in Inventory before recording stock received.')}</p>
              ) : (
                <>
                  {inventoryRows.map(row => {
                    const material = inventoryData.materials.find(item => item.id === row.materialId)
                    return (
                      <div className={s.inventoryRow} key={row.id}>
                        <select className="inp" aria-label={t('Material')} value={row.materialId}
                          onChange={event => changeInventoryRow(row.id, 'materialId', event.target.value)}>
                          {inventoryData.materials.map(item => (
                            <option key={item.id} value={item.id}>{item.emoji} {t(item.name)} ({t(item.unit)})</option>
                          ))}
                        </select>
                        <label>
                          <span>{t('Quantity ({unit})', { unit: t(material?.unit || '') })}</span>
                          <input className="inp" type="number" min="0.001" step="any" value={row.quantity}
                            onChange={event => changeInventoryRow(row.id, 'quantity', event.target.value)} />
                        </label>
                        <button type="button" className={s.removeRow} aria-label={t('Remove material row')}
                          onClick={() => setInventoryRows(rows => rows.filter(item => item.id !== row.id))}>✕</button>
                      </div>
                    )
                  })}
                  <button type="button" className="btn-ghost" onClick={addInventoryRow}>
                    + {t('Add material')}
                  </button>
                </>
              )}
            </div>
          )}
        </section>

        <button className="btn-amber" type="submit" disabled={saving || compressing}>
          {saving ? t('Saving…') : t('Save paid invoice')}
        </button>
      </form>

      <section className={s.listSection} aria-labelledby="paid-invoice-list-title">
        <div className={s.listHeader}>
          <h2 id="paid-invoice-list-title">{t('Recorded paid invoices')}</h2>
          <span>{t('{count} invoices', { count: invoices.length })}</span>
        </div>
        <input className="inp" type="search" aria-label={t('Search invoices')}
          placeholder={t('Search by invoice number or supplier')}
          value={search} onChange={event => setSearch(event.target.value)} />
        {invoicesQuery.isLoading ? (
          <div className={s.empty}>{t('Loading invoices…')}</div>
        ) : filteredInvoices.length === 0 ? (
          <div className={s.empty}>{t('No paid purchase invoices recorded yet.')}</div>
        ) : (
          <div className={s.invoiceList}>
            {filteredInvoices.map(invoice => {
              const linkedExpense = entries.find(entry => entry.id === invoice.expense_id)
              const partner = invoice.partner ? pName(invoice.partner, activeCompany) : ''
              return (
                <article className={s.invoiceCard} key={invoice.id}>
                  <div className={s.invoiceHead}>
                    <div>
                      <h3>{invoice.vendor}</h3>
                      <p>{t('Invoice')} {invoice.invoice_number}</p>
                    </div>
                    <div className={s.amount}>{fmt(invoice.amount, sym)}</div>
                  </div>
                  <div className={s.meta}>
                    <span>{t('Invoice date')}: {fmtDate(invoice.invoice_date)}</span>
                    <span>{t('Received')}: {fmtDate(invoice.received_date)}</span>
                    <span>{t('Paid')}: {fmtDate(invoice.paid_date)}</span>
                    <span>{t(invoice.payment_method)}</span>
                    {invoice.project_id && <span>{t('Project / Site')}: {projects.find(project => project.id === invoice.project_id)?.name || t('Project')}</span>}
                    {partner && <span>{t('Partner')}: {partner}</span>}
                  </div>
                  <p className={s.description}>{invoice.description}</p>
                  <div className={s.invoiceFoot}>
                    <span className={s.paidBadge}>✓ {t('Paid')}</span>
                    {linkedExpense?.status === 'pending' && (
                      <span className={s.pendingBadge}>{t('Expense awaiting approval')}</span>
                    )}
                    {invoice.photo_path && (
                      <button type="button" className="btn-ghost"
                        disabled={loadingPhotoId === invoice.id}
                        onClick={() => openPhoto(invoice)}>
                        {loadingPhotoId === invoice.id ? t('Loading…') : `📷 ${t('View invoice photo')}`}
                      </button>
                    )}
                  </div>
                  {invoice.add_to_inventory && Array.isArray(invoice.inventory_items) && invoice.inventory_items.length > 0 && (
                    <div className={s.stockSummary}>
                      {invoice.inventory_items.map((item, index) => (
                        <span key={`${invoice.id}-${index}`}>
                          📦 {item.materialName}: {item.quantity} {t(item.unit)}
                        </span>
                      ))}
                    </div>
                  )}
                </article>
              )
            })}
          </div>
        )}
      </section>

      {photoDialog && (
        <>
          <div className={s.overlay} onClick={() => setPhotoDialog(null)} />
          <div ref={photoDialogRef} className={s.photoDialog} role="dialog" aria-modal="true"
            aria-labelledby="paid-invoice-preview-title" tabIndex={-1}>
            <div className={s.photoDialogHead}>
              <h2 id="paid-invoice-preview-title">{photoDialog.name}</h2>
              <button type="button" className="btn-ghost" aria-label={t('Close invoice photo')}
                onClick={() => setPhotoDialog(null)}>✕</button>
            </div>
            <img src={photoDialog.url} alt={t('Supplier invoice')} />
          </div>
        </>
      )}
    </div>
  )
}
