import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import ReceiptImage from './ReceiptImage'
import { supabase } from '../lib/supabase'

jest.mock('../lib/supabase', () => ({
  supabase: {
    storage: {
      from: jest.fn(),
    },
  },
}))

jest.mock('../hooks/useI18n', () => ({
  useI18n: () => ({ t: s => s }),
}))

describe('ReceiptImage', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  test('resolves signed storage fallback when initial public URL fails and shows Retry if unavailable', async () => {
    const createSignedUrl = jest.fn().mockResolvedValue({
      data: { signedUrl: 'https://proj.supabase.co/storage/v1/object/sign/receipts/c1/u1/r1.jpg?token=1' },
    })
    supabase.storage.from.mockReturnValue({ createSignedUrl, download: jest.fn() })

    render(
      <ReceiptImage
        src="https://proj.supabase.co/storage/v1/object/public/receipts/c1/u1/r1.jpg"
        alt="Receipt preview"
      />
    )

    const img = screen.getByRole('img', { name: 'Receipt preview' })
    fireEvent.error(img)

    await waitFor(() =>
      expect(screen.getByRole('img', { name: 'Receipt preview' })).toHaveAttribute(
        'src',
        'https://proj.supabase.co/storage/v1/object/sign/receipts/c1/u1/r1.jpg?token=1'
      )
    )

    fireEvent.error(screen.getByRole('img', { name: 'Receipt preview' }))
    expect(await screen.findByText(/Could not load receipt photo/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Retry/i })).toBeInTheDocument()
  })
})
