import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_SETTINGS,
  PACE_RANGES,
  computeHumanDelay,
  normalizeSettings
} from '../extension/settings.mjs'
import {
  buildReservationRecord,
  detectAjisaiScreen,
  extractBookingContextFromPage,
  extractReservationDetailFromPage,
  extractReservationNumber,
  extractReservationRowFromList,
  extractSelectedSlotsFromCalendar,
  extractUniqueKeyFromOnclick,
  findAgreementControl,
  findCancelButton,
  findNextButton,
  findPopupOkButton,
  findReserveConfirmButton,
  findSameConditionButton,
  formatCanonicalReservationNumber,
  isCancellationCompletionText,
  isCancellationRejectedText,
  isCorruptedUserName,
  isReservationCompletionText,
  isReservationRejectedText,
  mergeReservationContext
} from '../extension/assist-core.mjs'
import { appendCapture, capturePageStructure, maskSensitiveText } from '../extension/dom-capture.mjs'
import {
  computeReservationEventId,
  findEventToDeleteForCancellation,
  syncBookedReservation,
  syncCancelledReservation
} from '../extension/instant-sync.mjs'
import { accountTag, google, plan, uniqueLinks } from '../extension/calendar.mjs'

function el(tag, attrs = {}, children = [], text = '') {
  const node = {
    tagName: tag.toUpperCase(),
    id: attrs.id || '',
    className: attrs.class || attrs.className || '',
    value: attrs.value ?? '',
    type: attrs.type || '',
    name: attrs.name || '',
    checked: Boolean(attrs.checked),
    options: attrs.options || [],
    attrs: { ...attrs },
    children,
    parentElement: null,
    nextElementSibling: null,
    _text: text,
    classList: {
      contains: cls => String(attrs.class || attrs.className || '').split(/\s+/).includes(cls)
    },
    getAttribute(key) {
      if (key === 'class') return this.className || null
      return Object.hasOwn(this.attrs, key) ? this.attrs[key] : null
    },
    get textContent() {
      return this._text || this.children.map(c => c.textContent).join(' ')
    },
    get innerText() {
      return this._text || this.children.map(c => c.innerText).join('\n')
    },
    closest(selector) {
      let cur = this
      while (cur) {
        if (matchesSimple(cur, selector)) return cur
        cur = cur.parentElement
      }
      return null
    },
    querySelector(selector) {
      return queryAll(this, selector)[0] || null
    },
    querySelectorAll(selector) {
      return queryAll(this, selector)
    }
  }
  for (let i = 0; i < children.length; i++) {
    children[i].parentElement = node
    if (i + 1 < children.length) children[i].nextElementSibling = children[i + 1]
  }
  return node
}

