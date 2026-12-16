import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { resolveReceiptPhotoFallback } from '../lib/receiptPhoto'
import { useI18n } from '../hooks/useI18n'

export default function ReceiptImage({ src, alt, className, style, onClick }) {
  const { t } = useI18n()
  const [displaySrc, setDisplaySrc] = useState(src || '')
  const [status, setStatus] = useState(src ? 'loading' : 'error')
  const [fallbackTried, setFallbackTried] = useState(false)
  const blobUrlRef = useRef(null)

  const revokeBlob = () => {
    if (blobUrlRef.current && typeof URL !== 'undefined' && URL.revokeObjectURL) {
      URL.revokeObjectURL(blobUrlRef.current)
      blobUrlRef.current = null
    }
  }

  useEffect(() => {
    revokeBlob()
    setDisplaySrc(src || '')
    setFallbackTried(false)
    setStatus(src ? 'loading' : 'error')
    return revokeBlob
  }, [src])

  const handleError = async () => {
    if (!fallbackTried && src) {
      setFallbackTried(true)
      const resolved = await resolveReceiptPhotoFallback(src, supabase)
      if (resolved?.url) {
        if (resolved.revoke) blobUrlRef.current = resolved.url
        setDisplaySrc(resolved.url)
        setStatus('loading')
        return
      }
    }
    setStatus('error')
  }

  const handleRetry = () => {
    revokeBlob()
    setFallbackTried(false)
    setStatus('loading')
    const sep = src?.includes('?') ? '&' : '?'
    setDisplaySrc(src && !src.startsWith('data:') && !src.startsWith('blob:') ? `${src}${sep}_r=${Date.now()}` : src || '')
  }

  if (status === 'error') {
    return (
      <div
        style={{
          display: 'grid',
          gap: 8,
          justifyItems: 'center',
          padding: 16,
          borderRadius: 10,
          border: '1px dashed var(--border-2)',
          background: 'var(--surface-3)',
          color: 'var(--txt3)',
          fontSize: 13,
          textAlign: 'center',
          ...style,
        }}
      >
        <span>🖼️ {t('Could not load receipt photo')}</span>
        {src && (
          <button
            type="button"
            className="btn-ghost"
            style={{ width: 'auto', minHeight: 34, padding: '4px 12px', fontSize: 12 }}
            onClick={e => { e.stopPropagation(); handleRetry() }}
          >
            ↻ {t('Retry')}
          </button>
        )}
      </div>
    )
  }

  return (
    <img
      src={displaySrc}
      alt={alt}
      className={className}
      style={style}
      onClick={onClick}
      onLoad={() => setStatus('loaded')}
      onError={handleError}
    />
  )
}
