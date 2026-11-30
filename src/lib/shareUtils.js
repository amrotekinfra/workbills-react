export const downloadHtmlFile = (html, filename) => {
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

export const shareHtmlDocument = async ({ title, text, html, filename }) => {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof File !== 'undefined') {
    const file = new File([html], filename, { type: 'text/html' })
    if (!navigator.canShare || navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ title, text, files: [file] })
        return 'shared'
      } catch (error) {
        if (error?.name === 'AbortError') return 'cancelled'
      }
    }
  }
  downloadHtmlFile(html, filename)
  return 'downloaded'
}

export const printHtmlDocument = html => {
  if (typeof window === 'undefined') return false
  const popup = window.open('', '_blank')
  if (popup) {
    popup.document.open()
    popup.document.write(html)
    popup.document.close()
    popup.focus()
    setTimeout(() => {
      try { popup.print() } catch { /* ignore print errors */ }
    }, 250)
    return true
  }
  return false
}

export const shareWhatsAppText = async (text, { title = 'WorkBills' } = {}) => {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text })
      return 'shared'
    } catch (error) {
      if (error?.name === 'AbortError') return 'cancelled'
    }
  }
  if (typeof window !== 'undefined') {
    const url = `https://wa.me/?text=${encodeURIComponent(text)}`
    const opened = window.open(url, '_blank', 'noopener,noreferrer')
    if (opened) return 'whatsapp'
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return 'copied'
    } catch {
      // ignore
    }
  }
  return 'unavailable'
}
