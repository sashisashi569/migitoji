// 書籍の iframe を書き換えず、選択した箇所（未選択なら表示範囲）を本文だけ取り出す。
export function passageText(view) {
  const range = view?.lastLocation?.range
  if (!range) return ''
  const selection = range.startContainer.ownerDocument.defaultView?.getSelection()
  if (selection && !selection.isCollapsed) return selection.toString()
  const fragment = range.cloneContents()
  fragment.querySelectorAll('script, style, rt, rp, [hidden]').forEach(node => node.remove())
  return fragment.textContent
}

export async function openPassage(view) {
  const dialog = document.querySelector('#passage')
  if (dialog.open) return
  const source = dialog.querySelector('.passage-source')
  const form = dialog.querySelector('form')
  const target = form.elements.language
  const result = dialog.querySelector('.passage-result')
  const submit = form.querySelector('button')
  const text = passageText(view)
  const controller = new AbortController()
  const { signal } = controller
  source.textContent = text.trim() ? text : 'このページから本文を取得できません。'
  dialog.addEventListener('close', () => {
    controller.abort()
    source.textContent = result.textContent = ''
    form.hidden = true
  }, { once: true })
  dialog.showModal()
  dialog.scrollTop = 0

  // 静的配信ではブラウザの選択範囲翻訳を使う。本文を自動送信しない。
  if (!text.trim() || location.hostname !== '127.0.0.1') return
  const path = '/api/translation'
  let destination
  try {
    const response = await fetch(path, { signal, redirect: 'error' })
    if (!response.ok) return
    destination = (await response.json()).destination
  } catch {
    return // 通常の静的サーバーでは翻訳 API がない。
  }
  if (!destination || signal.aborted) return
  form.querySelector('.destination').textContent = destination
  form.hidden = false
  submit.disabled = target.disabled = false
  form.addEventListener('submit', async event => {
    event.preventDefault()
    if (submit.disabled) return
    submit.disabled = target.disabled = true
    result.textContent = '翻訳中…'
    try {
      const response = await fetch(path, {
        method: 'POST', signal, redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, language: target.value, destination }),
      })
      if (signal.aborted) return
      if (response.status === 409) {
        result.textContent = '送信先が変わりました。閉じてからもう一度確認してください。'
        form.hidden = true
        return
      }
      if (!response.ok) throw new Error()
      const { translation } = await response.json()
      if (!signal.aborted) result.textContent = translation
    } catch {
      if (!signal.aborted) result.textContent = '翻訳できませんでした。再送前に接続先と利用状況を確認してください。'
    } finally {
      if (!signal.aborted) submit.disabled = target.disabled = false
    }
  }, { signal })
}
