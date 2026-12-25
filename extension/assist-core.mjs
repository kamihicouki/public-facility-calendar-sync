const RESERVATION_NUMBER_LABEL_PATTERN = /(?:予約(?:番?号|No\.?)|受付番号|申込番号)\s*[:：]?\s*([A-Za-z0-9-]+)/i
const UNIQUE_KEY_ONCLICK_PATTERN = /oneClickSubmit\s*\(\s*['"]selectedYoyakuUniqKey['"]\s*,\s*['"]Enter['"]\s*,\s*['"]([^'"]+)['"]\s*\)/i
const CORRUPTED_NAME_PATTERN = /\?[ｧ-ﾝﾞﾟ]|\uFFFD/
const WEEKDAYS_JA = ['日', '月', '火', '水', '木', '金', '土']

const pad = n => String(n).padStart(2, '0')
const getText = node => String(node?.innerText ?? node?.textContent ?? '')
const compactSpaces = value => String(value ?? '').replace(/[ \u3000\t]+/g, ' ').trim()
const compactAll = value => String(value ?? '').normalize('NFKC').replace(/\s+/gu, '')

export function isReservationCompletionText(text) {
  const normalized = compactAll(text)
  return /(?:予約(?:申込|申し込み|手続き|登録)?|申込(?:み)?)(?:が|を)?(?:正常に)?完了(?:しました|いたしました)(?!か)/u.test(normalized)
}

export function isReservationRejectedText(text) {
  const normalized = compactAll(text)
  return /完了できません|完了していません|予約.*失敗|申込.*失敗|予約できません|既に.*予約|重複しています|空きがありません|上限を超え|(?:すでに|既に)(?:他の利用者|他の方)?(?:に|によって|により)?予約(?:されて|済み|済)|予約(?:が|を)?(?:できません|出来ません|受け付けられません|受付できません)|空き(?:枠|面数?)?が(?:ありません|なくなりました|不足しています)|他の利用者が先に予約|(?:指定|選択)された(?:枠|時間|日時|施設|面数)?.*(?:予約済み|空きがありません|空きがなくなりました|確保できません)/u.test(normalized)
}

export function isCancellationCompletionText(text) {
  const normalized = compactAll(text)
  const completionQuestion = /(?:予約取消完了|取消が完了しました|取消処理を完了しました).{0,32}(?:しますか|いたしますか|ですか|でしょうか|か(?:[。！？]|$))/u
  if (completionQuestion.test(normalized)) return false
  return /予約取消完了|取消が完了しました|取消処理を完了しました/u.test(normalized)
}

export function isCancellationRejectedText(text) {
  return /取消.*(?:できません|失敗)|キャンセル.*(?:できません|失敗)|予約.*(?:取消|キャンセル).*(?:エラー|失敗)/u.test(String(text ?? ''))
}

export function extractReservationNumberFromText(text) {
  const normalized = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (!normalized) return null
  const labeledMatch = normalized.match(RESERVATION_NUMBER_LABEL_PATTERN)
  if (labeledMatch?.[1]) return labeledMatch[1].trim()
  if (/^[A-Za-z0-9-]+$/.test(normalized)) return normalized
  return null
}

export function extractReservationNumber(doc) {
  if (!doc) return null
  for (const selector of ['.numbox', '[class*="numbox"]', '[id*="numbox"]']) {
    for (const el of doc.querySelectorAll?.(selector) || []) {
      const value = extractReservationNumberFromText(getText(el))
      if (value) return value
    }
  }
  const bodyText = getText(doc.body)
  const labeledMatch = bodyText.match(RESERVATION_NUMBER_LABEL_PATTERN)
  return labeledMatch?.[1]?.trim() || null
}

export function formatCanonicalReservationNumber(reservationId) {
  const raw = String(reservationId ?? '').trim()
  if (!raw) return null
  if (/^\d{4}-\d{5,8}$/.test(raw)) return raw
  const match = raw.match(/(?:^|_)(\d{4})_(\d{5,8})(?:_|$)/)
  return match ? `${match[1]}-${match[2]}` : null
}

export function extractUniqueKeyFromOnclick(onclick) {
  const match = String(onclick ?? '').match(UNIQUE_KEY_ONCLICK_PATTERN)
  return match?.[1] || ''
}

export function extractDisplayName(doc) {
  const raw = getText(doc?.body)
  const direct = raw.match(/利用者名[：:][ \u3000\t]*([^\r\n\t]+)/)?.[1]?.trim()
  if (direct) return direct
  const normalized = raw.normalize('NFKC')
  return normalized.match(/利用者名:\s*([^\r\n\t]+)/)?.[1]?.trim() || ''
}

export function isCorruptedUserName(value) {
  const text = String(value ?? '').trim()
  return !text || CORRUPTED_NAME_PATTERN.test(text)
}

function queryAll(root, selector) {
  return Array.from(root?.querySelectorAll?.(selector) || [])
}

function elementLabel(el) {
  if (!el) return ''
  const parts = [
    getText(el),
    el.getAttribute?.('value'),
    el.getAttribute?.('alt'),
    el.getAttribute?.('title')
  ]
  for (const img of queryAll(el, 'img')) {
    parts.push(img.getAttribute?.('alt'), img.getAttribute?.('title'))
  }
  return parts.filter(Boolean).join(' ').replace(/\s+/g, '')
}

export function findPopupOkButton(doc) {
  return doc?.querySelector?.('input#popup_ok, a#popup_ok, button#popup_ok') || null
}

export function findNextButton(doc) {
  if (!doc) return null
  const pagerSubmit = queryAll(doc, '#pagerbox a[onclick*="isSubmitDataSet"]')
  if (pagerSubmit.length) return pagerSubmit[pagerSubmit.length - 1]
  const enterLinks = queryAll(doc, 'a[onclick*="isSubmitDataSet(\'Enter\')"]')
  if (enterLinks.length) return enterLinks[enterLinks.length - 1]
  const pagerLinks = queryAll(doc, '#pagerbox a')
  return pagerLinks.find(a => elementLabel(a).includes('次に進む')) || null
}

export function findAgreementControl(doc) {
  if (!doc) return null
  const img = doc.querySelector?.('#img_chkRiyoKiyaku')
  if (img) {
    const parentLink = img.closest?.('a') || (img.parentElement?.tagName?.toLowerCase() === 'a' ? img.parentElement : null)
    return parentLink || img
  }
  const textarea = doc.querySelector?.('textarea[name="txtAgreement"]')
  let sibling = textarea?.nextElementSibling
  while (sibling) {
    if (sibling.tagName?.toLowerCase() === 'a') return sibling
    sibling = sibling.nextElementSibling
  }
  return doc.querySelector?.('input[name*="RiyoKiyaku"]') || null
}

export function findReserveConfirmButton(doc) {
  if (!doc) return null
  return doc.querySelector?.('.centered-paranemic-ul-div ul li a[onclick*="isSubmitDataSetConfirm"]') ||
    doc.querySelector?.('a[onclick*="isSubmitDataSetConfirm"]') ||
    null
}

export function findCancelButton(doc) {
  if (!doc) return null
  const inputBtn = doc.querySelector?.('input[value="予約取消"]')
  if (inputBtn) return inputBtn
  const imgBtn = doc.querySelector?.('img[alt*="予約取消"]')
  if (imgBtn) {
    const parentLink = imgBtn.closest?.('a') || (imgBtn.parentElement?.tagName?.toLowerCase() === 'a' ? imgBtn.parentElement : null)
    return parentLink || imgBtn
  }
  return queryAll(doc, 'a').find(a => elementLabel(a).includes('予約取消')) || null
}

export function findSameConditionButton(doc) {
  return doc?.querySelector?.('a[onclick*="isSubmitDataSet(\'StatusSelect\')"]') || null
}

function getErrorColumnText(doc) {
  return compactSpaces(getText(doc?.querySelector?.('#errcolumn')))
}

function getMainContentText(doc) {
  const errEl = doc?.querySelector?.('#errcolumn')
  const mainEl = doc?.querySelector?.('#mmaincolumn')
  if (errEl || mainEl) {
    return [errEl, doc?.querySelector?.('#hmaincolumn'), mainEl]
      .filter(Boolean)
      .map(getText)
      .join('\n')
  }
  return getText(doc?.body)
}

export function detectAjisaiScreen(doc, url = '') {
  if (!doc) return 'unknown'
  const bodyText = getText(doc.body)
  const normalizedBody = bodyText.normalize('NFKC')
  const href = String(url || doc.URL || '')

  if ((doc.querySelector?.('form#formMain [name="txtRiyoshaCode"]') &&
      doc.querySelector?.('form#formMain [name="txtPassWord"]')) ||
      doc.querySelector?.('input[type="password"]')) {
    return 'login'
  }
  if (normalizedBody.includes('現在、一時停止中です。')) return 'pause'

  const errText = getErrorColumnText(doc)
  if (errText) {
    if (isCancellationRejectedText(errText)) return 'cancel_rejected'
    if (isReservationRejectedText(errText)) return 'reserve_rejected'
  }

  const hasAgreement = Boolean(doc.querySelector?.('#img_chkRiyoKiyaku') || doc.querySelector?.('textarea[name="txtAgreement"]'))
  const hasConfirm = Boolean(doc.querySelector?.('a[onclick*="isSubmitDataSetConfirm"]'))
  if (hasAgreement && (hasConfirm || href.includes('ShinseiEntry.cgi'))) return 'agreement_confirm'
  if (doc.querySelector?.('input[name="numberOfRiyosha"]')) return 'people_input'
  if (doc.querySelector?.('input[name="checkYoyakuStatus"]') ||
      doc.querySelector?.('table[summary*="空き状況を確認するための表"]') ||
      doc.querySelector?.('input[type="image"][src*="btn_aki.gif"]') ||
      doc.querySelector?.('form[name="yoyaku.CalendarStatusSelect.Form"]')) {
    return 'availability_calendar'
  }
  const hasDetail = Boolean(doc.querySelector?.('table[summary="予約内容詳細"]'))
  const hasList = Boolean(doc.querySelector?.('table[summary="予約一覧検索結果"]'))
  if (hasList || doc.querySelector?.('form[name="yoyaku.RiyoshaYoyakuList.Form"]')) return 'reservation_list'

  const mainText = getMainContentText(doc)
  if (isCancellationRejectedText(mainText)) return 'cancel_rejected'
  if (isReservationRejectedText(mainText)) return 'reserve_rejected'
  if (isCancellationCompletionText(mainText)) return 'cancel_complete'
  if (isReservationCompletionText(mainText)) return 'reserve_complete'

  if (hasDetail && !hasList) return 'reservation_detail'
  if (findPopupOkButton(doc)) return 'popup_confirm'
  if (doc.querySelector?.('a[onclick*="YoyakuQuery"]') || doc.querySelector?.('a[onclick*="BackToMenu"]')) return 'menu'
  return 'unknown'
}

function normalizeDateString(raw, fallbackYear = null, displayedMonth = null) {
  const text = String(raw ?? '').normalize('NFKC').replace(/\s+/g, '')
  const jpMatch = text.match(/(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日/)
  if (jpMatch) {
    const month = Number.parseInt(jpMatch[2], 10)
    const day = Number.parseInt(jpMatch[3], 10)
    let year = jpMatch[1] ? Number.parseInt(jpMatch[1], 10) : fallbackYear
    if (!jpMatch[1] && Number.isInteger(year) && Number.isInteger(displayedMonth)) {
      if (displayedMonth === 12 && month === 1) year += 1
      else if (displayedMonth === 1 && month === 12) year -= 1
    }
    if (!Number.isInteger(year) || month < 1 || month > 12 || day < 1 || day > 31) return ''
    return `${year}-${pad(month)}-${pad(day)}`
  }
  const isoMatch = text.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/)
  if (!isoMatch) return ''
  const year = Number.parseInt(isoMatch[1], 10)
  const month = Number.parseInt(isoMatch[2], 10)
  const day = Number.parseInt(isoMatch[3], 10)
  if (month < 1 || month > 12 || day < 1 || day > 31) return ''
  return `${year}-${pad(month)}-${pad(day)}`
}

function parseTimeRange(raw) {
  const normalized = String(raw ?? '').normalize('NFKC').replace(/\s+/g, '')
  const match = normalized.match(/(\d{1,2}):([0-5]\d)[~〜～\-－](\d{1,2}):([0-5]\d)/)
  if (!match) return null
  const start = `${pad(Number.parseInt(match[1], 10))}:${match[2]}`
  const end = `${pad(Number.parseInt(match[3], 10))}:${match[4]}`
  if (start >= end || end > '24:00') return null
  return { start, end, timeLabel: `${start}～ ${end}` }
}

function isSelectedControlValue(value) {
  const v = String(value ?? '').trim().toLowerCase()
  return Boolean(v && v !== '0' && v !== 'false' && v !== 'off')
}

function getSelectedCourtCount(doc) {
  const applied = doc?.querySelector?.('input[title="選択中の面数"]')
  const select = doc?.querySelector?.('select[name="searchTaiMensu"]')
  const raw = applied?.value ?? select?.value ?? ''
  const match = String(raw).normalize('NFKC').match(/\d+/)
  if (!match) return ''
  const count = Number.parseInt(match[0], 10)
  return count > 0 ? String(count) : ''
}

export function extractSelectedSlotsFromCalendar(doc) {
  if (!doc) return []
  const yearControl = doc.querySelector?.('[name="optYear"], #optYear, [name="dispDateYear"]')
  const monthControl = doc.querySelector?.('[name="optMonth"], #optMonth, [name="dispDateMonth"]')
  const displayedYear = Number.parseInt(String(yearControl?.value ?? '').normalize('NFKC').trim(), 10)
  const displayedMonth = Number.parseInt(String(monthControl?.value ?? '').normalize('NFKC').trim(), 10)
  const courtCount = getSelectedCourtCount(doc)
  const selectedGenre = compactSpaces(doc.querySelector?.('input[title="選択中のジャンル"]')?.value || '')
  const genre = selectedGenre && courtCount
    ? `${selectedGenre} （${courtCount}面）`
    : (selectedGenre || (courtCount ? `（${courtCount}面）` : ''))
  const riyoshaName = extractDisplayName(doc)
  const slots = []

  const extractDateFromStatusValue = value => {
    const match = String(value ?? '').match(/_(\d{4})(\d{2})(\d{2})_/)
    return match ? `${match[1]}-${match[2]}-${match[3]}` : ''
  }

  const facilityContainers = queryAll(doc, '.kaikan_title')
  const facilityNames = facilityContainers.map(el => compactSpaces(getText(el.querySelector?.('.fontM') || el)))
  const tables = queryAll(doc, 'table[summary*="空き状況を確認するための表"]')

  const inspectTable = (table, facilityFallback) => {
    let currentRoom = ''
    let dateHeaders = []
    for (const tr of queryAll(table, 'tr')) {
      const roomEl = tr.querySelector?.('.shisetu_name strong') || tr.querySelector?.('.shisetu_name')
      if (roomEl) currentRoom = compactSpaces(getText(roomEl))

      const dayCells = queryAll(tr, '.day')
      if (dayCells.length) {
        const allCells = queryAll(tr, 'th, td')
        dateHeaders = allCells.map(cell => {
          const dayNode = cell.classList?.contains?.('day') ? cell : cell.querySelector?.('.day')
          return dayNode ? normalizeDateString(getText(dayNode), Number.isInteger(displayedYear) ? displayedYear : null, Number.isInteger(displayedMonth) ? displayedMonth : null) : ''
        })
        continue
      }

      const cells = queryAll(tr, 'td, th')
      if (!cells.length) continue
      const timeNode = tr.querySelector?.('.facmdstime')
      const timeInfo = timeNode ? parseTimeRange(getText(timeNode)) : null
      if (!timeInfo) continue

      cells.forEach((cell, colIndex) => {
        const selectedStatusInputs = queryAll(cell, 'input[name="checkYoyakuStatus"]').filter(el => isSelectedControlValue(el.value))
        const hasChecked = queryAll(cell, 'input[type="checkbox"], input[type="radio"]').some(el => Boolean(el.checked))
        if (!selectedStatusInputs.length && !hasChecked) return

        const place = currentRoom ? `${facilityFallback} / ${currentRoom}` : facilityFallback
        const fallbackDate = selectedStatusInputs.map(el => extractDateFromStatusValue(el.value)).find(Boolean) || ''
        const date = dateHeaders[colIndex] || fallbackDate
        slots.push({
          date,
          month: date ? date.slice(0, 7).replace('-', '') : '',
          start: timeInfo.start,
          end: timeInfo.end,
          timeLabel: timeInfo.timeLabel,
          place,
          genre,
          courtCount,
          riyoshaName
        })
      })
    }
  }

  tables.forEach((table, index) => {
    inspectTable(table, facilityNames[index] || facilityNames[0] || '')
  })

  if (!slots.length) {
    const selectedInputs = queryAll(doc, 'input[name="checkYoyakuStatus"]').filter(el => isSelectedControlValue(el.value))
    if (selectedInputs.length) {
      const fallbackDate = selectedInputs.map(el => extractDateFromStatusValue(el.value)).find(Boolean) || ''
      slots.push({
        date: fallbackDate,
        month: fallbackDate ? fallbackDate.slice(0, 7).replace('-', '') : '',
        start: '',
        end: '',
        timeLabel: '',
        place: facilityNames[0] || '',
        genre,
        courtCount,
        riyoshaName
      })
    }
  }

  return slots
}

function readCellValueWithControls(cell) {
  const rawText = compactSpaces(getText(cell))
  const controlValues = []
  for (const ctrl of queryAll(cell, 'input, select')) {
    const tag = String(ctrl.tagName || '').toLowerCase()
    const type = String(ctrl.type || ctrl.getAttribute?.('type') || '').toLowerCase()
    if (tag === 'input' && ['hidden', 'button', 'submit', 'image', 'checkbox', 'radio'].includes(type)) continue
    let val = ''
    if (tag === 'select') {
      const selected = ctrl.selectedOptions?.[0] || Array.from(ctrl.options || []).find(o => o.selected || String(o.value) === String(ctrl.value))
      val = compactSpaces(selected?.textContent ?? selected?.text ?? ctrl.value ?? '')
    } else {
      val = compactSpaces(ctrl.value ?? ctrl.getAttribute?.('value') ?? '')
    }
    if (val && !rawText.includes(val) && !controlValues.includes(val)) {
      controlValues.push(val)
    }
  }
  if (!controlValues.length) return rawText
  return compactSpaces(`${controlValues.join(' ')} ${rawText}`)
}

function readLabelValuePairs(doc) {
  const pairs = []
  for (const tr of queryAll(doc, 'tr')) {
    const cells = queryAll(tr, 'th, td')
    for (let i = 0; i < cells.length - 1; i++) {
      const label = compactSpaces(getText(cells[i])).replace(/[：:]+$/, '')
      const value = readCellValueWithControls(cells[i + 1])
      if (label && value) pairs.push([label, value])
    }
  }
  return pairs
}

function findPairValue(pairs, pattern) {
  return pairs.find(([label]) => pattern.test(label))?.[1] || ''
}

function parseFeeText(raw) {
  const text = compactSpaces(raw)
  if (!text) return ''
  const lines = String(raw).split(/\r?\n+/).map(compactSpaces).filter(Boolean)
  if (lines.length > 1) return lines.join('\n')
  return text
}

function parseApplicationDateValue(raw) {
  const match = String(raw ?? '').normalize('NFKC').match(/(\d{4})\s*年\s*0?(\d{1,2})\s*月\s*0?(\d{1,2})\s*日(?:\s*[（(]\s*([日月火水木金土])\s*[）)])?/)
  if (!match) return ''
  const [, y, m, d, wd] = match
  const month = Number.parseInt(m, 10)
  const day = Number.parseInt(d, 10)
  if (month < 1 || month > 12 || day < 1 || day > 31) return ''
  return `${y}年${month}月${day}日${wd ? `(${wd})` : ''}`
}

function extractContextFromRoot(doc, root) {
  const pairs = readLabelValuePairs(root)
  const bodyText = getText(root)
  const fullBodyText = getText(doc?.body)
  const keyInput = doc?.querySelector?.('input[name="selectedYoyakuUniqKey"]')
  const selectedYoyakuUniqKey = String(keyInput?.value || '').trim()
  const reservationNumber = extractReservationNumber(doc) || ''
  const riyoshaName = extractDisplayName(doc) || findPairValue(pairs, /^利用者名$/)

  const rawDate = findPairValue(pairs, /^(?:利用日|予約日|日時)$/) ||
    (bodyText.match(/\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日/)?.[0] || '')
  const date = normalizeDateString(rawDate)

  const rawTime = findPairValue(pairs, /^(?:時間|時間帯|利用時間|区分)$/) || bodyText
  const timeInfo = parseTimeRange(rawTime)

  const facility = findPairValue(pairs, /^(?:施設名?|場所)$/) || compactSpaces(getText(doc?.querySelector?.('.kaikan_title')))
  const room = findPairValue(pairs, /^(?:室場名?|部屋名?|室名|利用施設)$/) || compactSpaces(getText(doc?.querySelector?.('.shisetu_name')))
  const place = facility && room && !facility.includes(room) ? `${facility} / ${room}` : (facility || room)

  const genreRaw = findPairValue(pairs, /^(?:利用目的|種目|ジャンル|追加情報)$/)
  const courtPair = findPairValue(pairs, /^(?:申込面数|面数)$/)
  const courtMatch = courtPair.normalize('NFKC').match(/([0-9]+)/) || bodyText.normalize('NFKC').match(/([0-9]+)\s*面/)
  let genre = genreRaw
  if (!genre && courtMatch) genre = `（${courtMatch[1]}面）`
  else if (genre && courtMatch && !/[０-９0-9]+\s*面/.test(genre)) genre = `${genre} （${courtMatch[1]}面）`

  const feeRaw = findPairValue(pairs, /^(?:利用料金|料金|使用料)$/) ||
    (bodyText.normalize('NFKC').match(/[0-9,]+\s*円/)?.[0] || '')
  const fee = parseFeeText(feeRaw)

  const appDateRaw = findPairValue(pairs, /^申込日$/) ||
    (fullBodyText.match(/申込日\s*[：:]\s*\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日(?:\s*[（(]\s*[日月火水木金土]\s*[）)])?/)?.[0] || '')
  const applicationDate = parseApplicationDateValue(appDateRaw)

  return {
    selectedYoyakuUniqKey,
    reservationNumber,
    riyoshaName,
    date,
    month: date ? date.slice(0, 7).replace('-', '') : '',
    start: timeInfo?.start || '',
    end: timeInfo?.end || '',
    timeLabel: timeInfo?.timeLabel || '',
    place,
    genre,
    fee,
    applicationDate
  }
}

export function extractBookingContextFromPage(doc) {
  if (!doc) return {}
  return extractContextFromRoot(doc, doc.body || doc)
}

export function extractReservationRowFromList(tr, displayName = '') {
  if (!tr) return null
  const cells = queryAll(tr, 'td')
  if (cells.length < 5) return null
  const onclick = tr.getAttribute?.('onclick') || ''
  const selectedYoyakuUniqKey = extractUniqueKeyFromOnclick(onclick)
  const rawDate = getText(cells[0]).split('\n')[0]
  const date = normalizeDateString(rawDate)
  const placeLines = getText(cells[1]).split(/\r?\n+/).map(compactSpaces).filter(Boolean)
  const cancelled = placeLines.some(line => line.includes('【取消済み】'))
  const place = placeLines.filter(line => !line.includes('【取消済み】')).join(' / ')
  const timeInfo = parseTimeRange(getText(cells[2]))
  const genre = compactSpaces(getText(cells[3]))
  const fee = getText(cells[4]).split(/\r?\n+/).map(compactSpaces).filter(Boolean).join('\n')

  return {
    selectedYoyakuUniqKey,
    date,
    month: date ? date.slice(0, 7).replace('-', '') : '',
    start: timeInfo?.start || '',
    end: timeInfo?.end || '',
    timeLabel: timeInfo?.timeLabel || '',
    place,
    genre,
    fee,
    riyoshaName: compactSpaces(displayName),
    cancelled
  }
}

export function extractReservationDetailFromPage(doc) {
  if (!doc) return {}
  const detailTable = doc.querySelector?.('table[summary="予約内容詳細"]')
  const root = detailTable || doc.body || doc
  const context = extractContextFromRoot(doc, root)
  if (!context.selectedYoyakuUniqKey) {
    const keyInput = doc.querySelector?.('input[name="selectedYoyakuUniqKey"]')
    context.selectedYoyakuUniqKey = String(keyInput?.value || '').trim()
  }
  if (!context.reservationNumber) {
    context.reservationNumber = extractReservationNumber(doc) || formatCanonicalReservationNumber(context.selectedYoyakuUniqKey) || ''
  }
  if (!context.riyoshaName) context.riyoshaName = extractDisplayName(doc)
  return context
}

export function mergeReservationContext(base = {}, incoming = {}) {
  const merged = { ...(base && typeof base === 'object' ? base : {}) }
  if (!incoming || typeof incoming !== 'object') return merged
  for (const [key, value] of Object.entries(incoming)) {
    if (value === undefined || value === null || value === '') continue
    if (key === 'riyoshaName' && isCorruptedUserName(value) && merged.riyoshaName && !isCorruptedUserName(merged.riyoshaName)) {
      continue
    }
    merged[key] = value
  }
  if (!merged.month && merged.date && /^\d{4}-\d{2}-\d{2}$/.test(merged.date)) {
    merged.month = merged.date.slice(0, 7).replace('-', '')
  }
  return merged
}

export function formatJstApplicationDate(date = new Date()) {
  const jst = new Date(date.getTime() + 9 * 3600000)
  const y = jst.getUTCFullYear()
  const m = jst.getUTCMonth() + 1
  const d = jst.getUTCDate()
  const wd = WEEKDAYS_JA[jst.getUTCDay()]
  return `${y}年${m}月${d}日(${wd})`
}

export function buildReservationRecord(context = {}, now = new Date()) {
  const date = context.date || ''
  const month = context.month || (date ? date.slice(0, 7).replace('-', '') : '')
  const start = context.start || ''
  const end = context.end || ''
  const timeLabel = context.timeLabel || (start && end ? `${start}～ ${end}` : '')
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date)
  const validStart = /^\d{2}:\d{2}$/.test(start)
  const validEnd = /^\d{2}:\d{2}$/.test(end)
  const from = validDate && validStart ? new Date(`${date}T${start}:00+09:00`).toISOString() : ''
  const to = validDate && validEnd ? new Date(`${date}T${end}:00+09:00`).toISOString() : ''
  const selectedYoyakuUniqKey = String(context.selectedYoyakuUniqKey || '').trim()
  const reservationNumber = String(context.reservationNumber || '').trim() ||
    formatCanonicalReservationNumber(selectedYoyakuUniqKey) || ''
  const reservationId = selectedYoyakuUniqKey || reservationNumber
  const riyoshaName = isCorruptedUserName(context.riyoshaName) ? '' : compactSpaces(context.riyoshaName)

  return {
    siteId: 'ajisai',
    selectedYoyakuUniqKey,
    reservationId,
    reservationNumber,
    riyoshaName,
    applicationDate: context.applicationDate || formatJstApplicationDate(now),
    fee: context.fee || '',
    date,
    month,
    start,
    end,
    from,
    to,
    timeLabel,
    place: compactSpaces(context.place || ''),
    genre: compactSpaces(context.genre || '')
  }
}
