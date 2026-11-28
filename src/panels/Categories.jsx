import { useState, useEffect, useRef } from 'react'
import { useStore, usePersistedStore, ROLE } from '../store'
import { supabase, SYS_CATS } from '../lib/supabase'
import { useToast } from '../components/Toast'
import { withApiError } from '../lib/apiError'
import { sanitizeName } from '../lib/validators'
import { useDialogAccessibility } from '../hooks/useDialogAccessibility'
import { useI18n } from '../hooks/useI18n'
import s from './Categories.module.css'

const CAT_COLORS = ['#3a6652','#ea580c','#7c3aed','#0891b2','#e8920a','#dc2626','#16a34a','#9333ea','#ca8a04','#0f766e','#86198f','#374151']
const COMMON_EMOJIS = ['📦','🔧','⚡','🚿','🪟','🏗️','🧪','🪨','🛡️','📋','🧹','🚛','💡','🔑','🌿','🔥','💧','🎯','🏠','🔩']

export default function Categories() {
  const { t } = useI18n()
  const toast = useToast()
  const { role, customCats, setCustomCats } = useStore()
  const { activeCompany } = usePersistedStore()

  const [showForm, setShowForm] = useState(false)
  const [catName,  setCatName]  = useState('')
  const [catEmoji, setCatEmoji] = useState('📦')
  const [catColor, setCatColor] = useState(CAT_COLORS[0])
  const [saving,   setSaving]   = useState(false)
  const categoryDialogRef = useRef(null)

  useDialogAccessibility(showForm, categoryDialogRef, () => setShowForm(false))

  const canManage = ROLE.canManageTeam(role) || role === 'partner'

  const allCats = [...SYS_CATS, ...customCats.filter(c => !SYS_CATS.find(sc => sc.n === c.n))]

  const resetForm = () => { setCatName(''); setCatEmoji('📦'); setCatColor(CAT_COLORS[0]) }

  const addCat = async () => {
    if (!catName.trim()) { toast(t('Enter a category name')); return }
    if (allCats.find(c => c.n.toLowerCase() === catName.toLowerCase())) { toast(t('Category already exists')); return }
    setSaving(true)

    const sanitizedName = sanitizeName(catName.trim())
    const row = { company_id: activeCompany.id, name: sanitizedName, emoji: catEmoji, color: catColor }

    const result = await withApiError(
      () => supabase.from('categories').insert([row]),
      '[Categories] add'
    )

    const newCat = { n: sanitizedName, e: catEmoji, c: catColor }
    setCustomCats([...customCats, newCat])

    if (result.success) {
      toast(t('✓ Category added'))
    } else {
      toast(result.error.message)
    }

    resetForm()
    setShowForm(false)
    setSaving(false)
  }

  const delCat = async (cat) => {
    if (!canManage) { toast(t('Ask the owner to delete categories')); return }
    if (!confirm(t('Delete "{name}"? Existing entries keep this category.', { name: cat.n }))) return

    const result = await withApiError(
      () => supabase.from('categories').delete().eq('company_id', activeCompany.id).eq('name', cat.n),
      '[Categories] delete'
    )

    if (result.success) {
      setCustomCats(customCats.filter(c => c.n !== cat.n))
      toast(t('Category removed'))
    } else {
      toast(result.error.message)
    }
  }

  return (
    <div className={s.panel}>
      <div className={s.toolbar}>
        <h2 className={s.title}>{t('Categories')}</h2>
        {canManage && <button className="btn-prim" onClick={() => setShowForm(true)}>{t('+ Add')}</button>}
      </div>

      <div className={s.section}>
        <div className={s.sectionLbl}>{t('Built-in ({count})', { count: SYS_CATS.length })}</div>
        {SYS_CATS.map(c => (
          <div key={c.n} className={s.catRow}>
            <div className={s.catIcon} style={{ background: c.c + '18' }}>{c.e}</div>
            <div className={s.catName}>{t(c.n)}</div>
            <div className={s.catLock}>🔒</div>
          </div>
        ))}
      </div>

      <div className={s.section}>
        <div className={s.sectionLbl}>{t('Custom ({count})', { count: customCats.length })}</div>
        {customCats.length === 0 ? (
          <div className={s.empty}>{t('No custom categories yet')}</div>
        ) : customCats.map(c => (
          <div key={c.n} className={s.catRow}>
            <div className={s.catIcon} style={{ background: c.c + '18' }}>{c.e}</div>
            <div className={s.catName}>{c.n}</div>
            {canManage && (
              <button className={s.delBtn} onClick={() => delCat(c)}>✕</button>
            )}
          </div>
        ))}
      </div>

      {showForm && (
        <>
          <div className={s.overlay} onClick={() => setShowForm(false)} />
          <div ref={categoryDialogRef} className={s.modal + ' rise'} role="dialog" aria-modal="true" aria-labelledby="new-category-title" tabIndex={-1}>
            <div className={s.modalHdr}>
              <h3 id="new-category-title">{t('New Category')}</h3>
              <button className={s.closeBtn} aria-label={t('Close new category dialog')} onClick={() => setShowForm(false)}>✕</button>
            </div>

            {/* Preview */}
            <div className={s.preview}>
              <div className={s.prevIcon} style={{ background: catColor + '18' }}>{catEmoji}</div>
              <span className={s.prevName} style={{ color: catColor }}>{catName || t('Preview')}</span>
            </div>

            <div className={s.field}>
              <label className={s.lbl}>{t('Name')}</label>
              <input className="inp" placeholder={t('e.g. Scaffolding')} value={catName} onChange={e => setCatName(e.target.value)} />
            </div>

            <div className={s.field}>
              <label className={s.lbl}>{t('Emoji')}</label>
              <div className={s.emojiGrid}>
                {COMMON_EMOJIS.map(e => (
                  <button key={e} className={s.emojiBtn + (catEmoji===e ? ' '+s.emojiBtnSel : '')} onClick={() => setCatEmoji(e)}>{e}</button>
                ))}
              </div>
            </div>

            <div className={s.field}>
              <label className={s.lbl}>{t('Colour')}</label>
              <div className={s.colorRow}>
                {CAT_COLORS.map(c => (
                  <button key={c} className={s.colorDot + (catColor===c ? ' '+s.colorDotSel : '')} style={{ background: c }} onClick={() => setCatColor(c)} />
                ))}
              </div>
            </div>

            <button className="btn-prim" onClick={addCat} disabled={saving}>{saving ? t('Saving…') : t('Add Category')}</button>
          </div>
        </>
      )}
    </div>
  )
}
