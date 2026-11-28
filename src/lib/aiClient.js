export async function askAI({ system, messages, maxTokens = 1000, temperature = 0.2 }) {
  const response = await fetch('/api/ai', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      system,
      messages,
      maxTokens,
      temperature,
    }),
  })

  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(data.error || `AI request failed (${response.status})`)
  }
  return data.text || ''
}
