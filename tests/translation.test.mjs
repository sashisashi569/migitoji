import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { translationHandler } from '../scripts/translation.mjs'

const host = '127.0.0.1'
const settings = { MIGITOJI_API_BASE: 'http://127.0.0.1:1234/v1/', MIGITOJI_MODEL: 'local' }
const passage = { text: '  第一章\n涼しい夜 🌙  ', language: 'English' }

async function start(t, env, request) {
  const server = createServer(translationHandler(host, env, request)).listen(0, host)
  t.after(() => server.close())
  await once(server, 'listening')
  const origin = 'http://' + host + ':' + server.address().port
  const url = origin + '/api/translation'
  const { destination } = await (await fetch(url)).json()
  const post = (data = {}, from = origin) => fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: from },
    body: JSON.stringify({ destination, ...passage, ...data }),
  })
  return { destination, post }
}

test('通常の配信では無効。公開アドレスでの有効化と外部への平文送信を拒否', () => {
  assert.equal(translationHandler(host, {}), null)
  assert.throws(() => translationHandler('0.0.0.0', settings))
  assert.throws(() => translationHandler(host, { ...settings, MIGITOJI_API_BASE: 'http://example.org/v1' }))
  assert.throws(() => translationHandler(host, { ...settings, MIGITOJI_MODEL: '' }))
})

test('ローカルの鍵なし翻訳。本文を保ち、訳文だけを返す', async t => {
  let sent
  const { destination, post } = await start(t, settings, async (url, init) => {
    sent = { url: url.href, ...init }
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'A cool evening', reasoning_content: 'omit' } }] })
  })
  assert.equal(destination, 'http://127.0.0.1:1234/v1/chat/completions · local')
  assert.deepEqual(await (await post()).json(), { translation: 'A cool evening' })
  assert.equal(sent.url, 'http://127.0.0.1:1234/v1/chat/completions')
  assert.equal(sent.headers.Authorization, undefined)
  assert.equal(sent.redirect, 'error')
  const { model, messages, stream } = JSON.parse(sent.body)
  assert.equal(model, 'local')
  assert.equal(stream, false)
  assert.match(messages[0].content, /English/)
  assert.deepEqual(messages[1], { role: 'user', content: passage.text })
})

test('確認後の送信先変更や別サイトからの送信では呼び出さない', async t => {
  let calls = 0
  const { post } = await start(t, settings, () => { calls++ })
  assert.equal((await post({ destination: 'old' })).status, 409)
  assert.equal((await post({}, 'https://example.org')).status, 403)
  assert.equal((await post({ text: ' ' })).status, 400)
  assert.equal(calls, 0)
})

test('失敗や途中で切れた訳文を返さず、再送しない', async t => {
  const env = { MIGITOJI_API_BASE: 'https://example.org/team/v1', MIGITOJI_MODEL: 'model', MIGITOJI_API_KEY: 'test-only' }
  let calls = 0
  let last
  const { destination, post } = await start(t, env, async (url, init) => {
    last = init
    if (++calls === 1) return new Response('private', { status: 429 })
    if (calls === 2) throw new Error('private')
    return Response.json({ choices: [{ finish_reason: 'length', message: { content: 'partial' } }] })
  })
  assert.equal(destination, 'https://example.org/team/v1/chat/completions · model')
  for (let n = 1; n <= 3; n++) {
    const response = await post()
    assert.equal(last.headers.Authorization, 'Bearer test-only')
    assert.equal(response.status, 502)
    assert.deepEqual(await response.json(), {})
    assert.equal(calls, n)
  }
})
