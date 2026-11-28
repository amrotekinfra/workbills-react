export const compressImage = async (file, maxBytes = 900_000, maxDimension = 1600) => {
  if (!file?.type?.startsWith('image/')) throw new Error('Only image files are supported.')
  if (file.size > 15 * 1024 * 1024) throw new Error('Receipt image must be smaller than 15 MB.')

  if (typeof createImageBitmap !== 'undefined') {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()

    let quality = 0.82
    let blob
    do {
      blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality))
      quality -= 0.12
    } while (blob && blob.size > maxBytes && quality >= 0.46)
    if (!blob) throw new Error('Could not process the receipt image.')
    return {
      blob,
      dataUrl: await blobToDataUrl(blob),
      name: file.name.replace(/\.[^.]+$/, '') + '.jpg',
      type: 'image/jpeg',
    }
  }

  const dataUrl = await blobToDataUrl(file)
  if (dataUrl.length > maxBytes * 1.34) throw new Error('Receipt image is too large after processing.')
  return { blob: file, dataUrl, name: file.name, type: file.type }
}

const blobToDataUrl = blob => new Promise((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(reader.result)
  reader.onerror = () => reject(new Error('Could not read the receipt image.'))
  reader.readAsDataURL(blob)
})
