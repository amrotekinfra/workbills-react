import { useState, useRef, useEffect } from 'react'
import { useStore, usePersistedStore, partnerConfig, ROLE } from '../store'
import { useEntries } from '../hooks/useEntries'
import { useToast } from '../components/Toast'
import { SYS_CATS, pCode, pColor, pBg, fmt, todayISO } from '../lib/supabase'
import { sanitizeName, sanitizeDescription, validateAmount } from '../lib/validators'
import { DEFAULT_EMPLOYEE_AUTO_APPROVAL_LIMIT, getExpenseApprovalState } from '../lib/expenseApproval'
import { useProjectOptions } from '../hooks/useProjectOptions'
import { useI18n } from '../hooks/useI18n'
import { compressImage } from '../lib/imageCompression'
import s from './AddEntry.module.css'

const PAY_MODES = ['UPI','Cash','Bank Transfer','Cheque']

export default function AddEntry() {
  const { t } = useI18n()
  const toast  = useToast()
  const { activeCompany, activeProjectId } = usePersistedStore()
  const { user, role, entries, selPartner, selPayMode, editingId, customCats,
          setSelPartner, setSelPayMode, setEditingId, setPanel } = useStore()
  const { save, isSaving } = useEntries()
  const { projects, error: projectsError } = useProjectOptions()
  const cfg    = partnerConfig(activeCompany)
  const isEmp  = role === 'employee'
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
  const [notes,  setNotes]  = useState('')
  const [photo,  setPhoto]  = useState(null)
  const [preview,setPreview]= useState(null)
  const [existingPhotoUrl, setExistingPhotoUrl] = useState(null)
  const [showSug, setShowSug] = useState(false)
  const camRef = useRef(), galRef = useRef()
  const previewUrlRef = useRef(null)

  useEffect(() => () => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current)
  }, [])

  // Populate when editing OR launched from a template
  useEffect(() => {
    if (editingId) {
      // Edit existing entry
      const e = entries.find(x => x.id === editingId)
      if (!e) return
      const p = e.date?.split('/')
      setDate(p?.length === 3 ? `${p[2]}-${p[1]}-${p[0]}` : todayISO())
      setPerson(e.person || '')
      setDesc(e.description || '')
      setAmt(String(e.amount || ''))
      setCat(e.category || '')
      setProjectId(e.project_id || '')
      setNotes(e.notes || '')
      setSelPayMode(e.payMode || 'UPI')
      if (e.partner) setSelPartner(e.partner)
      if (e.photoUrl) { setExistingPhotoUrl(e.photoUrl); setPreview(e.photoUrl) }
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
    setProjectId(activeProjectId || '')
    setPhoto(null); setPreview(null); setExistingPhotoUrl(null)
    setSelPayMode('UPI'); setEditingId(null)
  }

  const handlePhoto = async f => {
    if (!f) return
    try {
      const compressed = await compressImage(f)
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current)
      const url = URL.createObjectURL(compressed.blob)
      previewUrlRef.current = url
      setPhoto(compressed.blob)
      setPreview(url)
      setExistingPhotoUrl(compressed.dataUrl)
      toast(t('✓ Screenshot attached'))
    } catch (error) {
      toast(error.message)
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
        const type = item.types.find(t => ['image/png','image/jpeg','image/webp'].includes(t))
        if (!type) continue
        const blob = await item.getType(type)
        const ext = type === 'image/jpeg' ? 'jpg' : type.split('/')[1]
        handlePhoto(new File([blob], `pasted-screenshot-${Date.now()}.${ext}`, { type }))
        toast(t('✓ Screenshot attached — save the entry to upload it'))
        return
      }
      toast(t('No image found in clipboard. Copy the screenshot from WhatsApp first.'))
    } catch (error) {
      toast(t('Could not read clipboard: {error}. Use Gallery instead.', { error: error.message || t('permission denied') }))
    }
  }

  const submit = async () => {
    if (!date)             { toast(t('Pick a date')); return }
    if (!person.trim())    { toast(t('Enter a person')); return }
    if (!desc.trim())      { toast(t('Enter a description')); return }
    const amount = validateAmount(amt.replace(/,/g, ''))
    if (!amount) { toast(t('Enter a valid amount')); return }
    if (!cat)              { toast(t('Select a category')); return }
    try {
      await save({
        date,
        person: sanitizeName(person.trim()),
        description: sanitizeDescription(desc.trim()),
        amount,
        category: cat,
        projectId: projectId || null,
        notes: sanitizeDescription(notes.trim()),
        payMode: selPayMode,
        photoFile: photo,
        existingPhotoUrl,
        partnerCode: cfg.isSolo ? null : selPartner,
        editingId
      })
      resetForm()
      setPanel('entries')
    } catch (err) {
      toast(t('Error: {message}', { message: err?.message || t('Save failed') }))
    }
  }

  const suggestions = person.length >= 1
    ? [...new Set(entries.map(e => e.person).filter(Boolean))]
        .filter(n => n.toLowerCase().startsWith(person.toLowerCase()) && n !== person)
        .slice(0, 5)
    : []

  return (
    <div className={s.panel}>
      {editingId && (
        <div className={s.editBanner}>
          {t('✏️ Editing entry')}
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

      <div className={s.form}>
        {/* Date */}
        <div><label className='lbl'>{t('Date')}</label>
          <input className='inp' type='date' value={date} onChange={e => setDate(e.target.value)} /></div>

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

        {/* Person with autocomplete */}
        <div style={{ position: 'relative' }}>
          <label className='lbl'>{t('Person / Company')}</label>
          <input className='inp' placeholder={t('e.g. Sai Mestri, Raju Lorry')} value={person}
            onChange={e => { setPerson(e.target.value); setShowSug(true) }}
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

        {/* Amount */}
        <div>
          <label className='lbl'>{t('Amount ({currency})', { currency: sym })}</label>
          <input className='inp' type='text' inputMode='numeric' placeholder={t('0')} value={amt}
            onChange={e => setAmt(e.target.value.replace(/[^0-9,]/g, ''))}
            style={{ fontSize: 20, fontWeight: 800, letterSpacing: '-.5px' }} />
          {amt && !isNaN(parseFloat(amt.replace(/,/g, ''))) && (
            <div className={s.amtPreview}>{fmt(parseFloat(amt.replace(/,/g, '')), sym)}</div>
          )}
        </div>

        {/* Pay mode */}
        <div>
          <label className='lbl'>{t('Payment mode')}</label>
          <div className={s.chips}>
            {PAY_MODES.map(m => (
              <button key={m} className={s.chip + (selPayMode === m ? ' ' + s.chipSel : '')} onClick={() => setSelPayMode(m)}>{t(m)}</button>
            ))}
          </div>
        </div>

        {/* Category */}
        <div><label className='lbl'>{t('Category')}</label>
          <select className='inp' value={cat} onChange={e => setCat(e.target.value)}>
            <option value=''>{t('Select category…')}</option>
            {allCats.map(c => <option key={c.n} value={c.n}>{c.e} {t(c.n)}</option>)}
          </select>
        </div>

        <div>
          <label className="lbl">{t('Project / Site')} <span style={{fontWeight:400,color:'var(--txt4)'}}>{t('optional')}</span></label>
          <select className="inp" value={projectId} onChange={e => setProjectId(e.target.value)}>
            <option value="">{t('Company-wide / Unassigned')}</option>
            {projects.map(project => (
              <option key={project.id} value={project.id}>{project.emoji || '📁'} {project.name}</option>
            ))}
          </select>
          {projectsError && <div style={{fontSize:11,color:'var(--red)',marginTop:4}}>{t('Could not load projects: {error}', { error: projectsError.message })}</div>}
        </div>

        {/* Notes */}
        <div><label className='lbl'>{t('Notes')} <span style={{fontWeight:400,color:'var(--txt4)'}}>{t('optional')}</span></label>
          <input className='inp' placeholder={t('Any extra details')} value={notes} onChange={e => setNotes(e.target.value)} /></div>

        {/* Photo */}
        <div>
          <label className='lbl'>{t('Receipt photo')} <span style={{fontWeight:400,color:'var(--txt4)'}}>{t('optional')}</span></label>
          {preview ? (
            <div className={s.photoWrap}>
              <img src={preview} alt={t('receipt')} className={s.photoImg} />
              <button className={s.clearPhoto} onClick={clearPhoto}>✕ {t('Remove')}</button>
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

        {/* Save */}
        <button className='btn-amber' onClick={submit} disabled={isSaving} style={{marginTop:8}}>
          {isSaving ? t('Saving…') : isEmp && employeeNeedsApproval ? t('📤 Submit for Approval') : editingId ? t('✓ Update Entry') : t('💾 Save Entry')}
        </button>
        {editingId && (
          <button className='btn-ghost' onClick={() => { resetForm(); setEditingId(null) }} style={{marginTop:8}}>{t('Cancel')}</button>
        )}
      </div>
    </div>
  )
}
