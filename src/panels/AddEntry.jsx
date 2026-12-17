import { useState, useRef, useEffect, useMemo } from 'react'
import { useStore, usePersistedStore, partnerConfig } from '../store'
import { useEntries } from '../hooks/useEntries'
import { useToast } from '../components/Toast'
import { SYS_CATS, pCode, pColor, pBg, fmt, todayISO } from '../lib/supabase'
import { findDuplicateExpense, sanitizeName, sanitizeDescription, validateAmount } from '../lib/validators'
import { DEFAULT_EMPLOYEE_AUTO_APPROVAL_LIMIT, getExpenseApprovalState, isApprovedExpenseProtectedEdit } from '../lib/expenseApproval'
import { DEFAULT_PROJECT_STAGES } from '../lib/projectFinance'
import { useProjectOptions } from '../hooks/useProjectOptions'
import { useCashAdvances } from '../hooks/useCashAdvances'
import { useI18n } from '../hooks/useI18n'
import { compressImage } from '../lib/imageCompression'
import { askAI } from '../lib/aiClient'
import { readLocalSlice } from '../lib/companySync'
import { loadInventoryData, recordInventoryMovement } from '../lib/inventoryStore'
import { CATEGORY_EMOJIS, createCustomCategory } from '../lib/categories'
import ReceiptImage from '../components/ReceiptImage'
import s from './AddEntry.module.css'

const PAY_MODES = ['UPI','Cash','Bank Transfer','Cheque']

