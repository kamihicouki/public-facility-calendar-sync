export const sites = [
  {id:'ajisai', name:'神戸市 あじさいネット', root:'https://shisetsu-yoyaku.jp/ajisai/'},
  {id:'osakashi', name:'大阪市 OPAS', root:'https://reserve.opas.jp/osakashi/'}
]

export const siteFor = url => sites.find(site => url?.startsWith(site.root))

// executeScript で元タブに渡すため、外部変数を参照しない。
export function inspectSite(command, doc, site) {
  doc ??= document
  const osaka = site?.id === 'osakashi'
  if (doc === globalThis.document && (!site || !doc.URL.startsWith(site.root)))
    return { error: '予約サイトの元タブを確認してください。' }
  const body = doc.body.innerText.normalize('NFKC')
  const error = message => ({ error: message })
  const label = a => (a.innerText || a.querySelector('img')?.alt || '').replace(/\s/g,'')
  const findLink = (root,re) => osaka && Array.from(root.querySelectorAll('a')).find(a=>re.test(label(a)))
  const form = doc.querySelector('form[name="yoyaku.RiyoshaYoyakuList.Form"]') ||
    (osaka && body.includes('予約一覧照会') && body.includes('利用年月') ? doc.querySelector('select')?.form : null)
  const paused = body.includes('現在、一時停止中です。')
  const menu = doc.querySelector('a[onclick*="YoyakuQuery"]') || findLink(doc,/^予約照会・取消/)
  const back = doc.querySelector('a[onclick*="BackToMenu"]')
  if (!form && !paused && !menu && !back) {
    if (/メンテナンス中|ただいま.*メンテナンス/.test(body)) return error('メンテナンス中です。終了後に再実行してください。')
    if (doc.querySelector('input[type=password]') || /ログイン|タイムアウト/.test(body))
      return error('本人が予約サイトにログインしてからやり直してください。')
    return error('予約照会の入口が見つかりません。処理選択画面に戻ってください。')
  }
  const selectors = osaka && form ? Array.from(form.querySelectorAll('select')) : []
  const ym = form?.querySelector('[name=riyoShinseiYM]') || selectors.find(el=>/年.*月/.test(el.options[0]?.text))
  const size = form?.querySelector('[name=reqDisplayInfoNum]') || selectors.find(el=>Array.from(el.options).some(o=>o.text.trim()==='50'))
  const order = form?.querySelector('[name=reqDisplayInfoOrder]')
  const next = form?.querySelector('a[onclick*="NextPage"]')
  const monthOf = o => {
    if (!osaka || /^\d{6}$/.test(o.value)) return o.value
    const date = o.text.normalize('NFKC').match(/(\d{4})年(\d{1,2})月/)
    return date ? date[1]+date[2].padStart(2,'0') : ''
  }
  const displayName = doc.body.innerText.match(/利用者名[：:][ \u3000\t]*([^\r\n\t]+)/)?.[1].trim() || ''
  const source = displayName.normalize('NFKC') || body.match(/利用者名:\s*([^\r\n\t]+)/)?.[1].trim() || ''
  if (command?.action === 'detail') {
    // 元タブの最終一覧を維持し、検証済みページの有効な予約だけを照会する。
    if (!form || !ym) return error('予約一覧に戻って再取得してください。')
    const endpoint = new URL(form.getAttribute('action') || '', doc.URL)
    if (osaka || !source || source !== command.source || ym.value !== (command.displayedMonth ?? command.month) ||
        endpoint.origin !== new URL(doc.URL).origin ||
        !/^\/(?:ajisai\/)?yoyaku\/(?:RiyoshaYoyakuList|YoyakuQuery)\.cgi$/.test(endpoint.pathname) ||
        (!command.displayedMonth && !Array.from(form.querySelectorAll('tr[onclick]')).some(tr=>
          tr.getAttribute('onclick').match(/'selectedYoyakuUniqKey',\s*'Enter',\s*'([^']+)'/)?.[1] === command.key &&
          !tr.innerText.includes('【取消済み】'))))
      return error('予約詳細の照会条件が変わりました。再取得してください。')
    const data = new URLSearchParams(new doc.defaultView.FormData(form))
    data.set('action','Enter')
    data.set('riyoShinseiYM',command.month)
    data.set('txtRiyoShinseiYM',command.month)
    data.set('selectedYoyakuUniqKey',command.key)
    return doc.defaultView.fetch(endpoint.href, {
      method:'POST', body:data, credentials:'same-origin', redirect:'error',
      cache:'no-store', signal:AbortSignal.timeout(15000)
    }).then(async response=>{
      if (!response.ok) throw Error()
      const charset = response.headers.get('content-type')?.match(/charset=["']?([\w-]+)/i)?.[1] || doc.characterSet
      const html = new TextDecoder(charset).decode(await response.arrayBuffer())
      const plain = html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,' ')
        .replace(/<[^>]+>|&nbsp;|&#160;/gi,' ')
      const key = html.match(/name=["']selectedYoyakuUniqKey["'][^>]*?value=["']([^"']+)["']/i)?.[1]
      if (key && key !== command.key) throw Error()
      const name = plain.match(/利用者名\s*[：:]\s*([^\r\n]+)/)?.[1]?.trim()
      if (name && name.normalize('NFKC').trim() !== source &&
          !name.normalize('NFKC').startsWith(source+' ')) throw Error()
      const date = plain.match(/申込日\s*[：:]\s*(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日(?:\s*[（(]\s*([日月火水木金土])\s*[）)])?/)
      if (!date || /type\s*=\s*["']password/i.test(html)) throw Error()
      const [,y,m,d,weekday] = date
      const value = new Date(Date.UTC(+y,+m-1,+d))
      if (value.getUTCMonth() !== +m-1 || value.getUTCDate() !== +d) throw Error()
      return {applicationDate:y+'年'+Number(m)+'月'+Number(d)+'日'+(weekday?'('+weekday+')':'')}
    }).catch(()=>error('予約詳細の申込日を確認できません。予約一覧から再取得してください。'))
  }
  if (command) {
    let link
    if (command.action === 'continue' && paused)
      link = doc.querySelector('form[name="menu.PauseRiyoshaInfo.Form"] a[onclick*="Continue"]')
    if (command.action === 'menu' && !form) link = menu
    if (command.action === 'refreshList' && form && !osaka) link = menu
    if (command.action === 'back' && !form) link = back
    if (command.action === 'show' && ym && size && (order || osaka)) {
      ym.value = Array.from(ym.options).find(o=>monthOf(o)===command.month)?.value ?? ''
      size.value = '50'
      if (order) order.value = '2'
      if (!ym.selectedOptions.length || monthOf(ym.selectedOptions[0]) !== command.month || size.value !== '50' || (order && order.value !== '2'))
        return error('指定した月または表示条件を選択できません。')
      link = form.querySelector('a[onclick*="Setup"]') || findLink(form,/^表示(ボタン)?$/)
    }
    if (command.action === 'next') link = next
    if (!link) return error('画面が変わったか、必要なボタンがありません。')
    link.click()
    return { clicked: true }
  }
  if (paused) return { kind: 'continue' }
  if (!form) return { kind: menu ? 'menu' : 'back' }
  if (!ym || !size || (!order && !osaka)) return error('予約一覧の検索条件を確認できません。')
  const table = doc.querySelector('table[summary="予約一覧検索結果"]') ||
    (osaka ? doc.querySelector('table[summary="利用実績一覧検索結果"]') : null)
  const compact = body.replace(/\s/g, '')
  const totals = compact.match(/利用件数:(\d+)件取消件数:(\d+)件/)
  const range = table?.rows[0]?.innerText.normalize('NFKC').replace(/\s/g,'').match(/(\d+)件中(\d+)[~〜](\d+)件を表示/)
  const emptyMessage = '該当する予約・利用申込がありません。'
  const errText = doc.querySelector?.('#errcolumn')?.innerText?.trim() || ''
  const osakaEmpty = osaka && !totals && !range && String(table?.innerText ?? '').normalize('NFKC').replace(/\s/g,'') === emptyMessage
  const kobeEmpty = !osaka && !totals && !range && !table && !next && !errText &&
    Array.from(form.querySelectorAll?.('table') || []).some(t => String(t.innerText ?? '').normalize('NFKC').replace(/\s/g,'') === emptyMessage)
  const empty = osakaEmpty || kobeEmpty
  if (totals && !table) return error('予約一覧の表が見つかりません。')
  const rows = []
  for (const tr of table?.rows || []) {
    const cells = Array.from(tr.cells, c => c.innerText.trim())
    if (cells.length !== 5 || cells[0].startsWith('利用日')) continue
    const key = tr.getAttribute('onclick')?.match(/'selectedYoyakuUniqKey',\s*'Enter',\s*'([^']+)'/)?.[1]
    if (/抽選|仮予約|申請中|キャンセル待ち/.test(cells[4]))
      return error('未確定の予約を含むため照合を中止しました。')
    rows.push({ key, date: cells[0].split('\n')[0], place: cells[1], time: cells[2], genre: cells[3], fee: cells[4], displayName })
  }
  return {
    source,
    kind: 'list', months: Array.from(ym.options, monthOf), month: monthOf(ym.selectedOptions[0]),
    size: size.value, order: order?.value ?? null, next: !!next, rows,
    counts: empty ? [0,0] : totals?.slice(1).map(Number), range: range?.slice(1).map(Number)
  }
}

export function sourceTab(tabId, site) {
  let documentId, displayedMonth
  const listed = new Map()
  function remember(page) {
    if (page.kind === 'list') {
      displayedMonth = page.month
      for (const row of page.rows) {
        if (row.key && !row.place.includes('【取消済み】'))
          listed.set(row.key,{source:page.source, month:page.month})
      }
    }
    return page
  }
  return async command => {
    const run = async (cmd, id) => {
      const target = id ? { tabId, documentIds: [id] } : { tabId }
      const [reply] = await chrome.scripting.executeScript({ target, func: inspectSite, args: [cmd, null, site] })
      if (reply?.result?.error) throw Error(reply.result.error)
      return reply
    }
    if (command) {
      if (command.action === 'detail') {
        const item = listed.get(command.key)
        if (!item || item.source !== command.source || item.month !== command.month)
          throw Error('取得した一覧に有効な予約がありません。')
        return (await run({...command,displayedMonth},documentId)).result
      }
      const result = await run(command, documentId)
      if (!result?.result?.clicked) throw Error('画面の操作に失敗しました。')
      const until = Date.now() + 30000
      while (Date.now() < until) {
        await new Promise(resolve => setTimeout(resolve, 250))
        const tab = await chrome.tabs.get(tabId)
        if (tab.status !== 'complete') continue
        const [probe] = await chrome.scripting.executeScript({
          target: { tabId }, func: root => location.href.startsWith(root), args: [site.root]
        })
        if (!probe?.result) throw Error('同じ予約サイトの画面を開いてください。')
        if (probe.documentId !== documentId) {
          documentId = probe.documentId
          return remember((await run(null, documentId)).result)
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
export async function parseRow(row, month, siteId = 'ajisai') {
  if (/【取消済み】/.test(row.place)) return null
  const d = row.date.normalize('NFKC').match(/^(\d{4})年(\d{1,2})月(\d{1,2})日/)
  const t = row.time.normalize('NFKC').replace(/\s/g,'').match(/^(\d{1,2}):([0-5]\d)[~〜](\d{1,2}):([0-5]\d)$/)
  const place = row.place.split(/\n+/).map(s => s.trim()).filter(Boolean).join(' / ')
  if (!d || !t || !place || /取消|キャンセル|【(?:抽選|仮予約|申請中)/.test(place) || !row.key)
    throw Error(month + ' の予約キー・施設・日時・状態を判定できません。')
  const date = d[1] + '-' + pad(d[2]) + '-' + pad(d[3])
  const start = pad(t[1]) + ':' + t[2], end = pad(t[3]) + ':' + t[4]
  if (d[1] + pad(d[2]) !== month || !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0,10) !== date || start >= end || end > '24:00')
    throw Error(month + ' の日時に不整合があります。')
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(siteId + '-v1:' + row.key))
  const id = 'a1' + Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2,'0')).join('')
  const stamp = clock => new Date(date + 'T' + clock + ':00+09:00').toISOString()
  return { id, siteId, reservationId:row.key, riyoshaName:row.displayName || '', fee:row.fee || '',
    date, start, end, from: stamp(start), to: stamp(end), timeLabel: row.time.replace(/\s+/g,' ').trim(), place, genre: row.genre }
}

export async function collect(step, months, progress = () => {}, source = undefined, siteId = 'ajisai', lookupDate = () => undefined) {
  if (!months.length) throw Error('取得する月がありません。')
  const reservations = [], ids = new Set(), report = []
  const pending = []
  for (const month of months) {
    let offset = 0, active = 0, counts, pages = 0
    for (;;) {
      progress(month + ' ・ ' + (++pages) + ' ページ目を取得中')
      const p = await step(offset ? { action: 'next' } : { action: 'show', month })
      if (source !== undefined && p.source !== source)
        throw Error('取得途中で予約サイトの利用者が変わりました。')
      counts ??= p.counts
      const [used, cancelled] = counts || []
      const total = used + cancelled
      const last = Math.min(offset + 50, total)
      if (p.month !== month || p.size !== '50' || (p.order !== '2' && !(siteId === 'osakashi' && p.order === null)) || !counts || counts.length !== 2 ||
          !counts.every(n=>Number.isSafeInteger(n) && n>=0) || (!total && p.range?.[0]) ||
          String(p.counts) !== String(counts) || (total && String(p.range) !== String([total,offset+1,last])) ||
          p.rows.length !== last - offset || p.next !== (last < total))
        throw Error(month + ' の件数・表示条件・ページ順が不一致です。取得を中止しました。')
      for (const raw of p.rows) {
        const r = await parseRow(raw, month, siteId)
        if (!r) continue
        if (ids.has(r.id)) throw Error('同じ予約キーが再出現しました。再取得してください。')
        ids.add(r.id)
        if (siteId === 'ajisai' && source) {
          r.riyoshaName ||= source
          r.applicationDate = lookupDate(r)
          if (!r.applicationDate) pending.push({r,month})
        }
        reservations.push(r)
        active++
      }
      if (!p.next) break
      offset = last
    }
    if (active !== counts[0]) throw Error(month + ' の利用件数と取消判定が一致しません。')
    report.push({ month, pages, active, cancelled: counts[1] })
  }
  // 詳細照会でサーバーのページ送り状態が消えるため、全月の件数確認後に照会する。
  for (let i = 0; i < pending.length; i += 2) {
    progress(pending[i].month + ' ・ 全期間の予約詳細 ' + (i+1) + ' / ' + pending.length + ' 件目を確認中')
    const batch = await Promise.allSettled(pending.slice(i,i+2).map(async ({r,month}) => {
      const detail = await step({action:'detail', key:r.reservationId, month, source})
      if (!detail?.applicationDate) throw Error('申込日が取得できません。再取得してください。')
      r.applicationDate = detail.applicationDate
    }))
    const failure = batch.find(result => result.status === 'rejected')
    if (failure) throw failure.reason
  }
  return { reservations, report }
}
