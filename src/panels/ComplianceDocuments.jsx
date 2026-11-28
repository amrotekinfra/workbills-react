import { useI18n } from '../hooks/useI18n'
import { useMemo, useRef, useState } from 'react'
import { useComplianceDocuments } from '../hooks/useComplianceDocuments'
import { useToast } from '../components/Toast'
import { COMPLIANCE_FILE_LIMIT, getComplianceExpiry } from '../lib/compliance'
import s from './ComplianceDocuments.module.css'

const DOCUMENT_TYPES = [
  'GST Return',
  'GST Registration',
  'PAN / TAN',
  'Trade License',
  'Labour License',
  'EPF / ESI',
  'Insurance',
  'Safety Certificate',
  'Contract / Agreement',
  'Other',
]

const EMPTY_FORM = {
  document_type: '',
  title: '',
  authority: '',
  reference_number: '',
  issue_date: '',
  due_date: '',
  notes: '',
}

const formatSize = bytes => bytes < 1024 * 1024
  ? `${Math.max(1, Math.round(bytes / 1024))} KB`
  : `${(bytes / (1024 * 1024)).toFixed(1)} MB`

const formatDate = (date, locale, t) => date
  ? new Date(`${date}T00:00:00`).toLocaleDateString(`${locale}-IN`, { day:'numeric', month:'short', year:'numeric' })
  : t('No expiry')

const statusInfo = (status, t) => ({
  expired: { label:t('Expired'), cls:s.expired },
  expiring: { label:t('Due within 30 days'), cls:s.expiring },
  valid: { label:t('Valid'), cls:s.valid },
  'no-expiry': { label:t('No expiry date'), cls:s.noExpiry },
}[status] || { label:t('Check date'), cls:s.expired })

