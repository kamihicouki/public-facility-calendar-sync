import { google } from './calendar.mjs'
import { appendCapture } from './dom-capture.mjs'
import { syncBookedReservation, syncCancelledReservation } from './instant-sync.mjs'
import { DEFAULT_SETTINGS, STORAGE_KEYS, normalizeSettings } from './settings.mjs'

const WORKFLOW_TTL_MS = 15 * 60 * 1000
const MAX_LOGS = 30
const MAX_CAPTURES = 30
const MAX_PENDING = 50
const AJISAI_ROOT = 'https://shisetsu-yoyaku.jp/ajisai/'

async function loadSettings() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS)
  return normalizeSettings(data[STORAGE_KEYS.SETTINGS])
}

async function loadWorkflows() {
  const data = await chrome.storage.session.get(STORAGE_KEYS.SESSION_WORKFLOWS)
  const raw = data[STORAGE_KEYS.SESSION_WORKFLOWS]
  const workflows = raw && typeof raw === 'object' ? { ...raw } : {}
  const now = Date.now()
  let pruned = false
  for (const [tabKey, wf] of Object.entries(workflows)) {
    const updatedAt = Number(wf?.updatedAt)
    if (!Number.isFinite(updatedAt) || now - updatedAt > WORKFLOW_TTL_MS) {
      delete workflows[tabKey]
      pruned = true
    }
  }
  if (pruned) {
    await chrome.storage.session.set({ [STORAGE_KEYS.SESSION_WORKFLOWS]: workflows })
  }
  return workflows
}

async function saveWorkflow(tabId, workflow) {
  if (!Number.isInteger(tabId)) return null
  const workflows = await loadWorkflows()
  const entry = { ...(workflow && typeof workflow === 'object' ? workflow : {}), updatedAt: Date.now() }
  workflows[String(tabId)] = entry
  await chrome.storage.session.set({ [STORAGE_KEYS.SESSION_WORKFLOWS]: workflows })
  return entry
}

async function clearWorkflow(tabId) {
  if (!Number.isInteger(tabId)) return
  const workflows = await loadWorkflows()
  if (Object.hasOwn(workflows, String(tabId))) {
    delete workflows[String(tabId)]
    await chrome.storage.session.set({ [STORAGE_KEYS.SESSION_WORKFLOWS]: workflows })
  }
}

async function appendLog(entry) {
  const data = await chrome.storage.local.get(STORAGE_KEYS.ACTIVITY_LOG)
  const list = Array.isArray(data[STORAGE_KEYS.ACTIVITY_LOG]) ? data[STORAGE_KEYS.ACTIVITY_LOG] : []
  const next = [{
    at: entry.at || new Date().toISOString(),
    kind: entry.kind || 'info',
    status: entry.status || 'info',
    summary: String(entry.summary || '').slice(0, 140),
    detail: String(entry.detail || '').slice(0, 400)
  }, ...list].slice(0, MAX_LOGS)
  await chrome.storage.local.set({ [STORAGE_KEYS.ACTIVITY_LOG]: next })
}

async function updateBadgeForQueue(queue) {
  if (queue.length > 0) {
    await chrome.action.setBadgeBackgroundColor({ color: '#b53828' })
    await chrome.action.setBadgeText({ text: '!' })
  } else {
    await chrome.action.setBadgeText({ text: '' })
  }
}

async function enqueuePending(item) {
  const data = await chrome.storage.local.get(STORAGE_KEYS.PENDING_QUEUE)
  const queue = Array.isArray(data[STORAGE_KEYS.PENDING_QUEUE]) ? data[STORAGE_KEYS.PENDING_QUEUE] : []
  const next = [{
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    queuedAt: new Date().toISOString(),
    kind: item.kind,
    calendarId: item.calendarId || '',
    record: item.record,
    error: String(item.error || '').slice(0, 240)
  }, ...queue].slice(0, MAX_PENDING)
  await chrome.storage.local.set({ [STORAGE_KEYS.PENDING_QUEUE]: next })
  await updateBadgeForQueue(next)
}

