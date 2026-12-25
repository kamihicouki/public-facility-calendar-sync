import { accountTag, fields, protectedTitle, reservationTitle } from './calendar.mjs'
import { formatCanonicalReservationNumber } from './assist-core.mjs'
import { lines } from './format.mjs'

const norm = s => String(s ?? '').normalize('NFKC').replace(/[\s/・]/g, '')
const jstMonthOf = value => {
  const ms = Date.parse(value)
  if (!Number.isFinite(ms)) return ''
  return new Date(ms + 9 * 3600000).toISOString().slice(0, 7).replace('-', '')
}

function descriptionValue(description, key) {
  const entry = lines.find(([name]) => name === key)
  if (!entry) return ''
  const prefix = entry[1]
  return String(description ?? '').split(/\r?\n/).find(line => line.startsWith(prefix))?.slice(prefix.length).trim() || ''
}

function eventStartMs(event) {
  return Date.parse(event?.start?.dateTime || (event?.start?.date ? `${event.start.date}T00:00:00+09:00` : ''))
}

function eventEndMs(event) {
  return Date.parse(event?.end?.dateTime || (event?.end?.date ? `${event.end.date}T00:00:00+09:00` : ''))
}

function eventMonth(event) {
  if (event?.start?.date) return event.start.date.slice(0, 7).replace('-', '')
  return jstMonthOf(event?.start?.dateTime)
}

function resolveTargetMonth(record, now = new Date()) {
  if (/^\d{6}$/.test(String(record?.month || ''))) return String(record.month)
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(record?.date || ''))) return record.date.slice(0, 7).replace('-', '')
  const keyPrefix = String(record?.selectedYoyakuUniqKey || '').match(/^(\d{6})_/)?.[1]
  if (keyPrefix) return keyPrefix
  return new Date(now.getTime() + 9 * 3600000).toISOString().slice(0, 7).replace('-', '')
}

