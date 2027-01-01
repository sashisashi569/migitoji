// セルフホスト専用。接続先と鍵は起動時に固定し、ブラウザから受け取らない。
export function translationHandler(host, env, request = fetch) {
  const { MIGITOJI_API_BASE: base, MIGITOJI_MODEL: model, MIGITOJI_API_KEY: key } = env
  if (!base && !model) return null
  if (host !== '127.0.0.1' || !base || !model?.trim())
    throw new Error('翻訳には HOST=127.0.0.1、MIGITOJI_API_BASE、MIGITOJI_MODEL が必要です。')

  const url = URL.canParse(base) ? new URL(base) : null
  const local = url?.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (!url || (!local && url.protocol !== 'https:') || url.username || url.password || url.search || url.hash)
    throw new Error('API のベース URL を確認してください。HTTP はローカルのみ利用できます。')
  url.pathname = url.pathname.replace(/\/+$/, '') + '/chat/completions'
  const destination = url.href + ' · ' + model

  return async (req, res) => {
    const reply = (status, body = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify(body))
    }
    const expected = '127.0.0.1:' + req.socket.localPort
    if (req.headers.host !== expected) return reply(403)
    if (req.method === 'GET') return reply(200, { destination })
    if (req.method !== 'POST') return reply(405)
    if (req.headers.origin !== 'http://' + expected || req.headers['content-type'] !== 'application/json')
      return reply(403)

    const controller = new AbortController()
    res.once('close', () => controller.abort())
    try {
      let data = ''
      req.setEncoding('utf8')
      for await (const chunk of req) data += chunk
      let payload
      try { payload = JSON.parse(data) } catch { return reply(400) }
      const { text, language, destination: shown } = payload ?? {}
      if (shown !== destination) return reply(409)
      if (typeof text !== 'string' || !text.trim() || typeof language !== 'string' || !language.trim())
        return reply(400)

      if (controller.signal.aborted) return
      const headers = { 'Content-Type': 'application/json' }
      if (key) headers.Authorization = 'Bearer ' + key
      const response = await request(url, {
        method: 'POST', headers, redirect: 'error',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]),
        body: JSON.stringify({ model, stream: false, messages: [
          { role: 'system', content: 'Translate the passage into ' + language + '. Return only the translation.' },
          { role: 'user', content: text },
        ] }),
      })
      if (!response.ok) {
        await response.body?.cancel()
        return reply(502)
      }
      const choice = (await response.json()).choices?.[0]
      const translation = choice?.message?.content
      if (choice?.finish_reason !== 'stop' || typeof translation !== 'string' || !translation.trim())
        return reply(502)
      reply(200, { translation })
    } catch {
      // 本文や接続先が返したエラーをログ・レスポンスに載せない。
      if (!res.destroyed) reply(502)
    }
  }
}
