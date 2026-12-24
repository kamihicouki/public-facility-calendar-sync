// executeScript で元タブに渡すため、外部変数を参照しない。
export function inspectSite(command, doc = document) {
  if (doc === globalThis.document && !doc.URL.startsWith('https://shisetsu-yoyaku.jp/ajisai/'))
    return { error: 'あじさいネットの元タブを確認してください。' }
  const body = doc.body.innerText.normalize('NFKC')
  const error = message => ({ error: message })
  const form = doc.querySelector('form[name="yoyaku.RiyoshaYoyakuList.Form"]')
  const paused = body.includes('現在、一時停止中です。')
  const menu = doc.querySelector('a[onclick*="YoyakuQuery"]')
  const back = doc.querySelector('a[onclick*="BackToMenu"]')
  if (!form && !paused && !menu && !back) {
    if (/メンテナンス中|ただいま.*メンテナンス/.test(body)) return error('メンテナンス中です。終了後に再実行してください。')
    if (doc.querySelector('input[type=password]') || /ログイン|タイムアウト/.test(body))
      return error('本人があじさいネットにログインしてからやり直してください。')
    return error('予約照会の入口が見つかりません。処理選択画面に戻ってください。')
  }
  const ym = form?.querySelector('[name=riyoShinseiYM]')
  const size = form?.querySelector('[name=reqDisplayInfoNum]')
  const order = form?.querySelector('[name=reqDisplayInfoOrder]')
  const next = form?.querySelector('a[onclick*="NextPage"]')
  if (command) {
    let link
    if (command.action === 'continue' && paused)
      link = doc.querySelector('form[name="menu.PauseRiyoshaInfo.Form"] a[onclick*="Continue"]')
    if (command.action === 'menu' && !form) link = menu
    if (command.action === 'back' && !form) link = back
    if (command.action === 'show' && ym && size && order) {
      ym.value = command.month
      size.value = '50'
      order.value = '2'
      if (ym.value !== command.month || size.value !== '50' || order.value !== '2')
        return error('指定した月または表示条件を選択できません。')
      link = form.querySelector('a[onclick*="Setup"]')
    }
    if (command.action === 'next') link = next
    if (!link) return error('画面が変わったか、必要なボタンがありません。')
    link.click()
    return { clicked: true }
  }
  if (paused) return { kind: 'continue' }
  if (!form) return { kind: menu ? 'menu' : 'back' }
  if (!ym || !size || !order) return error('予約一覧の検索条件を確認できません。')
  const table = doc.querySelector('table[summary="予約一覧検索結果"]')
  const compact = body.replace(/\s/g, '')
  const totals = compact.match(/利用件数:(\d+)件取消件数:(\d+)件/)
  const range = table?.rows[0]?.innerText.normalize('NFKC').replace(/\s/g,'').match(/(\d+)件中(\d+)[~〜](\d+)件を表示/)
  const rows = []
  for (const tr of table?.rows || []) {
    const cells = Array.from(tr.cells, c => c.innerText.trim())
    if (cells.length !== 5 || cells[0].startsWith('利用日')) continue
    const key = tr.getAttribute('onclick')?.match(/'selectedYoyakuUniqKey',\s*'Enter',\s*'([^']+)'/)?.[1]
    rows.push({ key, date: cells[0].split('\n')[0], place: cells[1], time: cells[2], genre: cells[3] })
  }
  return {
    source: body.match(/利用者名:\s*([^\r\n\t]+)/)?.[1].trim() || '',
    kind: 'list', months: Array.from(ym.options, o => o.value), month: ym.value,
    size: size.value, order: order.value, next: !!next, rows,
    counts: totals?.slice(1).map(Number), range: range?.slice(1).map(Number)
  }
}

