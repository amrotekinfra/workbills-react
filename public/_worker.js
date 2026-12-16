const NO_CACHE_PATHS = new Set(['/', '/index.html', '/sw.js', '/registerSW.js', '/manifest.webmanifest'])

function withNoCache(response) {
  const headers = new Headers(response.headers)
  headers.set('Cache-Control', 'no-cache, no-store, must-revalidate')
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)

    if (url.pathname === '/api/ai' && request.method === 'POST') {
      const authHeader = request.headers.get('Authorization') || ''
      const tokenMatch = authHeader.match(/^Bearer\s+([^\s]+)$/i)
      if (!tokenMatch) return json({ error: 'Sign in to use AI features.' }, 401)

      const supabaseUrl = env.SUPABASE_URL || env.VITE_SUPABASE_URL
      const supabaseAnonKey = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY
      if (!supabaseUrl || !supabaseAnonKey) {
        return json({ error: 'AI authentication is not configured.' }, 503)
      }

      let authResponse
      try {
        authResponse = await fetch(`${supabaseUrl.replace(/\/+$/, '')}/auth/v1/user`, {
          headers: {
            apikey: supabaseAnonKey,
            Authorization: `Bearer ${tokenMatch[1]}`,
          },
        })
      } catch {
        return json({ error: 'Could not verify your session. Try again shortly.' }, 503)
      }
      if (!authResponse.ok) return json({ error: 'Your session is invalid or expired. Sign in again.' }, 401)

      const user = await authResponse.json().catch(() => null)
      if (!user?.id) return json({ error: 'Your session could not be verified.' }, 401)

      if (!env.AI_RATE_LIMITER) {
        return json({ error: 'AI request limits are not configured.' }, 503)
      }
      let rateLimit
      try {
        rateLimit = await env.AI_RATE_LIMITER.limit({ key: user.id })
      } catch {
        return json({ error: 'AI request limits are temporarily unavailable.' }, 503)
      }
      if (!rateLimit.success) {
        return json(
          { error: 'AI request limit reached. Please wait a minute and try again.' },
          429,
          { 'Retry-After': '60' },
        )
      }

      if (!env.ANTHROPIC_API_KEY) {
        return json({ error: 'AI provider is not configured. Add ANTHROPIC_API_KEY in Cloudflare.' }, 503)
      }

      const contentType = request.headers.get('Content-Type') || ''
      if (!contentType.toLowerCase().includes('application/json')) {
        return json({ error: 'Content-Type must be application/json.' }, 415)
      }

      let payload
      const bodyResult = await readBodyLimited(request, 1_400_000)
      if (bodyResult.tooLarge) return json({ error: 'AI request is too large.' }, 413)
      if (bodyResult.error) return json({ error: 'Invalid AI request.' }, 400)
      try {
        payload = JSON.parse(bodyResult.text)
      } catch {
        return json({ error: 'Invalid AI request.' }, 400)
      }

      if (!payload || !Array.isArray(payload.messages) || payload.messages.length === 0) {
        return json({ error: 'A message is required.' }, 400)
      }

      if (!payload.imageDataUrl && bodyResult.text.length > 80_000) {
        return json({ error: 'AI request is too large.' }, 413)
      }

      let imageBlock = null
      if (payload.imageDataUrl !== undefined && payload.imageDataUrl !== null) {
        if (typeof payload.imageDataUrl !== 'string') {
          return json({ error: 'Invalid receipt image format.' }, 400)
        }
        const imgMatch = payload.imageDataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/i)
        if (!imgMatch || imgMatch[2].length > 1_300_000) {
          return json({ error: 'Receipt image must be a valid JPEG, PNG, or WebP under 1 MB.' }, 400)
        }
        imageBlock = {
          type: 'image',
          source: {
            type: 'base64',
            media_type: imgMatch[1].toLowerCase(),
            data: imgMatch[2],
          },
        }
      }

      const messages = payload.messages
        .slice(-12)
        .filter(message => message && ['user', 'assistant'].includes(message.role) && typeof message.content === 'string')
        .map(message => ({ role: message.role, content: message.content.slice(0, 6000) }))

      if (!messages.length) return json({ error: 'A valid message is required.' }, 400)
      if (imageBlock) {
        const lastIdx = messages.length - 1
        messages[lastIdx] = {
          role: messages[lastIdx].role,
          content: [imageBlock, { type: 'text', text: messages[lastIdx].content }],
        }
      }

      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), 30_000)
      let upstream
      try {
        upstream = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': env.ANTHROPIC_API_KEY,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify({
            model: env.AI_MODEL || 'claude-sonnet-4-20250514',
            max_tokens: Math.min(Math.max(Number(payload.maxTokens) || 1000, 64), 1200),
            temperature: Math.min(Math.max(Number(payload.temperature) || 0.2, 0), 1),
            system: typeof payload.system === 'string' ? payload.system.slice(0, 30000) : '',
            messages,
          }),
        })
      } catch {
        return json({ error: 'The AI service could not be reached. Please try again.' }, 502)
      } finally {
        clearTimeout(timeout)
      }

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
      if (asset.status !== 404) {
        return NO_CACHE_PATHS.has(url.pathname) ? withNoCache(asset) : asset
      }
    } catch (error) {
      console.warn('[Worker] Asset lookup failed:', error?.message || 'unknown error')
    }

    if (url.pathname.startsWith('/assets/') || /\.(?:js|css|map|png|svg|ico|woff2|webmanifest)$/i.test(url.pathname)) {
      return new Response('Not found', { status: 404 })
    }

    // For any path not found, serve index.html (SPA fallback)
    const indexRequest = new Request(new URL('/index.html', url.origin), request)
    return withNoCache(await env.ASSETS.fetch(indexRequest))
  }
}

async function readBodyLimited(request, maxBytes) {
  const declaredLength = Number(request.headers.get('Content-Length'))
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) return { tooLarge: true }
  if (!request.body) return { error: true }

  const reader = request.body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  let bytes = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > maxBytes) {
        await reader.cancel()
        return { tooLarge: true }
      }
      text += decoder.decode(value, { stream: true })
    }
    text += decoder.decode()
    return { text }
  } catch {
    return { error: true }
  }
}

function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  })
}