async function saveCapture(snapshot) {
  const data = await chrome.storage.local.get(STORAGE_KEYS.CAPTURES)
  const next = appendCapture(data[STORAGE_KEYS.CAPTURES], snapshot, MAX_CAPTURES)
  await chrome.storage.local.set({ [STORAGE_KEYS.CAPTURES]: next })
  return next
}

async function getAuthToken(interactive = false) {
  const result = await chrome.identity.getAuthToken({ interactive })
  const token = typeof result === 'string' ? result : result?.token
  if (!token) throw Error('Google 認証トークンを取得できませんでした。サイドパネルから再接続してください。')
  return token
}

async function executeInstantCalendarOp(kind, calendarId, record, { interactive = false } = {}) {
  const run = async token => {
    const api = google(token)
    return kind === 'cancel'
      ? syncCancelledReservation(api, calendarId, record)
      : syncBookedReservation(api, calendarId, record)
  }
  const token = await getAuthToken(interactive)
  try {
    return await run(token)
  } catch (err) {
    if (String(err?.message || '').includes('401')) {
      await chrome.identity.removeCachedAuthToken({ token }).catch(() => {})
      const freshToken = await getAuthToken(interactive)
      return await run(freshToken)
    }
    throw err
  }
}

function summarizeRecord(record) {
  const parts = [record?.date, record?.timeLabel || [record?.start, record?.end].filter(Boolean).join('–'), record?.place]
    .filter(Boolean)
  return parts.join(' ') || record?.reservationNumber || record?.selectedYoyakuUniqKey || '予約'
}

async function handleCompletionEvent(kind, record) {
  const settings = await loadSettings()
  const label = kind === 'cancel' ? '取消' : '予約'
  const recordLabel = summarizeRecord(record)

  if (!settings.instantSyncEnabled) {
    await appendLog({ kind, status: 'disabled', summary: `${label}確定（即時反映オフ）`, detail: recordLabel })
    return { ok: true, status: 'disabled', message: '即時カレンダー反映はオフになっています。' }
  }

  if (!settings.calendarId) {
    const message = '同期先カレンダーが未設定のため保留しました。サイドパネルで接続・選択してください。'
    await enqueuePending({ kind, calendarId: '', record, error: message })
    await appendLog({ kind, status: 'queued', summary: `${label}即時反映を保留`, detail: `${recordLabel} / ${message}` })
    return { ok: false, status: 'no_calendar', message }
  }

  try {
    const result = await executeInstantCalendarOp(kind, settings.calendarId, record, { interactive: false })
    await appendLog({
      kind,
      status: result.status,
      summary: `${label}: ${result.status}`,
      detail: `${result.summary || recordLabel}`
    })
    return { ok: true, ...result }
  } catch (err) {
    const message = err?.message || 'Google カレンダーへの反映に失敗しました。'
    await enqueuePending({ kind, calendarId: settings.calendarId, record, error: message })
    await appendLog({ kind, status: 'error', summary: `${label}即時反映に失敗（再試行保留）`, detail: `${recordLabel} / ${message}` })
    return { ok: false, status: 'queued', error: message }
  }
}

async function retryPendingQueue(interactive = true) {
  const settings = await loadSettings()
  const data = await chrome.storage.local.get(STORAGE_KEYS.PENDING_QUEUE)
  const queue = Array.isArray(data[STORAGE_KEYS.PENDING_QUEUE]) ? data[STORAGE_KEYS.PENDING_QUEUE] : []
  if (!queue.length) {
    await updateBadgeForQueue([])
    return { done: 0, remaining: 0, errors: [] }
  }

  let done = 0
  const remaining = []
  const errors = []

  for (const item of queue) {
    const targetCalendarId = item.calendarId || settings.calendarId
    if (!targetCalendarId) {
      remaining.push({ ...item, error: '同期先カレンダーが未設定です。' })
      errors.push('同期先カレンダーが未設定です。')
      continue
    }
    try {
      const result = await executeInstantCalendarOp(item.kind, targetCalendarId, item.record, { interactive })
      done++
      await appendLog({
        kind: item.kind,
        status: result.status,
        summary: `再試行完了: ${result.status}`,
        detail: `${result.summary || summarizeRecord(item.record)}`
      })
    } catch (err) {
      const message = err?.message || '再試行に失敗しました。'
      remaining.push({ ...item, calendarId: targetCalendarId, error: message })
      errors.push(message)
    }
  }

  await chrome.storage.local.set({ [STORAGE_KEYS.PENDING_QUEUE]: remaining })
  await updateBadgeForQueue(remaining)
  return { done, remaining: remaining.length, errors }
}