function matchesSimple(node, rawSelector) {
  let sel = rawSelector.trim()
  if (!sel) return false
  if (sel.includes(' ')) {
    const parts = sel.split(/\s+/)
    const last = parts.pop()
    if (!matchesSimple(node, last)) return false
    let ancestor = node.parentElement
    while (parts.length && ancestor) {
      if (matchesSimple(ancestor, parts[parts.length - 1])) parts.pop()
      ancestor = ancestor.parentElement
    }
    return parts.length === 0
  }
  const tagMatch = sel.match(/^[a-zA-Z0-9]+/)
  if (tagMatch && node.tagName.toLowerCase() !== tagMatch[0].toLowerCase()) return false
  if (tagMatch) sel = sel.slice(tagMatch[0].length)

  for (const [, id] of sel.matchAll(/#([a-zA-Z0-9_-]+)/g)) {
    if (node.id !== id) return false
  }
  for (const [, cls] of sel.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
    if (!String(node.className || '').split(/\s+/).includes(cls)) return false
  }
  for (const [, attr, op, dq, sq, bare] of sel.matchAll(/\[([a-zA-Z0-9_-]+)(?:([*^]?=)(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/g)) {
    const actual = node.getAttribute(attr)
    const val = dq ?? sq ?? bare ?? ''
    if (op === undefined) {
      if (actual === null) return false
    } else if (op === '=') {
      if (String(actual ?? '') !== val) return false
    } else if (op === '*=') {
      if (!String(actual ?? '').includes(val)) return false
    } else if (op === '^=') {
      if (!String(actual ?? '').startsWith(val)) return false
    }
  }
  return true
}

function queryAll(root, selectorList) {
  const selectors = selectorList.split(',').map(s => s.trim()).filter(Boolean)
  const seen = new Set()
  const out = []
  const visit = node => {
    for (const child of node.children || []) {
      if (selectors.some(sel => matchesSimple(child, sel)) && !seen.has(child)) {
        seen.add(child)
        out.push(child)
      }
      visit(child)
    }
  }
  visit(root)
  return out
}

function makeDoc(bodyChildren, { title = '模擬あじさいネット', url = 'https://shisetsu-yoyaku.jp/ajisai/yoyaku/Test.cgi', charset = 'UTF-8', bodyText = '' } = {}) {
  const body = el('body', {}, bodyChildren, bodyText)
  return {
    title,
    URL: url,
    characterSet: charset,
    body,
    querySelector: sel => body.querySelector(sel),
    querySelectorAll: sel => body.querySelectorAll(sel)
  }
}

test('settings: 安全なデフォルト値・正規化・人間風遅延の範囲', () => {
  assert.equal(DEFAULT_SETTINGS.autoSubmitReserve, false)
  assert.equal(DEFAULT_SETTINGS.autoSubmitCancel, false)
  assert.equal(DEFAULT_SETTINGS.autoSameCondition, false)
  assert.equal(DEFAULT_SETTINGS.debugMaskPii, true)
  assert.equal(DEFAULT_SETTINGS.defaultPeopleCount, '10')
  assert.equal(DEFAULT_SETTINGS.humanPace, 'normal')

  const normalized = normalizeSettings({
    autoSubmitReserve: 'yes',
    defaultPeopleCount: '０２５',
    humanPace: 'invalid',
    calendarId: ' cal-1 ',
    calendarName: ' テスト用 '
  })
  assert.equal(normalized.autoSubmitReserve, false)
  assert.equal(normalized.defaultPeopleCount, '25')
  assert.equal(normalized.humanPace, 'normal')
  assert.equal(normalized.calendarId, 'cal-1')
  assert.equal(normalized.calendarName, 'テスト用')
  assert.equal(normalizeSettings({ defaultPeopleCount: '0' }).defaultPeopleCount, '10')
  assert.equal(normalizeSettings({ defaultPeopleCount: '1000' }).defaultPeopleCount, '10')

  for (const [pace, range] of Object.entries(PACE_RANGES)) {
    assert.equal(computeHumanDelay(pace, 'step', () => 0), range.stepMin)
    assert.equal(computeHumanDelay(pace, 'step', () => 1), range.stepMax)
    assert.equal(computeHumanDelay(pace, 'type', () => 0), range.typeMin)
    assert.equal(computeHumanDelay(pace, 'type', () => 1), range.typeMax)
  }
})

test('assist-core: 画面分類・質問除外・拒否優先のフェイルセーフ', () => {
  assert.equal(isReservationCompletionText('予約申込が完了しました。'), true)
  assert.equal(isReservationCompletionText('予約申込を完了しますか。'), false)
  assert.equal(isCancellationCompletionText('予約取消完了'), true)
  assert.equal(isCancellationCompletionText('予約取消完了を実行しますか。'), false)
  assert.equal(isReservationRejectedText('すでに他の利用者が先に予約されました'), true)
  assert.equal(isCancellationRejectedText('取消できません（期限切れ）'), true)

  assert.equal(detectAjisaiScreen(makeDoc([el('input', { type: 'password' })])), 'login')
  assert.equal(detectAjisaiScreen(makeDoc([], { bodyText: '現在、一時停止中です。' })), 'pause')
  assert.equal(
    detectAjisaiScreen(makeDoc([], { bodyText: '予約申込が完了しました。空きがありません。' })),
    'reserve_rejected'
  )
  assert.equal(
    detectAjisaiScreen(makeDoc([], { bodyText: '取消が完了しましたが、予約取消に失敗しました。' })),
    'cancel_rejected'
  )
  assert.equal(detectAjisaiScreen(makeDoc([], { bodyText: '予約取消完了' })), 'cancel_complete')
  assert.equal(detectAjisaiScreen(makeDoc([], { bodyText: '予約申込が完了しました。' })), 'reserve_complete')
  assert.equal(
    detectAjisaiScreen(makeDoc([
      el('img', { id: 'img_chkRiyoKiyaku' }),
      el('a', { onclick: "isSubmitDataSetConfirm('Enter')" })
    ], { url: 'https://shisetsu-yoyaku.jp/ajisai/yoyaku/ShinseiEntry.cgi' })),
    'agreement_confirm'
  )
  assert.equal(
    detectAjisaiScreen(makeDoc([el('input', { name: 'numberOfRiyosha' })])),
    'people_input'
  )
  assert.equal(
    detectAjisaiScreen(makeDoc([el('input', { name: 'checkYoyakuStatus', value: '0' })])),
    'availability_calendar'
  )
  assert.equal(
    detectAjisaiScreen(makeDoc([el('table', { summary: '予約内容詳細' })])),
    'reservation_detail'
  )
  assert.equal(
    detectAjisaiScreen(makeDoc([el('table', { summary: '予約一覧検索結果' })])),
    'reservation_list'
  )
  assert.equal(
    detectAjisaiScreen(makeDoc([el('input', { id: 'popup_ok', value: 'OK' })])),
    'popup_confirm'
  )
  assert.equal(
    detectAjisaiScreen(makeDoc([el('a', { onclick: "oneClickSubmit('txtFunctionCode','Enter','YoyakuQuery')" })])),
    'menu'
  )
})

test('assist-core: 予約番号・キー・文字化け検知とボタン探索', () => {
  assert.equal(formatCanonicalReservationNumber('202612_000_00_0_2026_123456_0'), '2026-123456')
  assert.equal(formatCanonicalReservationNumber('2026-987654'), '2026-987654')
  assert.equal(
    extractUniqueKeyFromOnclick("oneClickSubmit('selectedYoyakuUniqKey','Enter','202612_000_00_0_2026_123456_0');"),
    '202612_000_00_0_2026_123456_0'
  )
  assert.equal(isCorruptedUserName('?ｼｰ?ｼｰ?ｼ｢'), true)
  assert.equal(isCorruptedUserName('テスト団体'), false)

  const docComplete = makeDoc([el('div', { class: 'numbox' }, [], '予約番号: 2026-555555')])
  assert.equal(extractReservationNumber(docComplete), '2026-555555')

  const nextLink = el('a', { onclick: "isSubmitDataSet('Enter')" }, [], '次に進む')
  const agreeLink = el('a', { href: '#' }, [], '同意')
  const confirmLink = el('a', { onclick: "isSubmitDataSetConfirm('Enter')" }, [], '確定')
  const cancelBtn = el('input', { type: 'button', value: '予約取消' })
  const popupOk = el('input', { id: 'popup_ok', type: 'button', value: 'OK' })
  const sameBtn = el('a', { onclick: "isSubmitDataSet('StatusSelect')" }, [], '同条件で予約')

  const docButtons = makeDoc([
    el('div', { id: 'pagerbox' }, [nextLink]),
    el('div', {}, [el('textarea', { name: 'txtAgreement' }), agreeLink]),
    el('div', { class: 'centered-paranemic-ul-div' }, [el('ul', {}, [el('li', {}, [confirmLink])])]),
    cancelBtn,
    popupOk,
    sameBtn
  ])
  assert.equal(findNextButton(docButtons), nextLink)
  assert.equal(findAgreementControl(docButtons), agreeLink)
  assert.equal(findReserveConfirmButton(docButtons), confirmLink)
  assert.equal(findCancelButton(docButtons), cancelBtn)
  assert.equal(findPopupOkButton(docButtons), popupOk)
  assert.equal(findSameConditionButton(docButtons), sameBtn)

  const imgAgree = el('img', { id: 'img_chkRiyoKiyaku' })
  const wrappedAgree = el('a', { href: '#' }, [imgAgree])
  assert.equal(findAgreementControl(makeDoc([wrappedAgree])), wrappedAgree)
})

test('assist-core: カレンダー年越し・複数面数と一覧/詳細からのレコード構築', () => {
  const calDoc = makeDoc([
    el('input', { name: 'optYear', value: '2026' }),
    el('input', { name: 'optMonth', value: '12' }),
    el('input', { title: '選択中の面数', value: '02' }),
    el('div', { class: 'kaikan_title' }, [], '青空体育館'),
    el('table', { summary: '空き状況を確認するための表' }, [
      el('tr', {}, [el('td', { class: 'shisetu_name' }, [el('strong', {}, [], '体育室Ａ')])]),
      el('tr', {}, [el('th', {}, [], '時間帯'), el('th', { class: 'day' }, [], '1月4日')]),
      el('tr', {}, [
        el('td', { class: 'facmdstime' }, [], '09:00～11:00'),
        el('td', {}, [el('input', { name: 'checkYoyakuStatus', value: '1' })])
      ])
    ])
  ], { bodyText: '利用者名：テスト団体' })

  const slots = extractSelectedSlotsFromCalendar(calDoc)
  assert.equal(slots.length, 1)
  assert.equal(slots[0].date, '2027-01-04')
  assert.equal(slots[0].month, '202701')
  assert.equal(slots[0].start, '09:00')
  assert.equal(slots[0].end, '11:00')
  assert.equal(slots[0].place, '青空体育館 / 体育室Ａ')
  assert.equal(slots[0].genre, '（2面）')

  const row = el('tr', { onclick: "oneClickSubmit('selectedYoyakuUniqKey','Enter','202701_000_00_0_2027_123456_0');" }, [
    el('td', {}, [], '2027年1月4日(月)\n架空0'),
    el('td', {}, [], '青空体育館\n体育室Ａ'),
    el('td', {}, [], '09:00～\n11:00'),
    el('td', {}, [], 'バドミントン （２面）'),
    el('td', {}, [], '700円\n決済予定\nクレジットカード')
  ])
  const parsedRow = extractReservationRowFromList(row, 'テスト団体')
  assert.equal(parsedRow.selectedYoyakuUniqKey, '202701_000_00_0_2027_123456_0')
  assert.equal(parsedRow.cancelled, false)
  assert.equal(parsedRow.place, '青空体育館 / 体育室Ａ')

  const detailDoc = makeDoc([
    el('input', { name: 'selectedYoyakuUniqKey', value: '202701_000_00_0_2027_123456_0' }),
    el('table', { summary: '予約内容詳細' }, [
      el('tr', {}, [el('th', {}, [], '施設名'), el('td', {}, [], '青空体育館')]),
      el('tr', {}, [el('th', {}, [], '利用日'), el('td', {}, [], '2027年1月4日')]),
      el('tr', {}, [el('th', {}, [], '時間'), el('td', {}, [], '09:00～11:00')])
    ])
  ], { bodyText: '利用者名：テスト団体\n申込日：2026年12月25日(金)' })
  const detail = extractReservationDetailFromPage(detailDoc)
  const merged = mergeReservationContext(parsedRow, detail)
  const record = buildReservationRecord(merged, new Date('2026-12-25T01:00:00Z'))
  assert.equal(record.reservationNumber, '2027-123456')
  assert.equal(record.from, '2027-01-04T00:00:00.000Z')
  assert.equal(record.to, '2027-01-04T02:00:00.000Z')
  assert.equal(record.applicationDate, '2026年12月25日(金)')

  const confirmDoc = makeDoc([
    el('table', {}, [
      el('tr', {}, [el('th', {}, [], '場所'), el('td', {}, [], '青空体育館')]),
      el('tr', {}, [el('th', {}, [], '利用日'), el('td', {}, [], '2027年1月4日')]),
      el('tr', {}, [el('th', {}, [], '利用時間'), el('td', {}, [], '13:00～15:00')])
    ])
  ], { bodyText: '利用者名：テスト団体' })
  assert.equal(extractBookingContextFromPage(confirmDoc).start, '13:00')
})

test('dom-capture: PII マスク ON/OFF と骨格出力・リングバッファ', () => {
  const doc = makeDoc([
    el('h1', {}, [], '予約一覧'),
    el('form', { name: 'frmMain', action: '/ajisai/yoyaku/Test.cgi', method: 'post' }, [
      el('input', { type: 'text', name: 'txtRiyoshaCode', value: '1234567' }),
      el('input', { type: 'password', name: 'txtPassWord', value: 'secret-pw' }),
      el('input', { type: 'text', name: 'numberOfRiyosha', value: '10' })
    ]),
    el('a', { onclick: "oneClickSubmit('selectedYoyakuUniqKey','Enter','202612_000_00_0_2026_123456_0');" }, [], '詳細'),
    el('table', { summary: '予約一覧検索結果' }, [el('tr', {}, [el('th', {}, [], '利用日')])])
  ], { bodyText: '利用者名：テスト太郎 電話：090-1234-5678 test@example.com' })

  const masked = capturePageStructure(doc, 'https://shisetsu-yoyaku.jp/ajisai/yoyaku/Test.cgi?uid=999', { maskPii: true })
  assert.equal(masked.url.search, undefined)
  assert.deepEqual(masked.url.searchKeys, ['uid'])
  assert.equal(masked.forms[0].controls[0].value, '***')
  assert.equal(masked.forms[0].controls[1].value, '***')
  assert.equal(masked.forms[0].controls[2].value, '10')
  assert.match(masked.actions[0].onclick, /\*\*\*/)
  assert.doesNotMatch(masked.textSample, /テスト太郎|090-1234-5678|test@example\.com/)
  assert.match(masked.skeleton, /form\[name="frmMain"\]/)
  assert.equal(maskSensitiveText('利用者名：山田 090-1234-5678', true).includes('山田'), false)

  const unmasked = capturePageStructure(doc, 'https://shisetsu-yoyaku.jp/ajisai/yoyaku/Test.cgi?uid=999', { maskPii: false })
  assert.equal(unmasked.forms[0].controls[0].value, '1234567')
  assert.equal(unmasked.forms[0].controls[1].value, '***') // パスワードは常にマスク

  let buf = []
  for (let i = 0; i < 35; i++) buf = appendCapture(buf, { n: i }, 30)
  assert.equal(buf.length, 30)
  assert.equal(buf[0].n, 34)
})

test('instant-sync: 予約確定時の作成・409冪等・番号のみ作成と一括同期 uniqueLinks 連携', async () => {
  const store = new Map()
  const api = google('tok', async (url, opts) => {
    const method = opts.method || 'GET'
    if (method === 'GET') {
      const q = new URL(url).searchParams
      const items = [...store.values()].filter(e =>
        q.has('privateExtendedProperty') ? e.extendedProperties?.private?.ajisaiSource === 'v1' : true
      )
      return Response.json({ items })
    }
    const body = JSON.parse(opts.body)
    if (method === 'POST') {
      const id = body.id || `raw-${store.size + 1}`
      if (store.has(id)) return new Response(null, { status: 409 })
      const saved = { ...body, id, etag: `etag-${store.size + 1}` }
      store.set(id, saved)
      return Response.json(saved)
    }
    return new Response(null, { status: 500 })
  })

  const key = '202701_000_00_0_2027_111111_0'
  const recordWithKey = buildReservationRecord({
    selectedYoyakuUniqKey: key,
    date: '2027-01-10',
    start: '09:00',
    end: '11:00',
    place: '青空体育館 / 体育室Ａ',
    genre: 'バドミントン （2面）',
    riyoshaName: 'テスト団体',
    fee: '700円',
    applicationDate: '2026年12月25日(金)'
  })

  const created = await syncBookedReservation(api, 'cal1', recordWithKey)
  assert.equal(created.status, 'created')
  const expectedId = await computeReservationEventId(key, 'ajisai')
  assert.equal(created.eventId, expectedId)
  assert.match(store.get(expectedId).description, /^コート予約\n場所: 青空体育館 体育室Ａ/)

  const dup = await syncBookedReservation(api, 'cal1', recordWithKey)
  assert.equal(dup.status, 'already_exists')

  // キーなしで予約番号のみの場合：fake ajisaiId を付けず重複作成せず、一括同期の uniqueLinks で紐付け可能
  const recordNumOnly = buildReservationRecord({
    reservationNumber: '2027-222222',
    date: '2027-01-11',
    start: '13:00',
    end: '15:00',
    place: '若葉公民館 / 会議室',
    genre: 'バドミントン （1面）',
    riyoshaName: 'テスト団体',
    applicationDate: '2026年12月25日(金)'
  })
  const rawCreated = await syncBookedReservation(api, 'cal1', recordNumOnly)
  assert.equal(rawCreated.status, 'created')
  const rawEvent = store.get(rawCreated.eventId)
  assert.equal(rawEvent.extendedProperties.private.ajisaiId, undefined)
  assert.equal(rawEvent.extendedProperties.private.assistReservationNumber, '2027-222222')

  const rawDup = await syncBookedReservation(api, 'cal1', recordNumOnly)
  assert.equal(rawDup.status, 'already_exists')

  const batchReservation = {
    id: await computeReservationEventId('202701_000_00_0_2027_222222_0'),
    siteId: 'ajisai',
    reservationId: '202701_000_00_0_2027_222222_0',
    date: '2027-01-11',
    start: '13:00',
    end: '15:00',
    from: recordNumOnly.from,
    to: recordNumOnly.to,
    place: '若葉公民館 / 会議室',
    genre: 'バドミントン （1面）',
    account: await accountTag('ajisai', 'cal1', 'テスト団体')
  }
  assert.deepEqual(uniqueLinks(plan([batchReservation], [rawEvent])), [rawEvent.id])
})

test('instant-sync: 取消し3階層マッチ・#保護・曖昧拒否・ETag付きDELETE', async () => {
  const key = '202701_000_00_0_2027_333333_0'
  const detId = await computeReservationEventId(key)
  const eventTier1 = {
    id: detId, etag: 'e1', summary: '青空体育館 2面', location: '青空体育館',
    start: { dateTime: '2027-01-15T09:00:00+09:00' }, end: { dateTime: '2027-01-15T11:00:00+09:00' },
    extendedProperties: { private: { ajisaiId: detId, ajisaiSource: 'v1' } }
  }
  const eventTier2 = {
    id: 'raw2', etag: 'e2', summary: '若葉公民館 1面', location: '若葉公民館',
    description: 'コート予約\n予約ID: 2027-444444',
    start: { dateTime: '2027-01-16T09:00:00+09:00' }, end: { dateTime: '2027-01-16T11:00:00+09:00' },
    extendedProperties: { private: { assistReservationNumber: '2027-444444' } }
  }
  const eventTier3 = {
    id: 'manual3', etag: 'e3', summary: '磯上体育館 練習', location: '磯上体育館',
    start: { dateTime: '2027-01-17T09:00:00+09:00' }, end: { dateTime: '2027-01-17T11:00:00+09:00' }
  }
  const protectedEvent = {
    id: 'prot', etag: 'ep', summary: '# 重要練習', location: '磯上体育館',
    start: { dateTime: '2027-01-18T09:00:00+09:00' }, end: { dateTime: '2027-01-18T11:00:00+09:00' }
  }
  const ambigA = { ...eventTier3, id: 'a1', start: { dateTime: '2027-01-19T09:00:00+09:00' }, end: { dateTime: '2027-01-19T11:00:00+09:00' } }
  const ambigB = { ...eventTier3, id: 'a2', start: { dateTime: '2027-01-19T09:00:00+09:00' }, end: { dateTime: '2027-01-19T11:00:00+09:00' } }

  assert.equal(findEventToDeleteForCancellation([eventTier1], {}, detId).status, 'matched')
  assert.equal(findEventToDeleteForCancellation([eventTier2], { reservationNumber: '2027-444444' }).event.id, 'raw2')
  assert.equal(findEventToDeleteForCancellation([eventTier3], {
    from: '2027-01-17T00:00:00.000Z', to: '2027-01-17T02:00:00.000Z', place: '磯上体育館'
  }).event.id, 'manual3')
  assert.equal(findEventToDeleteForCancellation([protectedEvent], {
    from: '2027-01-18T00:00:00.000Z', to: '2027-01-18T02:00:00.000Z', place: '磯上体育館'
  }).status, 'protected')
  assert.equal(findEventToDeleteForCancellation([ambigA, ambigB], {
    from: '2027-01-19T00:00:00.000Z', to: '2027-01-19T02:00:00.000Z', place: '磯上体育館'
  }).status, 'ambiguous')
  assert.equal(findEventToDeleteForCancellation([], { reservationNumber: '2027-999999' }).status, 'not_found')

  const deletedCalls = []
  const api = google('tok', async (url, opts) => {
    if ((opts.method || 'GET') === 'GET') return Response.json({ items: [eventTier1, protectedEvent] })
    if (opts.method === 'DELETE') {
      deletedCalls.push({ url, ifMatch: opts.headers['If-Match'] })
      return new Response(null, { status: 204 })
    }
    return new Response(null, { status: 500 })
  })

  const delResult = await syncCancelledReservation(api, 'cal1', { selectedYoyakuUniqKey: key })
  assert.equal(delResult.status, 'deleted')
  assert.equal(deletedCalls.length, 1)
  assert.equal(deletedCalls[0].ifMatch, 'e1')
})

test('assist-core: 予約対象区分選択の凡例誤検知防止・#errcolumn判定・readonly入力と日付補完', () => {
  const sidebarLegend = el('div', { id: 'sidecolumn' }, [
    el('div', { id: 'examplebox' }, [], '予約できません 空きがありません 既に予約済み')
  ])
  const buildCalendarDoc = (errText = '') => makeDoc([
    el('div', { id: 'header' }, [sidebarLegend]),
    el('form', { id: 'formMain', name: 'yoyaku.CalendarStatusSelect.Form', action: '/ajisai/yoyaku/CalendarStatusSelect.cgi' }, [
      el('div', { id: 'errcolumn' }, [], errText),
      el('div', { id: 'mmaincolumn' }, [
        el('div', { class: 'kaikan_title' }, [], '磯上体育館'),
        el('input', { title: '選択中のジャンル', value: 'バドミントン' }),
        el('input', { title: '選択中の面数', value: '０１' }),
        el('table', { summary: '選択した施設・時間帯の空き状況を確認するための表。' }, [
          el('tr', {}, [el('td', { class: 'shisetu_name' }, [el('strong', {}, [], '競技場（練習利用）')])]),
          el('tr', {}, [el('th', {}, [], '時間帯'), el('th', { class: 'day' }, [], '1月12日')]),
          el('tr', {}, [
            el('td', { class: 'facmdstime' }, [], '09:00～11:00'),
            el('td', {}, [el('input', { name: 'checkYoyakuStatus', value: '281000_002_08_01_01_0106_20270112_1:1_1_0_1_0901_2_1_' })])
          ])
        ]),
        el('p', {}, [], '※面数を切り替えて空き状態などが表示されない施設は、ご指定の面数では申込できません。')
      ])
    ])
  ], { url: 'https://shisetsu-yoyaku.jp/ajisai/yoyaku/YoyakuResult.cgi' })

  assert.equal(detectAjisaiScreen(buildCalendarDoc('')), 'availability_calendar')
  assert.equal(detectAjisaiScreen(buildCalendarDoc('指定された空き枠は既に他の利用者に予約されました')), 'reserve_rejected')

  const completeDoc = makeDoc([
    el('div', { id: 'header' }, [sidebarLegend]),
    el('div', { id: 'errcolumn' }, [], ''),
    el('div', { id: 'mmaincolumn' }, [
      el('p', {}, [], '予約申込が完了しました。'),
      el('table', { summary: '予約内容詳細' }, [
        el('tr', {}, [el('th', {}, [], '施設名'), el('td', {}, [], '磯上体育館')])
      ])
    ])
  ])
  assert.equal(detectAjisaiScreen(completeDoc), 'reserve_complete')

  // 日付ヘッダがなくても checkYoyakuStatus の _YYYYMMDD_ と選択中ジャンルを拾う
  const calNoHeaderDoc = makeDoc([
    el('div', { class: 'kaikan_title' }, [], '磯上体育館'),
    el('input', { title: '選択中のジャンル', value: 'バドミントン' }),
    el('input', { title: '選択中の面数', value: '０１' }),
    el('table', { summary: '選択した施設・時間帯の空き状況を確認するための表。' }, [
      el('tr', {}, [el('td', { class: 'shisetu_name' }, [el('strong', {}, [], '競技場（練習利用）')])]),
      el('tr', {}, [
        el('td', { class: 'facmdstime' }, [], '11:00～13:00'),
        el('td', {}, [el('input', { name: 'checkYoyakuStatus', value: '281000_002_08_01_01_0106_20270121_2:2_1_0_1_1101_2_1_' })])
      ])
    ])
  ])
  const slots = extractSelectedSlotsFromCalendar(calNoHeaderDoc)
  assert.equal(slots.length, 1)
  assert.equal(slots[0].date, '2027-01-21')
  assert.equal(slots[0].genre, 'バドミントン （1面）')

  // readonly input を含む予約申込内容テーブルから値を抽出できる
  const inputContextDoc = makeDoc([
    el('table', {}, [
      el('tr', {}, [el('th', {}, [], 'ジャンル'), el('td', {}, [el('input', { type: 'text', value: 'バドミントン' })])]),
      el('tr', {}, [el('th', {}, [], '申込面数'), el('td', {}, [el('input', { type: 'text', value: '1' })], '面')]),
      el('tr', {}, [el('th', {}, [], '利用者名'), el('td', {}, [el('input', { type: 'text', value: 'テスト団体' })])]),
      el('tr', {}, [el('th', {}, [], '利用日'), el('td', {}, [], '2027年1月21日')]),
      el('tr', {}, [el('th', {}, [], '時間帯'), el('td', {}, [], '11:00～13:00')])
    ])
  ])
  const ctx = extractBookingContextFromPage(inputContextDoc)
  assert.equal(ctx.genre, 'バドミントン （1面）')
  assert.equal(ctx.riyoshaName, 'テスト団体')
  assert.equal(ctx.date, '2027-01-21')
})