export function sourceTab(tabId) {
  let documentId
  return async command => {
    const run = async (cmd, id) => {
      const target = id ? { tabId, documentIds: [id] } : { tabId }
      const [reply] = await chrome.scripting.executeScript({ target, func: inspectSite, args: [cmd] })
      if (reply?.result?.error) throw Error(reply.result.error)
      return reply
    }
    if (command) {
      const result = await run(command, documentId)
      if (!result?.result?.clicked) throw Error('画面の操作に失敗しました。')
      const until = Date.now() + 30000
      while (Date.now() < until) {
        await new Promise(resolve => setTimeout(resolve, 250))
        const tab = await chrome.tabs.get(tabId)
        if (tab.status !== 'complete') continue
        const [probe] = await chrome.scripting.executeScript({
          target: { tabId }, func: () => location.href.startsWith('https://shisetsu-yoyaku.jp/ajisai/')
        })
        if (!probe?.result) throw Error('あじさいネットの画面を開いてください。')
        if (probe.documentId !== documentId) {
          documentId = probe.documentId
          return (await run(null, documentId)).result
        }
      }
      throw Error('画面遷移がタイムアウトしました。元タブの確認ダイアログや通信状態を確認してください。')
    }
    const reply = await run(null)
    documentId = reply.documentId
    return reply.result
  }
}

export async function openList(step) {
  let page = await step()
  const paused = page.kind === 'continue'
  if (paused) page = await step({ action: 'continue' })
  if (page.kind === 'back') page = await step({ action: 'back' })
  if (page.kind === 'menu') page = await step({ action: 'menu' })
  if (page.kind !== 'list' || !page.months.length || page.months.some(m => !/^\d{4}(0[1-9]|1[012])$/.test(m)))
    throw Error('予約一覧の利用年月を取得できません。')
  return { paused, source: page.source, months: [...new Set(page.months)].sort() }
}

const pad = n => String(n).padStart(2, '0')
export async function parseRow(row, month) {
  if (/【取消済み】/.test(row.place)) return null
  const d = row.date.normalize('NFKC').match(/^(\d{4})年(\d{1,2})月(\d{1,2})日/)
  const t = row.time.normalize('NFKC').replace(/\s/g,'').match(/^(\d{1,2}):([0-5]\d)[~〜](\d{1,2}):([0-5]\d)$/)
  const place = row.place.split(/\n+/).map(s => s.trim()).filter(Boolean).join(' / ')
  if (!d || !t || !place || /取消|キャンセル/.test(place) || !row.key)
    throw Error(month + ' の予約キー・施設・日時・状態を判定できません。')
  const date = d[1] + '-' + pad(d[2]) + '-' + pad(d[3])
  const start = pad(t[1]) + ':' + t[2], end = pad(t[3]) + ':' + t[4]
  if (d[1] + pad(d[2]) !== month || !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0,10) !== date || start >= end || end > '24:00')
    throw Error(month + ' の日時に不整合があります。')
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('ajisai-v1:' + row.key))
  const id = 'a1' + Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2,'0')).join('')
  const stamp = clock => new Date(date + 'T' + clock + ':00+09:00').toISOString()
  return { id, date, start, end, from: stamp(start), to: stamp(end), place, genre: row.genre }
}

export async function collect(step, months, progress = () => {}, source = undefined) {
  if (!months.length) throw Error('取得する月がありません。')
  const reservations = [], ids = new Set(), report = []
  for (const month of months) {
    let offset = 0, active = 0, counts, pages = 0
    for (;;) {
      progress(month + ' ・ ' + (++pages) + ' ページ目を取得中')
      const p = await step(offset ? { action: 'next' } : { action: 'show', month })
      if (source !== undefined && p.source !== source)
        throw Error('取得途中であじさいネットの利用者が変わりました。')
      counts ??= p.counts
      const [used, cancelled] = counts || []
      const total = used + cancelled
      const last = Math.min(offset + 50, total)
      if (p.month !== month || p.size !== '50' || p.order !== '2' || !counts || counts.length !== 2 ||
          !counts.every(n=>Number.isSafeInteger(n) && n>=0) || (!total && p.range?.[0]) ||
          String(p.counts) !== String(counts) || (total && String(p.range) !== String([total,offset+1,last])) ||
          p.rows.length !== last - offset || p.next !== (last < total))
        throw Error(month + ' の件数・表示条件・ページ順が不一致です。取得を中止しました。')
      for (const raw of p.rows) {
        const r = await parseRow(raw, month)
        if (!r) continue
        if (ids.has(r.id)) throw Error('同じ予約キーが再出現しました。再取得してください。')
        ids.add(r.id)
        reservations.push(r)
        active++
      }
      if (!p.next) break
      offset = last
    }
    if (active !== counts[0]) throw Error(month + ' の利用件数と取消判定が一致しません。')
    report.push({ month, pages, active, cancelled: counts[1] })
  }
  return { reservations, report }
}
