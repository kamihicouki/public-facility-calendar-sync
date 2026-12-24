export function google(token, request = fetch) {
  async function call(path, method = 'GET', body, etag) {
    const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }
    if (etag) headers['If-Match'] = etag
    const response = await request('https://www.googleapis.com/calendar/v3/' + path, {
      method, headers, body: JSON.stringify(body), signal: AbortSignal.timeout(30000), redirect: 'error'
    })
    if (!response.ok) {
      const reason = {401:'再認証してください',403:'権限・API設定・利用上限を確認してください',
        409:'同じIDの予定が存在します',412:'確認後に予定が変更されました',429:'時間をおいて再実行してください'}
      throw Error('Google Calendar ' + response.status + ' ' + (reason[response.status] || '通信に失敗しました'))
    }
    if (method !== 'DELETE') return response.json()
  }
  async function list(path, params) {
    const all = [], seen = new Set()
    const query = new URLSearchParams(params)
    for (;;) {
      const { items = [], nextPageToken } = await call(path + '?' + query)
      all.push(...items)
      if (!nextPageToken) return all
      if (seen.has(nextPageToken)) throw Error('Googleのページ取得が循環しています。')
      seen.add(nextPageToken)
      query.set('pageToken', nextPageToken)
    }
  }
  const endpoint = id => 'calendars/' + encodeURIComponent(id) + '/events'
  return {
    calendars: () => list('users/me/calendarList', { minAccessRole:'writer', showHidden:true }),
    events: async (id, months) => {
      const first = months[0], last = months.at(-1)
      const timeMin = first.slice(0,4) + '-' + first.slice(4) + '-01T00:00:00+09:00'
      const timeMax = new Date(Date.UTC(+last.slice(0,4), +last.slice(4), 1, -9)).toISOString()
      // 利用月をまたいで移動された予定も関連付けを維持する。
      const linked = await list(endpoint(id), { privateExtendedProperty:'ajisaiSource=v1', timeZone:'Asia/Tokyo' })
      const local = await list(endpoint(id), { timeMin, timeMax, singleEvents:true, timeZone:'Asia/Tokyo', maxResults:2500 })
      return [...new Map([...linked,...local].map(e => [e.id,e])).values()]
    },
    async remove(id, event, months) {
      if (!canRemove(event, months)) throw Error('削除対象外の予定です。')
      const path = endpoint(id) + '/' + encodeURIComponent(event.id)
      await call(path, 'DELETE', undefined, event.etag)
    },
    async write(id, row, choice) {
      const path = endpoint(id)
      const r = row.reservation
      const extendedProperties = { private: { ajisaiId:r.id, ajisaiSource:"v1", facilitySite:r.siteId || "ajisai", facilityAccount:r.account } }
      if (choice === 'create') return call(path, 'POST', { id:r.id, ...fields(r), extendedProperties })
      const e = row.candidates.find(item => item.id === choice)
      if (!e || !e.etag || !editable(e) || (marker(e) && marker(e) !== r.id))
        throw Error('対象外の予定です。')
      const patch = row.kind === 'update' ? fields(r) : { extendedProperties }
      return call(path + '/' + encodeURIComponent(e.id), 'PATCH', patch, e.etag)
    }
  }
}