export default function AddEntry() {
  const { t } = useI18n()
  const toast  = useToast()
  const { activeCompany, activeProjectId } = usePersistedStore()
  const { role, isDemo, user, entries, selPartner, selPayMode, editingId, customCats,
          setSelPartner, setSelPayMode, setEditingId, setPanel, setCustomCats } = useStore()
  const { save, isSaving } = useEntries()
  const { projects, error: projectsError } = useProjectOptions()
  const { advances, error: cashAdvancesError } = useCashAdvances()
  const cfg    = partnerConfig(activeCompany)
  const isEmp  = role === 'employee'
  const isManager = role === 'owner' || role === 'partner'
  const editingEntry = editingId ? entries.find(entry => entry.id === editingId) : null
  const sym    = activeCompany?.currency === 'USD' ? '$' : activeCompany?.currency === 'EUR' ? '€' : '₹'
  const approvalLimit = activeCompany?.employee_auto_approval_limit ?? DEFAULT_EMPLOYEE_AUTO_APPROVAL_LIMIT
  const allCats = [...SYS_CATS, ...customCats.filter(c => !SYS_CATS.find(sc => sc.n === c.n))]

  const [date,   setDate]   = useState(todayISO())
  const [person, setPerson] = useState('')
  const [desc,   setDesc]   = useState('')
  const [amt,    setAmt]    = useState('')
  const employeeNeedsApproval = getExpenseApprovalState(
    'employee',
    amt.replace(/,/g, ''),
    approvalLimit
  ).approval_required
  const [cat,    setCat]    = useState('')
  const [projectId, setProjectId] = useState(activeProjectId || '')
  const [advanceId, setAdvanceId] = useState('')
  const [stage,  setStage]  = useState('')
  const [notes,  setNotes]  = useState('')
  const [photo,  setPhoto]  = useState(null)
  const [preview,setPreview]= useState(null)
  const [existingPhotoUrl, setExistingPhotoUrl] = useState(null)
  const [scanningReceipt, setScanningReceipt] = useState(false)
  const [dupWarning, setDupWarning] = useState(null)
  const [saveError, setSaveError] = useState('')
  const [correctionReason, setCorrectionReason] = useState('')
  const [addToStock, setAddToStock] = useState(false)
  const [stockMatId, setStockMatId] = useState('')
  const [stockQty, setStockQty] = useState('')
  const [showNewCat, setShowNewCat] = useState(false)
  const [newCatName, setNewCatName] = useState('')
  const [newCatEmoji, setNewCatEmoji] = useState('📦')
  const [savingCat, setSavingCat] = useState(false)
  const [showSug, setShowSug] = useState(false)
  const camRef = useRef(), galRef = useRef(), correctionRef = useRef()
  const previewUrlRef = useRef(null)

  const requiresCorrection = useMemo(() => {
    if (!editingEntry || editingEntry.status !== 'approved') return false
    const parsedAmt = validateAmount(amt.replace(/,/g, ''))
    const effectiveAmt = parsedAmt || editingEntry.amount
    return isApprovedExpenseProtectedEdit(editingEntry, {
      amount: effectiveAmt,
      photoUrl: existingPhotoUrl || preview || '',
      hasNewPhoto: Boolean(photo),
    })
  }, [amt, editingEntry, existingPhotoUrl, photo, preview])

  const inventoryData = useMemo(() => loadInventoryData(activeCompany?.id), [activeCompany?.id])
  const linkedMaterials = useMemo(() =>
    cat ? inventoryData.materials.filter(m => m.linkedCat === cat) : [],
    [cat, inventoryData.materials]
  )
  const availableAdvances = useMemo(() => advances.filter(advance =>
    Number(advance.balance) > 0
    && (!advance.project_id || String(advance.project_id) === String(projectId))
  ), [advances, projectId])

  const selectedProject = useMemo(() =>
    projects.find(p => String(p.id) === String(projectId || '')),
    [projects, projectId]
  )
  const projectStages = useMemo(() => {
    if (!projectId) return []
    const localMeta = readLocalSlice(activeCompany?.id || 'demo', 'project_meta', {})
    const meta = localMeta?.[projectId] || {}
    const stageBudgets = selectedProject?.stage_budgets && Object.keys(selectedProject.stage_budgets).length
      ? selectedProject.stage_budgets
      : (meta.stage_budgets || {})
    const configured = Object.keys(stageBudgets)
    return configured.length ? configured : DEFAULT_PROJECT_STAGES
  }, [activeCompany?.id, projectId, selectedProject])

  const liveDuplicate = useMemo(() => {
    if (editingId || dupWarning) return null
    const amount = validateAmount(amt.replace(/,/g, ''))
    if (!date || !person.trim() || !amount) return null
    return findDuplicateExpense(entries, { date, person: person.trim(), amount })
  }, [amt, date, dupWarning, editingId, entries, person])

  useEffect(() => {
    if (linkedMaterials.length > 0) {
      setStockMatId(current => linkedMaterials.some(m => m.id === current) ? current : linkedMaterials[0].id)
    } else {
      setAddToStock(false)
      setStockMatId('')
      setStockQty('')
    }
  }, [linkedMaterials])

  useEffect(() => () => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current)
  }, [])

  // Populate when editing OR launched from a template
  useEffect(() => {
    if (editingId) {
      // Edit existing entry
      const e = entries.find(x => x.id === editingId)
      if (!e) return
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current)
      previewUrlRef.current = null
      setPhoto(null)
      const p = e.date?.split('/')
      setDate(p?.length === 3 ? `${p[2]}-${p[1]}-${p[0]}` : todayISO())
      setPerson(e.person || '')
      setDesc(e.description || '')
      setAmt(String(e.amount || ''))
      setCat(e.category || '')
      setProjectId(e.project_id || '')
      setAdvanceId(e.advance_id || '')
      setStage(e.stage || '')
      setNotes(e.notes || '')
      setCorrectionReason('')
      setSelPayMode(e.payMode || 'UPI')
      if (e.partner) setSelPartner(e.partner)
      if (e.photoUrl) { setExistingPhotoUrl(e.photoUrl); setPreview(e.photoUrl) }
      else { setExistingPhotoUrl(null); setPreview(null) }
      return
    }

    // Template prefill — written to sessionStorage by Templates.jsx useTemplate()
    const raw = sessionStorage.getItem('wb_prefill')
    if (raw) {
      try {
        const t = JSON.parse(raw)
        sessionStorage.removeItem('wb_prefill')  // consume once so next open is fresh
        setDate(todayISO())                       // always default to today's date
        if (t.person)      setPerson(t.person)
        if (t.description) setDesc(t.description)
        if (t.amount)      setAmt(String(t.amount))
        if (t.category)    setCat(t.category)
        if (t.notes)       setNotes(t.notes || '')
        if (t.payMode)     setSelPayMode(t.payMode)
        if (t.partnerCode) setSelPartner(t.partnerCode)
      } catch { /* ignore corrupt data */ }
      return
    }

    // Fresh form
    resetForm()
  }, [editingId])

  useEffect(() => {
    if (!editingId) setProjectId(activeProjectId || '')
  }, [activeProjectId, editingId])

  const resetForm = () => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current)
    previewUrlRef.current = null
    setDate(todayISO()); setPerson(''); setDesc(''); setAmt(''); setCat(''); setNotes('')
    setProjectId(activeProjectId || ''); setStage('')
    setAdvanceId('')
    setPhoto(null); setPreview(null); setExistingPhotoUrl(null)
    setDupWarning(null); setSaveError(''); setCorrectionReason(''); setAddToStock(false); setStockQty('')
    setShowNewCat(false); setNewCatName(''); setNewCatEmoji('📦')
    setSelPayMode('UPI'); setEditingId(null)
  }

  const handlePhoto = async (f, { announce = true } = {}) => {
    if (!f) return false
    try {
      const compressed = await compressImage(f)
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current)
      const url = URL.createObjectURL(compressed.blob)
      previewUrlRef.current = url
      const uploadFile = typeof File !== 'undefined'
        ? new File([compressed.blob], compressed.name || 'receipt.jpg', { type: compressed.type || 'image/jpeg' })
        : compressed.blob
      setPhoto(uploadFile)
      setPreview(url)
      setExistingPhotoUrl(compressed.dataUrl)
      setSaveError('')
      if (announce) toast(t('✓ Screenshot attached'))
      return true
    } catch (error) {
      const msg = error?.message || t('Could not attach receipt image')
      setSaveError(msg)
      toast(msg)
      return false
    }
  }

  const clearPhoto = () => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current)
    previewUrlRef.current = null
    setPhoto(null); setPreview(null); setExistingPhotoUrl(null)
  }

  const pastePhoto = async () => {
    if (!navigator.clipboard?.read) {
      toast(t('Image paste is not available here. Please choose the screenshot from Gallery.'))
      return
    }

    try {
      const items = await navigator.clipboard.read()
      for (const item of items) {
        const type = item.types.find(tp => tp.startsWith('image/'))
        if (!type) continue
        const blob = await item.getType(type)
        const ext = type === 'image/jpeg' ? 'jpg' : (type.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '')
        const pastedFile = typeof File !== 'undefined'
          ? new File([blob], `pasted-screenshot-${Date.now()}.${ext}`, { type })
          : blob
        const attached = await handlePhoto(pastedFile, { announce: false })
        if (attached) toast(t('✓ Screenshot attached — save the entry to upload it'))
        return
      }
      toast(t('No image found in clipboard. Copy the screenshot from WhatsApp first.'))
    } catch (error) {
      toast(t('Could not read clipboard: {error}. Use Gallery instead.', { error: error.message || t('permission denied') }))
    }
  }

  const handleFormPaste = async event => {
    const items = Array.from(event.clipboardData?.items || [])
    const imgItem = items.find(item => item.type?.startsWith('image/'))
    const file = imgItem?.getAsFile?.()
      || Array.from(event.clipboardData?.files || []).find(f => f.type?.startsWith('image/'))
    if (!file) return
    event.preventDefault()
    const attached = await handlePhoto(file, { announce: false })
    if (attached) toast(t('✓ Screenshot attached — save the entry to upload it'))
  }

  const scanReceipt = async () => {
    if (!existingPhotoUrl?.startsWith('data:image/') || scanningReceipt) return
    setScanningReceipt(true)
    try {
      const catNames = allCats.map(c => c.n).join(', ')
      const raw = await askAI({
        imageDataUrl: existingPhotoUrl,
        maxTokens: 350,
        temperature: 0,
        messages: [{
          role: 'user',
          content: `Extract receipt or bill details as ONLY valid JSON (no markdown): {"person":"vendor/payee name","description":"brief items/purpose","amount":0,"category":"one of: ${catNames}","date":"YYYY-MM-DD or empty","payMode":"UPI|Cash|Bank Transfer|Cheque","notes":"bill or GST number if visible"}`,
        }],
      })
      const parsed = JSON.parse(raw.replace(/```json|```/g, '').trim())
      if (parsed.person) setPerson(String(parsed.person).trim())
      if (parsed.description) setDesc(String(parsed.description).trim())
      if (Number(parsed.amount) > 0) setAmt(String(Math.round(Number(parsed.amount))))
      if (parsed.category && allCats.some(c => c.n === parsed.category)) setCat(parsed.category)
      if (/^\d{4}-\d{2}-\d{2}$/.test(String(parsed.date || ''))) setDate(parsed.date)
      if (PAY_MODES.includes(parsed.payMode)) setSelPayMode(parsed.payMode)
      if (parsed.notes) setNotes(String(parsed.notes).trim())
      setDupWarning(null)
      toast(t('✨ Receipt scanned — review & save'))
    } catch (err) {
      toast(err?.message || t('Could not scan receipt — enter details manually'))
    } finally {
      setScanningReceipt(false)
    }
  }

  const submit = async () => {
    setSaveError('')
    if (!date)             { toast(t('Pick a date')); return }
    if (!person.trim())    { toast(t('Enter a person')); return }
    if (!desc.trim())      { toast(t('Enter a description')); return }
    const amount = validateAmount(amt.replace(/,/g, ''))
    if (!amount) { toast(t('Enter a valid amount')); return }
    if (!cat)              { toast(t('Select a category')); return }
    if (requiresCorrection && correctionReason.trim().length < 4) {
      const msg = t('Enter a reason with at least four characters for this correction.')
      setSaveError(msg)
      toast(msg)
      correctionRef.current?.focus()
      correctionRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' })
      return
    }

    if (!editingId && !dupWarning) {
      const duplicate = findDuplicateExpense(entries, { date, person: person.trim(), amount })
      if (duplicate) {
        setDupWarning(duplicate)
        toast(t('⚠️ Possible duplicate entry found — tap Save again to confirm'))
        return
      }
    }

    try {
      await save({
        date,
        person: sanitizeName(person.trim()),
        description: sanitizeDescription(desc.trim()),
        amount,
        category: cat,
        projectId: projectId || null,
        advanceId: advanceId || null,
        stage: stage || null,
        notes: sanitizeDescription(notes.trim()),
        payMode: selPayMode,
        photoFile: photo,
        existingPhotoUrl,
        partnerCode: cfg.isSolo ? null : selPartner,
        correctionReason,
        editingId
      })

      if (addToStock && stockMatId && Number(stockQty) > 0) {
        const [y, m, d] = date.split('-')
        recordInventoryMovement(activeCompany?.id, {
          materialId: stockMatId,
          type: 'in',
          qty: Number(stockQty),
          desc: desc.trim() || person.trim(),
          date: y && m && d ? `${d}/${m}/${y}` : date,
          projectId: projectId || null,
          source: 'expense',
        }, { userId: user?.id, isDemo })
      }

      resetForm()
      setPanel('entries')
    } catch (err) {
      const msg = err?.message || t('Save failed')
      setSaveError(msg)
      toast(t('Error: {message}', { message: msg }))
    }
  }

  const handleAddInlineCategory = async () => {
    if (savingCat) return
    setSavingCat(true)
    const outcome = await createCustomCategory({
      companyId: activeCompany?.id,
      name: newCatName,
      emoji: newCatEmoji,
      customCats,
      isDemo,
    })
    setSavingCat(false)

    if (outcome.error) {
      toast(t(outcome.error))
      return
    }
    if (outcome.existing) {
      setCat(outcome.existing.n)
      setShowNewCat(false)
      setNewCatName('')
      toast(t('Category already exists — selected it'))
      return
    }

    setCustomCats?.(outcome.nextCustomCats)
    setCat(outcome.category.n)
    setShowNewCat(false)
    setNewCatName('')
    setNewCatEmoji('📦')
    toast(t('✓ Category added'))
  }

  const suggestions = person.length >= 1
    ? [...new Set(entries.map(e => e.person).filter(Boolean))]
        .filter(n => n.toLowerCase().startsWith(person.toLowerCase()) && n !== person)
        .slice(0, 5)
    : []

  return (
    <div className={s.panel} onPaste={handleFormPaste}>
      {editingId && (
        <div className={s.editBanner}>
          {requiresCorrection
            ? t('✏️ Requesting a correction to an approved expense')
            : t('✏️ Editing entry')}
          <button onClick={() => { resetForm(); setEditingId(null) }}>✕ {t('Cancel')}</button>
        </div>
      )}
      {isEmp && (
        <div className={s.empNotice}>
          {t('Expenses up to {amount} are approved automatically; larger expenses require owner/partner approval.', {
            amount: fmt(approvalLimit, sym),
          })}
        </div>
      )}
      {isManager && !editingId && (
        <div className={s.empNotice}>
          {t('Another owner or partner must approve this expense before it is included in approved spend.')}
        </div>
      )}

      <div className={s.form}>
        {/* Date */}
        <div><label className='lbl'>{t('Date')}</label>
          <input className='inp' type='date' value={date} onChange={e => { setDate(e.target.value); setDupWarning(null) }} /></div>

        {/* Partner buttons */}
        {cfg.isMulti && !isEmp && (
          <div><label className='lbl'>{t('Partner')}</label>
            <div className={s.pGrid} style={{ '--p-cols': Math.min(cfg.count, 4) }}>
              {cfg.partners.map((name, i) => {
                const code = pCode(i), sel = selPartner === code
                return (
                  <button key={code} className={s.pBtn}
                    style={sel ? { borderColor: pColor(code), background: pBg(code), color: pColor(code) } : {}}
                    onClick={() => setSelPartner(code)}>
                    <span className={s.pName}>{name}</span>
                    <span className={s.pSub}>{t('Partner {number}', { number: i + 1 })}</span>
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {/* Amount + Category hero */}
        <div className={s.heroEntryCard}>
          <div>
            <label className='lbl'>{t('Amount ({currency})', { currency: sym })}</label>
            <input className='inp' type='text' inputMode='decimal' placeholder={t('0')} value={amt}
              onChange={e => {
                const entered = e.target.value.replace(/[^0-9.,]/g, '')
                const decimalIndex = entered.indexOf('.')
                const value = decimalIndex < 0
                  ? entered
                  : `${entered.slice(0, decimalIndex + 1)}${entered.slice(decimalIndex + 1).replace(/\./g, '')}`
                setAmt(value)
                setDupWarning(null)
              }}
              style={{ fontSize: 22, fontWeight: 800, letterSpacing: '-.5px' }} />
            <div className={s.quickAmtRow}>
              {[500, 1000, 5000].map(inc => (
                <button
                  key={inc}
                  type="button"
                  className={s.quickAmtChip}
                  onClick={() => {
                    const current = parseFloat((amt || '0').replace(/,/g, '')) || 0
                    setAmt(String(Math.round((current + inc) * 100) / 100))
                    setDupWarning(null)
                  }}
                >
                  +{sym}{inc.toLocaleString('en-IN')}
                </button>
              ))}
            </div>
            {amt && !isNaN(parseFloat(amt.replace(/,/g, ''))) && (
              <div className={s.amtPreview}>{fmt(parseFloat(amt.replace(/,/g, '')), sym)}</div>
            )}
          </div>

          <div>
            <div className={s.catHeaderRow}>
              <label className='lbl' htmlFor="entry-category-select">{t('Category')}</label>
              <button
                type="button"
                className={s.addCatLink}
                onClick={() => setShowNewCat(v => !v)}
              >
                {showNewCat ? `✕ ${t('Close')}` : `+ ${t('New category')}`}
              </button>
            </div>
            <select id="entry-category-select" className='inp' value={cat} onChange={e => setCat(e.target.value)}>
              <option value=''>{t('Select category…')}</option>
              {allCats.map(c => <option key={c.n} value={c.n}>{c.e} {t(c.n)}</option>)}
            </select>
            {showNewCat && (
              <div className={s.inlineCatBox}>
                <input
                  type="text"
                  className="inp"
                  aria-label={t('New category name')}
                  placeholder={t('e.g. Scaffolding')}
                  value={newCatName}
                  onChange={e => setNewCatName(e.target.value)}
                />
                <div className={s.inlineCatEmojiRow}>
                  {CATEGORY_EMOJIS.slice(0, 12).map(emoji => (
                    <button
                      key={emoji}
                      type="button"
                      className={`${s.inlineCatEmojiBtn} ${newCatEmoji === emoji ? s.inlineCatEmojiActive : ''}`}
                      onClick={() => setNewCatEmoji(emoji)}
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
                <div className={s.inlineCatActions}>
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => { setShowNewCat(false); setNewCatName('') }}
                  >
                    {t('Cancel')}
                  </button>
                  <button
                    type="button"
                    className="btn-prim"
                    disabled={savingCat}
                    onClick={handleAddInlineCategory}
                  >
                    {savingCat ? t('Saving…') : t('Add category')}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Person with autocomplete */}
        <div style={{ position: 'relative' }}>
          <label className='lbl'>{t('Person / Company')}</label>
          <input className='inp' placeholder={t('e.g. Sai Mestri, Raju Lorry')} value={person}
            onChange={e => { setPerson(e.target.value); setShowSug(true); setDupWarning(null) }}
            onBlur={() => setTimeout(() => setShowSug(false), 150)}
            onFocus={() => setShowSug(true)} autoComplete='off' />
          {showSug && suggestions.length > 0 && (
            <div className={s.sug}>
              {suggestions.map(n => (
                <button key={n} className={s.sugItem} onMouseDown={() => { setPerson(n); setShowSug(false) }}>{n}</button>
              ))}
            </div>
          )}
        </div>

        {/* Description */}
        <div><label className='lbl'>{t('Description')}</label>
          <input className='inp' placeholder={t('e.g. 50 bags OPC cement')} value={desc} onChange={e => setDesc(e.target.value)} /></div>

        {/* Pay mode */}
        <div>
          <label className='lbl'>{t('Payment mode')}</label>
          <div className={s.chips}>
            {PAY_MODES.map(m => (
              <button key={m} className={s.chip + (selPayMode === m ? ' ' + s.chipSel : '')} onClick={() => setSelPayMode(m)}>{t(m)}</button>
            ))}
          </div>
        </div>

        <div>
          <label className="lbl">{t('Project / Site')} <span style={{fontWeight:400,color:'var(--txt4)'}}>{t('optional')}</span></label>
          <select
            className="inp"
            value={projectId}
            disabled={Boolean(editingEntry?.advance_id)}
            onChange={e => {
              setProjectId(e.target.value)
              setStage('')
              if (!editingEntry?.advance_id) setAdvanceId('')
            }}
          >
            <option value="">{t('Company-wide / Unassigned')}</option>
            {projects.map(project => (
              <option key={project.id} value={project.id}>{project.emoji || '📁'} {project.name}</option>
            ))}
          </select>
          {projectsError && <div style={{fontSize:11,color:'var(--red)',marginTop:4}}>{t('Could not load projects: {error}', { error: projectsError.message })}</div>}
        </div>

        {isEmp && !editingId && (
          <div>
            <label className="lbl" htmlFor="cash-advance-select">{t('Specific cash advance')} <span style={{fontWeight:400,color:'var(--txt4)'}}>{t('optional')}</span></label>
            <select id="cash-advance-select" className="inp" value={advanceId} onChange={e => setAdvanceId(e.target.value)}>
              <option value="">{t('Automatic (oldest advances first)')}</option>
              {availableAdvances.map(advance => (
                <option key={advance.id} value={advance.id}>
                  {advance.received_date} · {fmt(Number(advance.balance), sym)} {t('remaining')}
                </option>
              ))}
            </select>
            <div style={{fontSize:11,color:'var(--txt3)',marginTop:4}}>
              {t('Unlinked expenses are automatically counted against available advances, oldest first.')}
            </div>
            {cashAdvancesError && (
              <div role="alert" style={{fontSize:11,color:'var(--red)',marginTop:4}}>
                {t('Could not load cash advances: {error}', { error: cashAdvancesError.message })}
              </div>
            )}
          </div>
        )}
        {editingId && editingEntry?.advance_id && (
          <div style={{fontSize:12,color:'var(--txt3)'}}>
            {t('This expense is linked to a cash advance.')}
          </div>
        )}

        {projectId && projectStages.length > 0 && (
          <div>
            <label className="lbl">{t('Construction Stage')} <span style={{fontWeight:400,color:'var(--txt4)'}}>{t('optional')}</span></label>
            <select className="inp" value={stage} onChange={e => setStage(e.target.value)}>
              <option value="">{t('No stage')}</option>
              {projectStages.map(st => (
                <option key={st} value={st}>{t(st)}</option>
              ))}
            </select>
          </div>
        )}

        {linkedMaterials.length > 0 && !editingId && (
          <div className={s.stockBox}>
            <label className={s.stockToggle}>
              <input type="checkbox" checked={addToStock} onChange={e => setAddToStock(e.target.checked)} />
              <span>📦 {t('Also add delivery to Inventory')}</span>
            </label>
            {addToStock && (
              <div className={s.stockGrid}>
                <select className="inp" value={stockMatId} onChange={e => setStockMatId(e.target.value)}>
                  {linkedMaterials.map(m => (
                    <option key={m.id} value={m.id}>{m.emoji} {t(m.name)} ({t(m.unit)})</option>
                  ))}
                </select>
                <input
                  className="inp"
                  type="number"
                  min="0"
                  inputMode="decimal"
                  placeholder={t('Qty received')}
                  value={stockQty}
                  onChange={e => setStockQty(e.target.value)}
                />
              </div>
            )}
          </div>
        )}

        {/* Notes */}
        <div><label className='lbl'>{t('Notes')} <span style={{fontWeight:400,color:'var(--txt4)'}}>{t('optional')}</span></label>
          <input className='inp' placeholder={t('Any extra details')} value={notes} onChange={e => setNotes(e.target.value)} /></div>

        {requiresCorrection && (
          <div>
            <label className='lbl'>{t('Correction reason')}</label>
            <textarea
              ref={correctionRef}
              className='inp'
              rows={3}
              value={correctionReason}
              onChange={event => setCorrectionReason(event.target.value)}
              placeholder={t('Explain why this approved expense needs correction')}
              required
            />
            {correctionReason.trim().length < 4 && (
              <div style={{ marginTop: 6, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                <button
                  type="button"
                  className={s.chip}
                  onClick={() => setCorrectionReason(t('Added / updated receipt photo'))}
                >
                  📎 {t('Added / updated receipt photo')}
                </button>
              </div>
            )}
            <div className={s.empNotice}>
              {t('The current approved amount stays in reports until a different owner or partner approves this correction.')}
            </div>
          </div>
        )}

        {/* Photo */}
        <div>
          <label className='lbl'>{t('Receipt photo')} <span style={{fontWeight:400,color:'var(--txt4)'}}>{t('optional')}</span></label>
          {preview ? (
            <div className={s.photoWrap}>
              <ReceiptImage src={preview} alt={t('receipt')} className={s.photoImg} />
              <div className={s.photoActionsRow}>
                {existingPhotoUrl?.startsWith('data:image/') && !isDemo && (
                  <button type="button" className={s.scanBtn} onClick={scanReceipt} disabled={scanningReceipt}>
                    {scanningReceipt ? t('Scanning…') : `✨ ${t('Scan Receipt')}`}
                  </button>
                )}
                <button type="button" className={s.pastePhotoBtn} onClick={pastePhoto}>📋 {t('Paste Screenshot')}</button>
                <button type="button" className={s.clearPhoto} onClick={clearPhoto}>✕ {t('Remove')}</button>
              </div>
            </div>
          ) : (
            <div className={s.photoBtns}>
              <label className={s.photoBtn}>📷 {t('Camera')}
                <input ref={camRef} type='file' accept='image/*' capture='environment' style={{display:'none'}} onChange={e => handlePhoto(e.target.files[0])} />
              </label>
              <label className={s.photoBtn}>🖼️ {t('Gallery')}
                <input ref={galRef} type='file' accept='image/*' style={{display:'none'}} onChange={e => handlePhoto(e.target.files[0])} />
              </label>
              <button type="button" className={s.photoBtn} onClick={pastePhoto}>📋 {t('Paste Screenshot')}</button>
            </div>
          )}
        </div>

        {(dupWarning || liveDuplicate) && (
          <div className={s.dupWarn} role="alert">
            <span>⚠️ {t('Similar entry already exists: {person} · {amount} on {date}', {
              person: (dupWarning || liveDuplicate).person,
              amount: fmt((dupWarning || liveDuplicate).amount, sym),
              date: (dupWarning || liveDuplicate).date,
            })}</span>
            {dupWarning && <button type="button" onClick={() => setDupWarning(null)}>{t('Dismiss')}</button>}
          </div>
        )}

        {saveError && (
          <div className={s.dupWarn} role="alert">
            <span>⚠️ {saveError}</span>
            <button type="button" onClick={() => setSaveError('')}>{t('Dismiss')}</button>
          </div>
        )}

        {/* Save */}
        <div className={s.stickyActions}>
          <button className='btn-amber' onClick={submit} disabled={isSaving}>
            {isSaving ? t('Saving…')
              : dupWarning ? t('⚠️ Save Duplicate Anyway')
              : isEmp && employeeNeedsApproval ? t('📤 Submit for Approval')
              : requiresCorrection ? t('📤 Submit Correction for Approval')
              : isManager && !editingId ? t('📤 Submit for Approval')
              : editingId ? t('✓ Update Entry') : t('💾 Save Entry')}
          </button>
          {editingId && (
            <button className='btn-ghost' onClick={() => { resetForm(); setEditingId(null) }} style={{marginTop:8}}>{t('Cancel')}</button>
          )}
        </div>
      </div>
    </div>
  )
}