export default function ComplianceDocuments() {
  const { t } = useI18n()
  const { locale } = useI18n()
  const toast = useToast()
  const fileInput = useRef(null)
  const [form, setForm] = useState(EMPTY_FORM)
  const [file, setFile] = useState(null)
  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState('all')
  const {
    documents, isLoading, error, refetch,
    upload, isUploading, remove, isRemoving, createDownloadUrl, canManage,
  } = useComplianceDocuments()

  const filteredDocuments = useMemo(() => documents.filter(document => {
    const matchesType = typeFilter === 'all' || document.document_type === typeFilter
    const haystack = `${document.title} ${document.authority || ''} ${document.reference_number || ''}`.toLowerCase()
    return matchesType && (!search || haystack.includes(search.toLowerCase()))
  }), [documents, search, typeFilter])

  const counts = useMemo(() => documents.reduce((result, document) => {
    const status = getComplianceExpiry(document.due_date)
    if (status === 'expired') result.expired++
    if (status === 'expiring') result.expiring++
    return result
  }, { expired:0, expiring:0 }), [documents])

  const updateForm = event => setForm(current => ({ ...current, [event.target.name]:event.target.value }))

  const chooseFile = selected => {
    setFile(selected || null)
    if (selected && !form.title) {
      setForm(current => ({ ...current, title:selected.name.replace(/\.[^.]+$/, '') }))
    }
  }

  const submit = async event => {
    event.preventDefault()
    if (!file) { toast(t('Choose a file to upload')); return }
    try {
      await upload({ ...form, file })
      setForm(EMPTY_FORM)
      setFile(null)
      if (fileInput.current) fileInput.current.value = ''
      toast(t('✓ Compliance document uploaded securely'))
    } catch (uploadError) {
      toast(t('Upload failed: {message}', { message: uploadError.message }), 4500)
    }
  }

  const download = async document => {
    const popup = window.open('about:blank', '_blank')
    if (popup) popup.opener = null
    try {
      const url = await createDownloadUrl(document.file_path)
      if (popup) popup.location.href = url
      else {
        const link = window.document.createElement('a')
        link.href = url
        link.target = '_blank'
        link.rel = 'noopener noreferrer'
        link.click()
      }
    } catch (downloadError) {
      popup?.close()
      toast(t('Could not open document: {message}', { message: downloadError.message }), 4500)
    }
  }

  const deleteDocument = async document => {
    if (!window.confirm(t('Delete "{title}" and its stored file?', { title: document.title }))) return
    try {
      await remove(document)
      toast(t('Compliance document deleted'))
    } catch (deleteError) {
      toast(t('Delete failed: {message}', { message: deleteError.message }), 4500)
    }
  }

  if (!canManage) {
    return <div className={s.empty}><div className={s.emptyIcon}>🔒</div><h2>{t("Restricted area")}</h2><p>{t("Only company owners and partners can access compliance documents.")}</p></div>
  }

  const missingSetup = error && (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    /compliance_documents|schema cache/i.test(error.message || '')
  )

  return (
    <div className={s.panel}>
      <header className={s.header}>
        <div>
          <div className={s.eyebrow}>{t("Company records")}</div>
          <h1 className={s.title}>{t("Compliance Documents")}</h1>
          <p className={s.subtitle}>{t("Keep certificates, filings, and renewals together. Files are private and access-controlled.")}</p>
        </div>
        <button className={s.refresh} onClick={() => refetch()} disabled={isLoading} aria-label={t("Refresh documents")}>↻</button>
      </header>

      <div className={s.stats}>
        <div className={s.stat}><strong>{documents.length}</strong><span>{t("Documents")}</span></div>
        <div className={s.stat + (counts.expiring ? ` ${s.statWarn}` : '')}><strong>{counts.expiring}</strong><span>{t("Expiring soon")}</span></div>
        <div className={s.stat + (counts.expired ? ` ${s.statBad}` : '')}><strong>{counts.expired}</strong><span>{t("Expired")}</span></div>
      </div>

      {error && (
        <div className={s.error} role="alert">
          <strong>{missingSetup ? t('Supabase setup required') : t('Could not load compliance documents')}</strong>
          <p>{missingSetup
            ? t('Run supabase/compliance_documents.sql in the Supabase SQL Editor, then refresh this page.')
            : error.message}</p>
        </div>
      )}

      <form className={s.form} onSubmit={submit}>
        <h2>{t("＋ Upload a document")}</h2>
        <div className={s.formGrid}>
          <label>
            <span>{t("Document type *")}</span>
            <select name="document_type" value={form.document_type} onChange={updateForm} required>
              <option value="">{t("Choose type")}</option>
              {DOCUMENT_TYPES.map(type => <option key={type}>{type}</option>)}
            </select>
          </label>
          <label>
            <span>{t("Document title *")}</span>
            <input name="title" value={form.title} onChange={updateForm} maxLength={160} placeholder={t("e.g. GST Registration Certificate")} required />
          </label>
          <label>
            <span>{t("Issuing authority")}</span>
            <input name="authority" value={form.authority} onChange={updateForm} maxLength={160} placeholder={t("Department or authority")} />
          </label>
          <label>
            <span>{t("Reference / certificate number")}</span>
            <input name="reference_number" value={form.reference_number} onChange={updateForm} maxLength={120} />
          </label>
          <label>
            <span>{t("Issue date")}</span>
            <input name="issue_date" type="date" value={form.issue_date} onChange={updateForm} />
          </label>
          <label>
            <span>{t("Renewal / due date")}</span>
            <input name="due_date" type="date" value={form.due_date} onChange={updateForm} />
          </label>
          <label className={s.fullWidth}>
            <span>{t("Notes")}</span>
            <textarea name="notes" value={form.notes} onChange={updateForm} maxLength={1000} rows={2} placeholder={t("Optional notes or reminders")} />
          </label>
        </div>
        <div className={s.fileRow}>
          <label className={s.filePicker}>
            <input
              ref={fileInput}
              type="file"
              accept="application/pdf,image/jpeg,image/png,image/webp"
              onChange={event => chooseFile(event.target.files?.[0])}
            />
            <span>{t("📎 Choose PDF or image")}</span>
          </label>
          <span className={s.fileHint}>{file ? `${file.name} · ${formatSize(file.size)}` : t('PDF, JPG, PNG, or WebP · up to 15 MB')}</span>
          <button className={s.uploadButton} type="submit" disabled={isUploading}>
            {isUploading ? t('Uploading…') : t('Upload securely')}
          </button>
        </div>
      </form>

      <section className={s.documents}>
        <div className={s.listHeader}>
          <h2>{t("Documents")}</h2>
          <span>{filteredDocuments.length}{' '}{t("shown")}</span>
        </div>
        <div className={s.filters}>
          <input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder={t("Search title, authority, reference…")} aria-label={t("Search compliance documents")} />
          <select value={typeFilter} onChange={event => setTypeFilter(event.target.value)} aria-label={t("Filter by document type")}>
            <option value="all">{t("All types")}</option>
            {DOCUMENT_TYPES.map(type => <option key={type}>{type}</option>)}
          </select>
        </div>
        {isLoading ? (
          <div className={s.empty}>{t("Loading documents…")}</div>
        ) : filteredDocuments.length === 0 ? (
          <div className={s.empty}>
            <span>📁</span>
            <strong>{documents.length ? t('No matching documents') : t('No documents uploaded yet')}</strong>
            <p>{t("Upload an official document above to keep a private company copy.")}</p>
          </div>
        ) : (
          <div className={s.list}>
            {filteredDocuments.map(document => {
              const status = statusInfo(getComplianceExpiry(document.due_date), t)
              return (
                <article className={s.document} key={document.id}>
                  <div className={s.documentIcon}>{document.mime_type === 'application/pdf' ? '📄' : '🖼️'}</div>
                  <div className={s.documentBody}>
                    <div className={s.documentTitle}>{document.title}</div>
                    <div className={s.documentMeta}>
                      {document.document_type}
                      {document.authority && ` · ${document.authority}`}
                      {document.reference_number && ` · ${document.reference_number}`}
                    </div>
                    <div className={s.documentMeta}>
                      {document.file_name} · {formatSize(document.file_size)}
                      {document.due_date && ` · ${t('Due {date}', { date: formatDate(document.due_date, locale, t) })}`}
                    </div>
                    {document.notes && <p className={s.notes}>{document.notes}</p>}
                  </div>
                  <div className={s.documentActions}>
                    <span className={`${s.badge} ${status.cls}`}>{status.label}</span>
                    <button className={s.download} onClick={() => download(document)}>{t("Open")}</button>
                    <button className={s.delete} onClick={() => deleteDocument(document)} disabled={isRemoving} aria-label={t('Delete {title}', { title: document.title })}>{t("Delete")}</button>
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </section>
      <p className={s.securityNote}>{t("Secure links expire after one minute. Only owners and partners in this company can view these files.")}</p>
      <span className={s.limitNote}>{t("Maximum file size:")}{' '}{formatSize(COMPLIANCE_FILE_LIMIT)}</span>
    </div>
  )
}
