import { supabase } from './supabase'

export async function askAI({ system, messages, maxTokens = 1000, temperature = 0.2, imageDataUrl = null }) {
  const { data: { session }, error } = await supabase.auth.getSession()
  if (error) throw new Error('Could not verify your sign-in. Please sign in again.')
  if (!session?.access_token) throw new Error('Sign in to use AI features.')

  const response = await fetch('/api/ai', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.access_token}`,
    },
    body: JSON.stringify({
      system,
      messages,
      maxTokens,
      temperature,
      ...(imageDataUrl ? { imageDataUrl } : {}),
    }),
  })

  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(data.error || `AI request failed (${response.status})`)
  }
  return data.text || ''
}
