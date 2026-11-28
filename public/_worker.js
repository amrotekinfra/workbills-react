export default {
  async fetch(request, env) {
    const url = new URL(request.url)

    if (url.pathname === '/api/ai' && request.method === 'POST') {
      if (!env.ANTHROPIC_API_KEY) {
        return json({ error: 'AI provider is not configured. Add ANTHROPIC_API_KEY in Cloudflare.' }, 503)
      }

      let payload
      try {
        payload = await request.json()
      } catch {
        return json({ error: 'Invalid AI request.' }, 400)
      }

      if (!Array.isArray(payload.messages) || payload.messages.length === 0) {
        return json({ error: 'A message is required.' }, 400)
      }

      const messages = payload.messages
        .slice(-12)
        .filter(message => ['user', 'assistant'].includes(message.role) && typeof message.content === 'string')
        .map(message => ({ role: message.role, content: message.content.slice(0, 12000) }))

      if (!messages.length) return json({ error: 'A valid message is required.' }, 400)

      const upstream = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': env.ANTHROPIC_API_KEY,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: env.AI_MODEL || 'claude-sonnet-4-20250514',
          max_tokens: Math.min(Math.max(Number(payload.maxTokens) || 1000, 64), 2000),
          temperature: Math.min(Math.max(Number(payload.temperature) || 0.2, 0), 1),
          system: typeof payload.system === 'string' ? payload.system.slice(0, 60000) : '',
          messages,
        }),
      })

      const data = await upstream.json().catch(() => ({}))
      if (!upstream.ok) {
        return json({ error: data.error?.message || 'AI provider request failed.' }, upstream.status)
      }
      const text = data.content?.find(block => block.type === 'text')?.text || ''
      return json({ text })
    }

    if (url.pathname === '/api/ai') {
      return json({ error: 'Method not allowed.' }, 405)
    }

    // Try to serve the file directly from static assets
    try {
      const asset = await env.ASSETS.fetch(request)
      if (asset.status !== 404) return asset
    } catch (error) {
      console.warn('[Worker] Asset lookup failed:', error?.message || 'unknown error')
    }

    // For any path not found, serve index.html (SPA fallback)
    const indexRequest = new Request(new URL('/index.html', url.origin), request)
    return env.ASSETS.fetch(indexRequest)
  }
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  })
}