async function captureActiveTab(maskPiiOverride) {
  const settings = await loadSettings()
  const maskPii = typeof maskPiiOverride === 'boolean' ? maskPiiOverride : settings.debugMaskPii
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (!tab?.id) throw Error('アクティブなタブが見つかりません。')
  if (!tab.url?.startsWith(AJISAI_ROOT)) {
    throw Error('神戸市あじさいネットのタブを開いてから構造収集を実行してください。')
  }

  let snapshot
  try {
    const reply = await chrome.tabs.sendMessage(tab.id, { type: 'CAPTURE_PAGE_STRUCTURE', maskPii })
    if (reply?.snapshot) snapshot = reply.snapshot
  } catch {
    // コンテンツスクリプト未注入のタブ（拡張再読み込み直後など）へのフォールバック。
    const [injected] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: async useMask => {
        const mod = await import(chrome.runtime.getURL('dom-capture.mjs'))
        return mod.capturePageStructure(document, location.href, { maskPii: useMask })
      },
      args: [maskPii]
    })
    snapshot = injected?.result
  }

  if (!snapshot) throw Error('ページ構造を取得できませんでした。タブを再読み込みしてお試しください。')
  await saveCapture(snapshot)
  return { ok: true, snapshot }
}

chrome.action.onClicked.addListener(async tab => {
  await chrome.sidePanel.open({ windowId: tab.windowId })
})

chrome.runtime.onInstalled.addListener(async () => {
  const data = await chrome.storage.local.get([STORAGE_KEYS.SETTINGS, STORAGE_KEYS.PENDING_QUEUE])
  const merged = normalizeSettings({ ...DEFAULT_SETTINGS, ...(data[STORAGE_KEYS.SETTINGS] || {}) })
  await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: merged })
  const queue = Array.isArray(data[STORAGE_KEYS.PENDING_QUEUE]) ? data[STORAGE_KEYS.PENDING_QUEUE] : []
  await updateBadgeForQueue(queue)
})

chrome.tabs.onRemoved.addListener(async tabId => {
  await clearWorkflow(tabId)
})

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const type = message?.type
  if (!type) return undefined
  ;(async () => {
    try {
      if (type === 'GET_CONTEXT') {
        const settings = await loadSettings()
        const workflows = await loadWorkflows()
        const tabId = sender.tab?.id
        sendResponse({ settings, workflow: Number.isInteger(tabId) ? (workflows[String(tabId)] || null) : null })
        return
      }
      if (type === 'SET_WORKFLOW') {
        const workflow = await saveWorkflow(sender.tab?.id, message.workflow)
        sendResponse({ ok: true, workflow })
        return
      }
      if (type === 'CLEAR_WORKFLOW') {
        await clearWorkflow(sender.tab?.id)
        sendResponse({ ok: true })
        return
      }
      if (type === 'SAVE_CAPTURE') {
        if (message.snapshot) await saveCapture(message.snapshot)
        sendResponse({ ok: true })
        return
      }
      if (type === 'APPEND_LOG') {
        await appendLog(message.entry || {})
        sendResponse({ ok: true })
        return
      }
      if (type === 'BOOKING_COMPLETED') {
        sendResponse(await handleCompletionEvent('reserve', message.record || {}))
        return
      }
      if (type === 'CANCELLATION_COMPLETED') {
        sendResponse(await handleCompletionEvent('cancel', message.record || {}))
        return
      }
      if (type === 'RETRY_PENDING_QUEUE') {
        sendResponse({ ok: true, ...(await retryPendingQueue(Boolean(message.interactive))) })
        return
      }
      if (type === 'CAPTURE_ACTIVE_TAB') {
        sendResponse(await captureActiveTab(message.maskPii))
        return
      }
      sendResponse({ ok: false, error: '未対応のメッセージです。' })
    } catch (err) {
      sendResponse({ ok: false, error: err?.message || String(err) })
    }
  })()
  return true
})
