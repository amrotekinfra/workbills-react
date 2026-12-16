/** @jest-environment node */
import worker from '../../public/_worker.js'

const makeEnv = () => ({
  ANTHROPIC_API_KEY: 'test-provider-key',
  SUPABASE_URL: 'https://project.supabase.co',
  SUPABASE_ANON_KEY: 'test-anon-key',
  AI_RATE_LIMITER: { limit: jest.fn().mockResolvedValue({ success: true }) },
})

const makeRequest = (body, headers = {}) => new Request('https://workbills.example/api/ai', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify(body),
})

describe('/api/ai worker protection', () => {
  afterEach(() => jest.restoreAllMocks())

  it('rejects unauthenticated callers before contacting providers', async () => {
    const fetchMock = jest.spyOn(global, 'fetch')
    const response = await worker.fetch(makeRequest({ messages: [{ role: 'user', content: 'hello' }] }), makeEnv())

    expect(response.status).toBe(401)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('verifies the Supabase session and rate-limits by user id', async () => {
    const env = makeEnv()
    env.AI_RATE_LIMITER.limit.mockResolvedValue({ success: false })
    jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ id: 'user-123' }), { status: 200 }),
    )

    const response = await worker.fetch(
      makeRequest({ messages: [{ role: 'user', content: 'hello' }] }, { Authorization: 'Bearer session-token' }),
      env,
    )

    expect(response.status).toBe(429)
    expect(env.AI_RATE_LIMITER.limit).toHaveBeenCalledWith({ key: 'user-123' })
  })

  it('forwards only authenticated, bounded requests to Anthropic', async () => {
    const env = makeEnv()
    const fetchMock = jest.spyOn(global, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'user-456' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        content: [{ type: 'text', text: 'Analysis ready' }],
      }), { status: 200 }))

    const response = await worker.fetch(
      makeRequest({
        system: 'Analyze only the supplied company data.',
        maxTokens: 5000,
        messages: [{ role: 'user', content: 'Summarize spending' }],
      }, { Authorization: 'Bearer valid-token' }),
      env,
    )

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ text: 'Analysis ready' })
    const providerRequest = fetchMock.mock.calls[1][1]
    expect(providerRequest.headers['x-api-key']).toBe('test-provider-key')
    expect(JSON.parse(providerRequest.body).max_tokens).toBe(1200)
  })

  it('rejects oversized payloads before calling the AI provider', async () => {
    const env = makeEnv()
    jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ id: 'user-789' }), { status: 200 }),
    )
    const body = JSON.stringify({ messages: [{ role: 'user', content: 'x'.repeat(81_000) }] })
    const request = new Request('https://workbills.example/api/ai', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-token',
      },
      body,
    })

    const response = await worker.fetch(request, env)

    expect(response.status).toBe(413)
  })

  it('returns 404 for missing static assets instead of SPA index.html fallback', async () => {
    const fetchAssets = jest.fn().mockResolvedValue(new Response('Not found', { status: 404 }))
    const env = { ...makeEnv(), ASSETS: { fetch: fetchAssets } }

    const response = await worker.fetch(new Request('https://workbills.example/assets/old-chunk.js'), env)

    expect(response.status).toBe(404)
    expect(fetchAssets).toHaveBeenCalledTimes(1)
  })

  it('forwards valid base64 receipt imageDataUrl to Anthropic content blocks', async () => {
    const env = makeEnv()
    const fetchMock = jest.spyOn(global, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'user-ocr' }), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ content: [{ text: '{"amount":1250}' }] }), { status: 200 }),
      )

    const request = new Request('https://workbills.example/api/ai', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-token',
      },
      body: JSON.stringify({
        imageDataUrl: 'data:image/jpeg;base64,AQID',
        messages: [{ role: 'user', content: 'Extract bill fields' }],
      }),
    })

    const response = await worker.fetch(request, env)
    expect(response.status).toBe(200)
    const sentBody = JSON.parse(fetchMock.mock.calls[1][1].body)
    expect(Array.isArray(sentBody.messages[0].content)).toBe(true)
    expect(sentBody.messages[0].content[0]).toEqual({
      type: 'image',
      source: { type: 'base64', media_type: 'image/jpeg', data: 'AQID' },
    })
  })

  it('rejects invalid imageDataUrl formats with 400', async () => {
    const env = makeEnv()
    jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ id: 'user-ocr' }), { status: 200 }),
    )

    const request = new Request('https://workbills.example/api/ai', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-token',
      },
      body: JSON.stringify({
        imageDataUrl: 'data:text/plain;base64,AA==',
        messages: [{ role: 'user', content: 'Extract bill fields' }],
      }),
    })

    const response = await worker.fetch(request, env)
    expect(response.status).toBe(400)
  })

  it('serves sw.js and SPA HTML with no-cache headers so PWA updates arrive promptly', async () => {
    const fetchAssets = jest.fn()
      .mockResolvedValueOnce(new Response('/* sw */', { status: 200 }))
      .mockResolvedValueOnce(new Response('Not found', { status: 404 }))
      .mockResolvedValueOnce(new Response('<html></html>', { status: 200 }))
    const env = { ...makeEnv(), ASSETS: { fetch: fetchAssets } }

    const swRes = await worker.fetch(new Request('https://workbills.example/sw.js'), env)
    expect(swRes.status).toBe(200)
    expect(swRes.headers.get('Cache-Control')).toContain('no-cache')

    const appRes = await worker.fetch(new Request('https://workbills.example/app'), env)
    expect(appRes.status).toBe(200)
    expect(appRes.headers.get('Cache-Control')).toContain('no-cache')
  })
})
