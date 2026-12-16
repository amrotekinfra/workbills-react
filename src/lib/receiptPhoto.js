export const extractReceiptStoragePath = url => {
  if (!url || typeof url !== 'string') return null
  if (url.startsWith('data:') || url.startsWith('blob:')) return null
  const match = url.match(/\/storage\/v1\/object\/(?:public|sign|authenticated)\/receipts\/([^?]+)/i)
  if (!match?.[1]) return null
  try {
    return decodeURIComponent(match[1])
  } catch {
    return match[1]
  }
}

export const resolveReceiptPhotoFallback = async (url, supabaseClient) => {
  const path = extractReceiptStoragePath(url)
  if (!path || !supabaseClient?.storage) return null
  const bucket = supabaseClient.storage.from('receipts')

  try {
    const { data: signedData } = await bucket.createSignedUrl(path, 3600)
    if (signedData?.signedUrl && signedData.signedUrl !== url) {
      return { url: signedData.signedUrl, revoke: false }
    }
  } catch {
    // Fall through to authenticated blob download
  }

  try {
    const { data: blob } = await bucket.download(path)
    if (blob && typeof URL !== 'undefined' && URL.createObjectURL) {
      const typedBlob = blob.type?.startsWith('image/')
        ? blob
        : new Blob([blob], { type: 'image/jpeg' })
      return { url: URL.createObjectURL(typedBlob), revoke: true }
    }
  } catch {
    // Ignore storage download error
  }

  return null
}
