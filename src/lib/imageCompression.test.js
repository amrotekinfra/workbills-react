import { compressImage } from './imageCompression'

describe('compressImage', () => {
  it('rejects non-image files', async () => {
    await expect(compressImage(new File(['text'], 'note.txt', { type: 'text/plain' })))
      .rejects.toThrow('Only image files are supported.')
  })

  it('rejects images larger than 15 MB', async () => {
    const largeImage = new File([new Uint8Array(15 * 1024 * 1024 + 1)], 'large.jpg', { type: 'image/jpeg' })
    await expect(compressImage(largeImage)).rejects.toThrow('smaller than 15 MB')
  })
})
