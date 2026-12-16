import { extractReceiptStoragePath, resolveReceiptPhotoFallback } from './receiptPhoto'

describe('receiptPhoto', () => {
  test('extracts storage path from Supabase receipt URLs', () => {
    expect(extractReceiptStoragePath('https://proj.supabase.co/storage/v1/object/public/receipts/c1/u1/abc%201.jpg?t=1'))
      .toBe('c1/u1/abc 1.jpg')
    expect(extractReceiptStoragePath('https://proj.supabase.co/storage/v1/object/sign/receipts/c1/u1/abc.png?token=xyz'))
      .toBe('c1/u1/abc.png')
    expect(extractReceiptStoragePath('data:image/jpeg;base64,AQID')).toBeNull()
    expect(extractReceiptStoragePath('https://example.com/other.jpg')).toBeNull()
  })

  test('falls back to signed URL or authenticated download when public receipt URL fails', async () => {
    const createSignedUrl = jest.fn().mockResolvedValue({
      data: { signedUrl: 'https://proj.supabase.co/storage/v1/object/sign/receipts/c1/u1/r1.jpg?token=sig' },
    })
    const download = jest.fn()
    const client = { storage: { from: jest.fn(() => ({ createSignedUrl, download })) } }

    const signedResult = await resolveReceiptPhotoFallback(
      'https://proj.supabase.co/storage/v1/object/public/receipts/c1/u1/r1.jpg',
      client,
    )
    expect(signedResult).toEqual({
      url: 'https://proj.supabase.co/storage/v1/object/sign/receipts/c1/u1/r1.jpg?token=sig',
      revoke: false,
    })

    createSignedUrl.mockRejectedValueOnce(new Error('No signed URL'))
    const blob = new Blob(['img'], { type: '' })
    download.mockResolvedValueOnce({ data: blob })
    global.URL.createObjectURL = jest.fn(() => 'blob:receipt-fallback')

    const blobResult = await resolveReceiptPhotoFallback(
      'https://proj.supabase.co/storage/v1/object/public/receipts/c1/u1/r1.jpg',
      client,
    )
    expect(blobResult).toEqual({ url: 'blob:receipt-fallback', revoke: true })
  })
})