const marker = e => e.extendedProperties?.private?.ajisaiId
export const protectedTitle = e => /^[#＃]/u.test((e.summary || '').trimStart())
export const editable = e => !protectedTitle(e) && !e.locked && !e.recurrence && !e.recurringEventId && !e.attendees?.length &&
  !e.attendeesOmitted && (!e.eventType || e.eventType === 'default') && e.start?.dateTime && e.etag
const norm = s => (s || '').normalize('NFKC').replace(/[\s/・]/g,'')
const sameTime = (r,e) => Date.parse(e.start?.dateTime) === Date.parse(r.from) &&
  Date.parse(e.end?.dateTime) === Date.parse(r.to)
const fields = r => ({
  summary: [r.genre, r.place].filter(Boolean).join('｜'), location:r.place,
  start:{ dateTime:r.from, timeZone:'Asia/Tokyo' }, end:{ dateTime:r.to, timeZone:'Asia/Tokyo' }
})

function resembles(r,e) {
  if (sameTime(r,e) || (Date.parse(e.start?.dateTime) < Date.parse(r.to) &&
      Date.parse(e.end?.dateTime) > Date.parse(r.from))) return true
  if (eventDay(e) !== r.date) return false
  const facility = norm(r.place.split(' / ')[0])
  return !!e.start?.date || norm([e.summary,e.location,e.description].join(' ')).includes(facility)
}

export function plan(reservations, events) {
  const live = events.filter(e => e.status !== 'cancelled')
  return reservations.map(r => {
    const linked = live.filter(e => marker(e) === r.id || e.id === r.id)
    const row = (kind, candidates = []) => ({ reservation:r, kind, candidates })
    if (linked.some(protectedTitle)) return row('protected', linked)
    if (linked.length) {
      const e = linked[0]
      if (linked.length !== 1 || marker(e) !== r.id) return row('conflict', linked)
      // CSVとの関連付け後も元のタイトル・場所を保つ。
      const changed = !sameTime(r,e) || (e.id === r.id &&
        (e.summary !== fields(r).summary || e.location !== r.place))
      return row(!changed ? 'same' : editable(e) ? 'update' : 'conflict', linked)
    }
    const candidates = live.filter(e => !marker(e) && !protectedTitle(e) && !e.recurrence && resembles(r,e))
    if (candidates.length) return row('review', candidates)
    if ((!r.siteId || r.siteId === 'ajisai') && r.date >= '2027-01-01' && r.date < '2027-04-01') return row('csv')
    return row('new')
  })
}

export function decisions(rows, choices) {
  const used = new Set(), writes = []
  rows.forEach((row,i) => {
    const choice = choices[i]
    if (!choice) return
    const candidate = row.candidates.find(e => e.id === choice)
    if (choice === 'create' ? !['new','csv','review'].includes(row.kind) :
        !['review','update'].includes(row.kind) || !candidate || !editable(candidate) || used.has(choice))
      throw Error('同じ予定の重複選択、または無効な操作があります。')
    if (choice !== 'create') used.add(choice)
    writes.push({ row, choice })
  })
  return writes
}

// 同じ時間帯の別施設や別の面数を除き、予約と予定の両方向で一意なものだけを採用する。
export function uniqueLinks(rows) {
  const hits = new Map()
  const matches = rows.map(({kind,reservation:r,candidates}) => {
    if (kind !== 'review' || !r.genre) return []
    const title = norm(fields(r).summary)
    const found = candidates.filter(e => sameTime(r,e) && norm(e.summary) === title)
    for (const e of found) hits.set(e.id, (hits.get(e.id) || 0) + 1)
    return found
  })
  return matches.map((items,i) => {
    const [e] = items
    if (items.length !== 1 || hits.get(e.id) !== 1 || !editable(e)) return ''
    const place = rows[i].reservation.place
    if (e.location && ![norm(place),norm(place.split(' / ')[0])].includes(norm(e.location))) return ''
    return e.id
  })
}

export function bulkChoices(rows, choices, visible, action, links) {
  const used = new Set(choices.filter(Boolean))
  return rows.map((row,i) => {
    if (!visible[i]) return choices[i]
    if (action === 'clear') return ''
    if (choices[i]) return choices[i]
    if (action === 'create' && ['new','csv','review'].includes(row.kind)) return 'create'
    const id = action === 'link' ? links[i] :
      action === 'update' && row.kind === 'update' ? row.candidates[0].id : ''
    if (!id || used.has(id)) return ''
    used.add(id)
    return id
  })
}

// 期間外の関連付け済み予定は更新照合にだけ使う。終日予定の date は日付のまま扱う。
function eventDay(e) {
  if (e.start?.date) return e.start.date
  const time = Date.parse(e.start?.dateTime)
  return Number.isFinite(time) ? new Date(time + 9*3600000).toISOString().slice(0,10) : ''
}

function inMonths(e, months) {
  const day = eventDay(e)
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && months.includes(day.slice(0,7).replace('-',''))
}

function canRemove(e, months) {
  return !!(e.id && e.etag && e.etag !== '*' && e.status !== 'cancelled' &&
    !e.recurrence && e.recurringEventId !== e.id && !protectedTitle(e) && inMonths(e, months))
}

// 別の利用者の予定を照合対象から外す。利用者の表示名そのものは送らない。
export async function accountTag(siteId, calendarId, source) {
  if (!source) return ''
  const bytes = new TextEncoder().encode(JSON.stringify([siteId,calendarId,source]))
  const hash = await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')
}

export function mirror(reservations, events, months, siteId = 'ajisai', dedicated = true, account = '') {
  // 旧版の識別子のみを持つ予定は神戸市。別サイトの同期予定は変更しない。
  events = events.filter(e => {
    const owner = e.extendedProperties?.private?.facilitySite || (marker(e) && 'ajisai')
    const tag = e.extendedProperties?.private?.facilityAccount
    if (owner && owner !== siteId || tag && tag !== account) {
      if (reservations.some(r=>r.id===marker(e) || r.id===e.id))
        throw Error('別の利用者・施設と予約識別子が重なっています。専用のカレンダーを選んでください。')
      return false
    }
    return true
  })
  const rows = plan(reservations, events)
  const links = uniqueLinks(rows)
  const keep = new Set(links.filter(Boolean))
  for (const row of rows) {
    if (row.kind !== 'review') for (const event of row.candidates) keep.add(event.id)
  }
  const removals = []
  let protectedCount = 0
  for (const event of events) {
    if (event.status === 'cancelled' || event.recurrence || !inMonths(event,months)) continue
    if (protectedTitle(event)) { protectedCount++; continue }
    if (keep.has(event.id) || (!dedicated && !event.extendedProperties?.private?.facilityAccount)) continue
    if (!canRemove(event,months)) throw Error('削除候補の識別情報が不足しています。再取得してください。')
    // 別の候補を関連付けた後も、判断を保留した予定を次回の一括削除に回さない。
    const candidates = []
    reservations.forEach((r,i)=>{ if (resembles(r,event)) candidates.push(i) })
    removals.push({event, candidates})
  }
  const startTime = e => Date.parse(e.start.dateTime || e.start.date+'T00:00:00+09:00')
  removals.sort((a,b)=>startTime(a.event)-startTime(b.event))
  return {rows,links,removals,protectedCount,months}
}

// 選択と確認の間に候補の追加・消失や保護状態の変更があれば、古い選択は使わない。
export function checkPreview(original, fresh) {
  const identity = e => [e.id,e.etag,protectedTitle(e)]
  const signature = p => JSON.stringify([
    p.rows.map(r=>[r.kind,r.candidates.map(identity).sort()]), p.links,
    p.removals.map(({event,candidates})=>[...identity(event),candidates]).sort(), p.protectedCount
  ])
  if (signature(original) !== signature(fresh))
    throw Error('予定または保護状態が変わりました。再取得してください。')
}

export function actionsFor(preview, choices, deleteIds) {
  const writes = decisions(preview.rows, choices)
  const used = new Set(writes.map(w=>w.choice==='create'?w.row.reservation.id:w.choice))
  const pending = new Set(deleteIds)
  for (const {event} of preview.removals) {
    if (!pending.delete(event.id)) continue
    if (used.has(event.id) || !canRemove(event,preview.months))
      throw Error('同じ予定の削除と関連付けは同時に選択できません。')
    writes.push({choice:'delete',event})
  }
  if (pending.size) throw Error('削除候補が一致しません。')
  return writes
}