export async function computeReservationEventId(key, siteId = 'ajisai') {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${siteId}-v1:${key}`))
  return 'a1' + Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, '0')).join('')
}

export async function syncBookedReservation(api, calendarId, record, now = new Date()) {
  if (!calendarId) throw Error('同期先カレンダーが未設定です。')
  if (!record?.date || !record?.from || !record?.to || !record?.place) {
    throw Error('予約情報（日付・時間・施設）が不足しているため即時反映できませんでした。')
  }
  const siteId = record.siteId || 'ajisai'
  const account = await accountTag(siteId, calendarId, record.riyoshaName || '')
  const uniqKey = String(record.selectedYoyakuUniqKey || '').trim()

  if (uniqKey) {
    const id = await computeReservationEventId(uniqKey, siteId)
    const reservation = {
      ...record,
      id,
      siteId,
      reservationId: uniqKey,
      account
    }
    try {
      const created = await api.write(calendarId, { reservation }, 'create')
      return {
        status: 'created',
        eventId: created?.id || id,
        summary: created?.summary || reservationTitle(reservation)
      }
    } catch (err) {
      if (String(err?.message || '').includes(' 409 ')) {
        return { status: 'already_exists', eventId: id, summary: reservationTitle(reservation) }
      }
      throw err
    }
  }

  const month = resolveTargetMonth(record, now)
  const reservation = {
    ...record,
    siteId,
    reservationId: record.reservationNumber || record.reservationId || '',
    account
  }
  const expected = fields(reservation)
  const existingEvents = await api.events(calendarId, [month])
  const live = existingEvents.filter(e => e.status !== 'cancelled')
  const duplicate = live.find(e => {
    const priv = e.extendedProperties?.private || {}
    if (record.reservationNumber && priv.assistReservationNumber === record.reservationNumber) return true
    if (record.reservationNumber && descriptionValue(e.description, 'reservationId') === record.reservationNumber) return true
    const sameTimes = eventStartMs(e) === Date.parse(record.from) && eventEndMs(e) === Date.parse(record.to)
    return sameTimes && norm(e.summary) === norm(expected.summary) &&
      (!e.location || norm(e.location) === norm(expected.location))
  })
  if (duplicate) {
    return { status: 'already_exists', eventId: duplicate.id, summary: duplicate.summary || expected.summary }
  }

  const privateProps = {
    facilitySite: siteId,
    facilityAccount: account,
    assistCreated: 'v1'
  }
  if (record.reservationNumber) privateProps.assistReservationNumber = record.reservationNumber

  const created = await api.createRaw(calendarId, {
    ...expected,
    extendedProperties: { private: privateProps }
  })
  return {
    status: 'created',
    eventId: created?.id || '',
    summary: created?.summary || expected.summary
  }
}

export function findEventToDeleteForCancellation(events, cancelRecord = {}, deterministicId = '') {
  const live = (Array.isArray(events) ? events : []).filter(e => e && e.status !== 'cancelled')
  const uniqKey = String(cancelRecord.selectedYoyakuUniqKey || cancelRecord.reservationId || '').trim()
  const canonicalNumber = String(cancelRecord.reservationNumber || '').trim() ||
    formatCanonicalReservationNumber(uniqKey) || ''

  const resolveCandidates = candidates => {
    if (!candidates.length) return null
    const protectedHit = candidates.find(protectedTitle)
    if (candidates.length === 1) {
      return protectedHit ? { status: 'protected', event: protectedHit } : { status: 'matched', event: candidates[0] }
    }
    const unprotected = candidates.filter(e => !protectedTitle(e))
    if (!unprotected.length) return { status: 'protected', event: protectedHit }
    return { status: 'ambiguous', count: candidates.length }
  }

  // Tier 1: Deterministic event ID or ajisaiId private property
  if (deterministicId) {
    const tier1 = live.filter(e => e.id === deterministicId || e.extendedProperties?.private?.ajisaiId === deterministicId)
    const resolved = resolveCandidates(tier1)
    if (resolved) return resolved
  }

  // Tier 2: Raw selectedYoyakuUniqKey or canonical reservation number (YYYY-NNNNNN)
  if (uniqKey || canonicalNumber) {
    const tier2 = live.filter(e => {
      const descId = descriptionValue(e.description, 'reservationId')
      const privNum = e.extendedProperties?.private?.assistReservationNumber || ''
      if (uniqKey && descId === uniqKey) return true
      if (canonicalNumber && (descId === canonicalNumber || privNum === canonicalNumber)) return true
      return false
    })
    const resolved = resolveCandidates(tier2)
    if (resolved) return resolved
  }

  // Tier 3: Unique exact timestamp + facility name fallback
  if (cancelRecord.from && cancelRecord.to && cancelRecord.place) {
    const fromMs = Date.parse(cancelRecord.from)
    const toMs = Date.parse(cancelRecord.to)
    const facility = norm(String(cancelRecord.place).split(' / ')[0])
    if (Number.isFinite(fromMs) && Number.isFinite(toMs) && facility) {
      const tier3 = live.filter(e => {
        if (eventStartMs(e) !== fromMs || eventEndMs(e) !== toMs) return false
        const target = norm([e.location, e.summary, e.description].filter(Boolean).join(' '))
        return target.includes(facility)
      })
      const resolved = resolveCandidates(tier3)
      if (resolved) return resolved
    }
  }

  return { status: 'not_found' }
}

export async function syncCancelledReservation(api, calendarId, cancelRecord, now = new Date()) {
  if (!calendarId) throw Error('同期先カレンダーが未設定です。')
  const siteId = cancelRecord?.siteId || 'ajisai'
  const uniqKey = String(cancelRecord?.selectedYoyakuUniqKey || '').trim()
  const deterministicId = uniqKey ? await computeReservationEventId(uniqKey, siteId) : ''
  const month = resolveTargetMonth(cancelRecord, now)
  const events = await api.events(calendarId, [month])
  const match = findEventToDeleteForCancellation(events, cancelRecord, deterministicId)
  if (match.status !== 'matched') return match

  const targetMonth = eventMonth(match.event) || month
  await api.remove(calendarId, match.event, [targetMonth])
  return {
    status: 'deleted',
    eventId: match.event.id,
    summary: match.event.summary || ''
  }
}
