import { useState, useRef } from 'react'
import { useStore, usePersistedStore, ROLE } from '../store'
import { supabase, SYS_CATS } from '../lib/supabase'
import { useToast } from '../components/Toast'
import { withApiError } from '../lib/apiError'
import { CATEGORY_COLORS, CATEGORY_EMOJIS, createCustomCategory } from '../lib/categories'
import { useDialogAccessibility } from '../hooks/useDialogAccessibility'
import { useI18n } from '../hooks/useI18n'
import s from './Categories.module.css'

export default function Categories() {
  const { t } = useI18n()
  const toast = useToast()
  const { role, isDemo, customCats, setCustomCats } = useStore()
  const { activeCompany } = usePersistedStore()

  const [showForm, setShowForm] = useState(false)
  const [catName,  setCatName]  = useState('')
  const [catEmoji, setCatEmoji] = useState('📦')
  const [catColor, setCatColor] = useState(CATEGORY_COLORS[0])
  const [saving,   setSaving]   = useState(false)
  const categoryDialogRef = useRef(null)

  useDialogAccessibility(showForm, categoryDialogRef, () => setShowForm(false))

  const canManage = ROLE.canManageTeam(role) || role === 'partner'
  const canAdd = canManage || role === 'employee'

  const resetForm = () => { setCatName(''); setCatEmoji('📦'); setCatColor(CATEGORY_COLORS[0]) }

  const addCat = async () => {
    setSaving(true)
    const outcome = await createCustomCategory({
      companyId: activeCompany?.id,
      name: catName,
      emoji: catEmoji,
      color: catColor,
      customCats,
      isDemo,
    })
    setSaving(false)

    if (outcome.error) {
      toast(t(outcome.error))
      return
    }
    if (outcome.existing) {
      toast(t('Category already exists'))
      return
    }

    setCustomCats(outcome.nextCustomCats)
    toast(t('✓ Category added'))
    resetForm()
    setShowForm(false)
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
        {canAdd && <button className="btn-prim" onClick={() => setShowForm(true)}>{t('+ Add')}</button>}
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
                {CATEGORY_EMOJIS.map(e => (
                  <button key={e} className={s.emojiBtn + (catEmoji===e ? ' '+s.emojiBtnSel : '')} onClick={() => setCatEmoji(e)}>{e}</button>
                ))}
              </div>
            </div>

            <div className={s.field}>
              <label className={s.lbl}>{t('Colour')}</label>
              <div className={s.colorRow}>
                {CATEGORY_COLORS.map(c => (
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
