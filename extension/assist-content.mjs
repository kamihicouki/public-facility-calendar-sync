import {
  buildReservationRecord,
  detectAjisaiScreen,
  extractBookingContextFromPage,
  extractDisplayName,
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
  isCorruptedUserName,
  mergeReservationContext
} from './assist-core.mjs'
import { capturePageStructure } from './dom-capture.mjs'
import { DEFAULT_SETTINGS, STORAGE_KEYS, computeHumanDelay, normalizeSettings } from './settings.mjs'

const STYLE_ID = 'ajisai-assist-page-style'
const HUD_HOST_ID = 'ajisai-assist-hud-host'

let settings = { ...DEFAULT_SETTINGS }
let workflow = null
let activeAbort = null
let completionDispatched = false
let autoCaptured = false
let hudElements = null
let pageSubmitting = false

function sendMessage(message) {
  return chrome.runtime.sendMessage(message)
}

function prefersReducedMotion() {
  return Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
}

function injectPageStyles() {
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = `
    .ajisai-assist-focus {
      outline: 3px solid #3946a4 !important;
      outline-offset: 2px !important;
      border-radius: 4px !important;
    }
    .unique-key-display {
      font-size: 11px;
      color: #52627b;
      margin-top: 3px;
      font-variant-numeric: tabular-nums;
      word-break: break-all;
    }
    .ajisai-assist-cancel-btn {
      margin-top: 4px;
      padding: 3px 8px;
      font-size: 11px;
      font-weight: 600;
      color: #a53121;
      background: #fff5f3;
      border: 1px solid #e2b4ad;
      border-radius: 5px;
      cursor: pointer;
    }
    .ajisai-assist-cancel-btn:hover {
      background: #ffe7e2;
      border-color: #c77d73;
    }
    .ajisai-assist-cancel-btn:focus-visible {
      outline: 2px solid #a53121;
      outline-offset: 2px;
    }
  `
  document.head.appendChild(style)
}

function mountHud() {
  if (hudElements && document.getElementById(HUD_HOST_ID)) return hudElements
  let host = document.getElementById(HUD_HOST_ID)
  if (!host) {
    host = document.createElement('div')
    host.id = HUD_HOST_ID
    document.body.appendChild(host)
  }
  const shadow = host.shadowRoot || host.attachShadow({ mode: 'open' })
  shadow.replaceChildren()

  const style = document.createElement('style')
  style.textContent = `
    :host {
      all: initial;
      position: fixed;
      right: 16px;
      bottom: 16px;
      z-index: 2147483640;
      font-family: system-ui, -apple-system, sans-serif;
    }
    .hud {
      display: flex;
      flex-direction: column;
      gap: 6px;
      max-width: 340px;
      padding: 10px 12px;
      border-radius: 10px;
      background: #1c2943;
      color: #f8faff;
      border: 1px solid #3946a4;
      box-shadow: 0 8px 24px rgba(15, 23, 42, 0.25);
      font-size: 12px;
      line-height: 1.45;
    }
    .hud.error {
      background: #7c2218;
      border-color: #d9796c;
    }
    .hud.ok {
      background: #11574c;
      border-color: #4aa395;
    }
    .hud[hidden] {
      display: none;
    }
    .status {
      margin: 0;
      word-break: break-word;
    }
    .actions {
      display: flex;
      gap: 6px;
      justify-content: flex-end;
    }
    button {
      font: inherit;
      font-size: 11px;
      font-weight: 600;
      padding: 4px 8px;
      border-radius: 6px;
      border: 1px solid rgba(255, 255, 255, 0.28);
      background: rgba(255, 255, 255, 0.12);
      color: #ffffff;
      cursor: pointer;
    }
    button:hover {
      background: rgba(255, 255, 255, 0.22);
    }
    button:focus-visible {
      outline: 2px solid #93b4ff;
      outline-offset: 2px;
    }
    @media (prefers-reduced-motion: reduce) {
      * { transition: none !important; animation: none !important; }
    }
  `

  const box = document.createElement('div')
  box.className = 'hud'
  box.hidden = true

  const statusText = document.createElement('p')
  statusText.className = 'status'
  statusText.setAttribute('role', 'status')
  statusText.setAttribute('aria-live', 'polite')

  const actions = document.createElement('div')
  actions.className = 'actions'

  const captureBtn = document.createElement('button')
  captureBtn.type = 'button'
  captureBtn.textContent = '構造収集'

  const stopBtn = document.createElement('button')
  stopBtn.type = 'button'
  stopBtn.textContent = '停止 (Esc)'

  captureBtn.addEventListener('click', async () => {
    try {
      const snapshot = capturePageStructure(document, location.href, { maskPii: settings.debugMaskPii })
      const reply = await sendMessage({ type: 'SAVE_CAPTURE', snapshot })
      if (reply?.ok) updateHud(`ページ構造を保存しました（${snapshot.screen}）`, 'ok')
      else updateHud(reply?.error || 'ページ構造の保存に失敗しました。', 'error')
    } catch (err) {
      updateHud(`構造収集エラー: ${err?.message || err}`, 'error')
    }
  })

  stopBtn.addEventListener('click', () => {
    abortActiveOperation('アシストを停止しました。')
  })

  actions.append(captureBtn, stopBtn)
  box.append(statusText, actions)
  shadow.append(style, box)

  hudElements = { box, statusText, captureBtn, stopBtn }
  return hudElements
}

function updateHud(text, tone = 'info') {
  const hud = mountHud()
  hud.box.hidden = !text
  hud.box.className = tone === 'error' ? 'hud error' : tone === 'ok' ? 'hud ok' : 'hud'
  hud.statusText.textContent = text
  if (text && typeof document.ariaNotify === 'function') {
    try { document.ariaNotify(text) } catch {}
  }
}

function createAbortController() {
  activeAbort?.abort()
  activeAbort = new AbortController()
  return activeAbort
}

async function abortActiveOperation(message = '') {
  if (activeAbort) {
    activeAbort.abort()
    activeAbort = null
  }
  workflow = null
  try { await sendMessage({ type: 'CLEAR_WORKFLOW' }) } catch {}
  if (message) updateHud(message, 'info')
}

function humanSleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, Math.max(0, ms))
    const onAbort = () => {
      clearTimeout(timer)
      reject(new DOMException('Aborted', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

async function humanScrollAndFocus(el, signal) {
  if (!el) return
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  try {
    el.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' })
  } catch {}
  await humanSleep(100, signal)
  for (const type of ['pointerover', 'mouseover', 'mouseenter', 'pointermove']) {
    try {
      el.dispatchEvent(new MouseEvent(type, { view: window, bubbles: true, cancelable: true }))
    } catch {}
  }
  document.querySelectorAll('.ajisai-assist-focus').forEach(node => node.classList.remove('ajisai-assist-focus'))
  el.classList.add('ajisai-assist-focus')
  try { el.focus({ preventScroll: true }) } catch { try { el.focus() } catch {} }
}

function isFormAlreadySubmitting() {
  if (pageSubmitting) return true
  const actionInput = document.querySelector('#formMain input[name="action"], form[name^="yoyaku."] input[name="action"]')
  return Boolean(actionInput && String(actionInput.value || '').trim())
}

function hasTampermonkeyScriptConflict() {
  if (document.querySelector('input[name="checkYoyakuStatus"][data-observed="true"]')) return true
  for (const style of document.querySelectorAll('style')) {
    if (style.id !== STYLE_ID && String(style.textContent || '').includes('.focus-visible-style')) {
      return true
    }
  }
  return false
}

async function waitForPageReady(pace, signal) {
  if (document.readyState !== 'complete') {
    await new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException('Aborted', 'AbortError'))
        return
      }
      const finish = () => {
        clearTimeout(timer)
        window.removeEventListener('load', finish)
        signal?.removeEventListener('abort', onAbort)
        resolve()
      }
      const onAbort = () => {
        clearTimeout(timer)
        window.removeEventListener('load', finish)
        reject(new DOMException('Aborted', 'AbortError'))
      }
      const timer = setTimeout(finish, 3000)
      window.addEventListener('load', finish, { once: true })
      signal?.addEventListener('abort', onAbort, { once: true })
    })
  }
  await humanSleep(pace === 'slow' ? 350 : pace === 'fast' ? 100 : 200, signal)
}

async function humanClick(el, pace, signal, { submits = false } = {}) {
  if (!el) return false
  if (submits) {
    await waitForPageReady(pace, signal)
    if (isFormAlreadySubmitting()) return false
  }
  await humanScrollAndFocus(el, signal)
  await humanSleep(computeHumanDelay(pace, 'step'), signal)
  if (submits) {
    if (isFormAlreadySubmitting()) return false
    pageSubmitting = true
  }
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
    try {
      el.dispatchEvent(new MouseEvent(type, { view: window, bubbles: true, cancelable: true }))
    } catch {}
  }
  el.click()
  return true
}

async function humanType(input, value, pace, signal) {
  if (!input) return false
  await humanScrollAndFocus(input, signal)
  input.value = ''
  input.dispatchEvent(new Event('input', { bubbles: true }))
  const chars = String(value ?? '')
  for (const ch of chars) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    input.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true }))
    input.value += ch
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keyup', { key: ch, bubbles: true }))
    await humanSleep(computeHumanDelay(pace, 'type'), signal)
  }
  input.dispatchEvent(new Event('change', { bubbles: true }))
  try { input.blur() } catch {}
  return true
}

async function saveWorkflowState(next) {
  workflow = next
  const reply = await sendMessage({ type: 'SET_WORKFLOW', workflow: next })
  if (reply?.workflow) workflow = reply.workflow
}

async function clearWorkflowState() {
  workflow = null
  try { await sendMessage({ type: 'CLEAR_WORKFLOW' }) } catch {}
}

function waitForPopupOk(timeoutMs = 1500, signal) {
  return new Promise(resolve => {
    const existing = findPopupOkButton(document)
    if (existing) {
      resolve(existing)
      return
    }
    const done = result => {
      clearTimeout(timer)
      observer.disconnect()
      signal?.removeEventListener('abort', onAbort)
      resolve(result)
    }
    const onAbort = () => done(null)
    const timer = setTimeout(() => done(null), timeoutMs)
    const observer = new MutationObserver(() => {
      const btn = findPopupOkButton(document)
      if (btn) done(btn)
    })
    observer.observe(document.body || document.documentElement, { childList: true, subtree: true })
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

async function enhanceReservationList() {
  const table = document.querySelector('table[summary="予約一覧検索結果"]')
  if (!table) return
  const displayName = extractDisplayName(document)
  const rows = Array.from(table.querySelectorAll('tbody tr')).filter(row => {
    return !row.querySelector('th') && !row.classList.contains('tr2')
  })

  const BATCH = 20
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH)
    await new Promise(resolve => requestAnimationFrame(() => {
      for (const row of batch) {
        const onclickAttr = row.getAttribute('onclick') || ''
        const uniqueKey = extractUniqueKeyFromOnclick(onclickAttr)
        const isCancelled = Boolean(row.querySelector('td div[style*="color:#99262D"]')) ||
          row.innerText.includes('【取消済み】')
        const container = row.querySelector('td table.none_style tbody tr td:last-child') || row.querySelector('td')
        if (!container) continue

        if (settings.showUniqueKeys) {
          let keyEl = container.querySelector('.unique-key-display')
          if (!keyEl) {
            keyEl = document.createElement('div')
            keyEl.className = 'unique-key-display'
            container.appendChild(keyEl)
          }
          if (uniqueKey) {
            keyEl.textContent = `Key: ${uniqueKey}`
            keyEl.style.fontStyle = 'normal'
          } else if (isCancelled) {
            keyEl.textContent = '(取消済み予約)'
            keyEl.style.fontStyle = 'italic'
          }
        }

        if (settings.assistEnabled && settings.cancelAssistEnabled && uniqueKey && !isCancelled) {
          if (!container.querySelector('.ajisai-assist-cancel-btn')) {
            const btn = document.createElement('button')
            btn.type = 'button'
            btn.className = 'ajisai-assist-cancel-btn'
            btn.textContent = '取消アシスト'
            btn.addEventListener('click', async event => {
              event.preventDefault()
              event.stopPropagation()
              const ctrl = createAbortController()
              try {
                const rowData = extractReservationRowFromList(row, displayName)
                await saveWorkflowState({
                  type: 'cancel',
                  phase: 'list_selected',
                  data: rowData || { selectedYoyakuUniqKey: uniqueKey, riyoshaName: displayName }
                })
                updateHud('取消アシスト: 予約詳細を開いています…')
                await humanClick(row, settings.humanPace, ctrl.signal, { submits: true })
              } catch (err) {
                if (err?.name !== 'AbortError') updateHud(`取消アシストエラー: ${err?.message || err}`, 'error')
              }
            })
            container.appendChild(btn)
          }
        }
      }
      resolve()
    }))
    if (globalThis.scheduler?.yield) await scheduler.yield()
  }

  // 手動クリック時にも予約キーと明細を保持し、取消完了後の即時削除に使えるようにする。
  if (!table.dataset.ajisaiPassiveListener) {
    table.dataset.ajisaiPassiveListener = 'true'
    table.addEventListener('click', event => {
      if (event.target.closest?.('.ajisai-assist-cancel-btn')) return
      const tr = event.target.closest?.('tbody tr[onclick]')
      if (!tr) return
      const rowData = extractReservationRowFromList(tr, displayName)
      if (!rowData?.selectedYoyakuUniqKey || rowData.cancelled) return
      saveWorkflowState({
        type: 'cancel',
        phase: 'passive_selected',
        data: rowData
      }).catch(() => {})
    }, true)
  }
}

function attachNextButtonTracker() {
  const captureAndSave = () => {
    const slots = extractSelectedSlotsFromCalendar(document)
    if (!slots.length) return
    const merged = mergeReservationContext(workflow?.data || {}, slots[0])
    saveWorkflowState({ type: 'reserve', phase: 'slot_next', data: merged }).catch(() => {})
  }
  const btn = findNextButton(document)
  if (btn && !btn.dataset.ajisaiTracked) {
    btn.dataset.ajisaiTracked = 'true'
    btn.addEventListener('click', captureAndSave, true)
    btn.addEventListener('keydown', event => {
      if (event.key === 'Enter') captureAndSave()
    }, true)
  }
}

function hasAnySelectedSlot() {
  const inputs = document.querySelectorAll('input[name="checkYoyakuStatus"]')
  for (const el of inputs) {
    const v = String(el.value ?? '').trim().toLowerCase()
    if (v && v !== '0' && v !== 'false' && v !== 'off') return true
  }
  return Array.from(document.querySelectorAll('table[summary*="空き状況を確認するための表"] input[type="checkbox"]'))
    .some(el => el.checked)
}

function setupAvailabilityCalendar() {
  const focusNext = async () => {
    attachNextButtonTracker()
    const slots = extractSelectedSlotsFromCalendar(document)
    if (slots.length) {
      await saveWorkflowState({
        type: 'reserve',
        phase: 'slot_selected',
        data: mergeReservationContext(workflow?.data || {}, slots[0])
      }).catch(() => {})
    }
    if (!settings.assistEnabled || !settings.reserveAssistEnabled) return
    const nextBtn = findNextButton(document)
    if (!nextBtn) return
    const ctrl = createAbortController()
    try {
      await humanScrollAndFocus(nextBtn, ctrl.signal)
      if (hasTampermonkeyScriptConflict()) {
        updateHud('旧 Tampermonkey スクリプトが同時稼働中です（二重送信防止のため Tampermonkey をオフにしてください）', 'error')
      } else {
        updateHud('空き枠を選択中 — Enter / 『次に進む』で申込直前までアシストします')
      }
    } catch {}
  }

  const observeInput = element => {
    if (element.dataset.ajisaiObserved) return
    element.dataset.ajisaiObserved = 'true'
    const observer = new MutationObserver(() => {
      if (hasAnySelectedSlot()) focusNext()
    })
    observer.observe(element, { attributes: true, attributeFilter: ['value'] })
  }

  document.querySelectorAll('input[name="checkYoyakuStatus"]').forEach(observeInput)
  const container = document.querySelector('#fmaincolumn') || document.body
  if (container) {
    const containerObserver = new MutationObserver(() => {
      document.querySelectorAll('input[name="checkYoyakuStatus"]:not([data-ajisai-observed])').forEach(observeInput)
    })
    containerObserver.observe(container, { childList: true, subtree: true })
  }

  document.addEventListener('click', event => {
    if (event.target.matches?.('input[type="image"][src*="btn_aki.gif"], input[type="image"][onclick*="chng_CalImage"], img[onclick*="chng_CalImage"], table[summary*="空き状況を確認するための表"] input[type="checkbox"]')) {
      setTimeout(() => { focusNext() }, 350)
    }
  })

  document.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return
    if (document.activeElement?.matches?.('input, textarea, select')) return
    if (!settings.assistEnabled || !settings.reserveAssistEnabled || !hasAnySelectedSlot()) return
    const nextBtn = findNextButton(document)
    if (!nextBtn) return
    if (isFormAlreadySubmitting()) return
    event.preventDefault()
    const slots = extractSelectedSlotsFromCalendar(document)
    const merged = slots.length ? mergeReservationContext(workflow?.data || {}, slots[0]) : (workflow?.data || {})
    saveWorkflowState({ type: 'reserve', phase: 'slot_next', data: merged })
      .finally(() => {
        if (isFormAlreadySubmitting()) return
        pageSubmitting = true
        nextBtn.click()
      })
  })

  attachNextButtonTracker()
  if (hasTampermonkeyScriptConflict()) {
    updateHud('旧 Tampermonkey スクリプトが同時稼働中です（二重送信防止のため Tampermonkey をオフにしてください）', 'error')
  }
  if (hasAnySelectedSlot()) focusNext()
}

async function handlePeopleInput() {
  const pageData = extractBookingContextFromPage(document)
  const merged = mergeReservationContext(workflow?.data || {}, pageData)
  await saveWorkflowState({ type: 'reserve', phase: 'people_input', data: merged })

  if (!settings.assistEnabled || !settings.reserveAssistEnabled) return
  const input = document.querySelector('input[name="numberOfRiyosha"]')
  if (!input) return
  if (hasTampermonkeyScriptConflict()) {
    updateHud('旧 Tampermonkey スクリプトが同時稼働中のため自動送信をスキップしました（二重送信防止のため Tampermonkey をオフにしてください）', 'error')
    return
  }
  if (isFormAlreadySubmitting()) return

  const ctrl = createAbortController()
  try {
    updateHud(`予約アシスト: 利用者数（${settings.defaultPeopleCount}）を入力しています…`)
    await humanType(input, settings.defaultPeopleCount, settings.humanPace, ctrl.signal)

    const nameInput = document.querySelector('input[name="nameOfRiyosha"]')
    if (nameInput && isCorruptedUserName(nameInput.value)) {
      const displayName = extractDisplayName(document) || merged.riyoshaName
      if (displayName && !isCorruptedUserName(displayName)) {
        nameInput.value = displayName
        nameInput.dispatchEvent(new Event('input', { bubbles: true }))
        nameInput.dispatchEvent(new Event('change', { bubbles: true }))
      }
    }

    const nextBtn = findNextButton(document)
    if (!nextBtn) {
      updateHud('利用者数を入力しましたが「次に進む」ボタンが見つかりませんでした。', 'error')
      return
    }
    await saveWorkflowState({ type: 'reserve', phase: 'people_submitted', data: merged })
    updateHud('予約アシスト: 次の確認画面へ進んでいます…')
    await humanClick(nextBtn, settings.humanPace, ctrl.signal, { submits: true })
  } catch (err) {
    if (err?.name !== 'AbortError') updateHud(`予約アシスト中断: ${err?.message || err}`, 'error')
  }
}

function attachManualSubmitTracker(btn, kind, phase, data) {
  if (!btn || btn.dataset.ajisaiSubmitTracked) return
  btn.dataset.ajisaiSubmitTracked = 'true'
  const mark = () => {
    saveWorkflowState({ type: kind, phase, data }).catch(() => {})
  }
  btn.addEventListener('click', mark, true)
  btn.addEventListener('keydown', event => {
    if (event.key === 'Enter') mark()
  }, true)
}

async function handleAgreementConfirm() {
  const pageData = extractBookingContextFromPage(document)
  const merged = mergeReservationContext(workflow?.data || {}, pageData)
  await saveWorkflowState({ type: 'reserve', phase: 'agreement_confirm', data: merged })

  const confirmBtn = findReserveConfirmButton(document)
  attachManualSubmitTracker(confirmBtn, 'reserve', 'confirm_submitted', merged)

  if (!settings.assistEnabled || !settings.reserveAssistEnabled) return
  if (hasTampermonkeyScriptConflict()) {
    updateHud('旧 Tampermonkey スクリプトが同時稼働中のため自動送信をスキップしました（二重送信防止のため Tampermonkey をオフにしてください）', 'error')
    return
  }
  const ctrl = createAbortController()
  try {
    const agreement = findAgreementControl(document)
    if (agreement) {
      const checked = agreement.type === 'checkbox' ? agreement.checked : false
      const agreementInput = document.querySelector('input[name*="RiyoKiyaku"], input[id*="RiyoKiyaku"]')
      const alreadyAgreed = checked || (agreementInput && String(agreementInput.value) === '1')
      if (!alreadyAgreed) {
        updateHud('予約アシスト: 利用規約に同意しています…')
        await humanClick(agreement, settings.humanPace, ctrl.signal)
        await humanSleep(computeHumanDelay(settings.humanPace, 'step'), ctrl.signal)
      }
    }

    const latestConfirm = findReserveConfirmButton(document)
    if (!latestConfirm) {
      updateHud('規約同意後に確定ボタンが見つかりませんでした。構造収集でご確認ください。', 'error')
      return
    }
    attachManualSubmitTracker(latestConfirm, 'reserve', 'confirm_submitted', merged)

    if (settings.autoSubmitReserve) {
      updateHud('予約アシスト: 最終確定を実行しています…')
      await saveWorkflowState({ type: 'reserve', phase: 'confirm_submitted', data: merged })
      await humanClick(latestConfirm, settings.humanPace, ctrl.signal, { submits: true })
      const popupOk = await waitForPopupOk(1500, ctrl.signal)
      if (popupOk) {
        const screen = detectAjisaiScreen(document, location.href)
        if (!['reserve_complete', 'reserve_rejected'].includes(screen) && !popupOk.dataset.ajisaiClicked) {
          popupOk.dataset.ajisaiClicked = 'true'
          await humanClick(popupOk, settings.humanPace, ctrl.signal)
        }
      }
    } else {
      await humanScrollAndFocus(latestConfirm, ctrl.signal)
      updateHud('申込直前までアシスト完了 — 内容を確認して確定を押してください（確定後にカレンダーへ即時反映）', 'ok')
    }
  } catch (err) {
    if (err?.name !== 'AbortError') updateHud(`予約アシスト中断: ${err?.message || err}`, 'error')
  }
}

async function handleReservationDetail() {
  const detailData = extractReservationDetailFromPage(document)
  const merged = mergeReservationContext(workflow?.data || {}, detailData)
  const activeCancelAssist = workflow?.type === 'cancel' && workflow?.phase === 'list_selected'
  await saveWorkflowState({
    type: 'cancel',
    phase: activeCancelAssist ? 'list_selected' : 'detail_viewed',
    data: merged
  })

  const cancelBtn = findCancelButton(document)
  attachManualSubmitTracker(cancelBtn, 'cancel', 'cancel_submitted', merged)

  if (!settings.assistEnabled || !settings.cancelAssistEnabled || !activeCancelAssist) return
  if (!cancelBtn) {
    updateHud('「予約取消」ボタンが見つかりませんでした（期限切れ等の可能性があります）。', 'error')
    return
  }

  const ctrl = createAbortController()
  try {
    if (settings.autoSubmitCancel) {
      updateHud('取消アシスト: 予約取消を実行しています…')
      await saveWorkflowState({ type: 'cancel', phase: 'cancel_submitted', data: merged })
      await humanClick(cancelBtn, settings.humanPace, ctrl.signal, { submits: true })
      const popupOk = await waitForPopupOk(1500, ctrl.signal)
      if (popupOk) {
        const screen = detectAjisaiScreen(document, location.href)
        if (!['cancel_complete', 'cancel_rejected'].includes(screen) && !popupOk.dataset.ajisaiClicked) {
          popupOk.dataset.ajisaiClicked = 'true'
          await humanClick(popupOk, settings.humanPace, ctrl.signal)
        }
      }
    } else {
      await humanScrollAndFocus(cancelBtn, ctrl.signal)
      updateHud('取消し直前までアシスト完了 — 内容を確認して『予約取消』を押してください（確定後にカレンダーから即時削除）', 'ok')
    }
  } catch (err) {
    if (err?.name !== 'AbortError') updateHud(`取消アシスト中断: ${err?.message || err}`, 'error')
  }
}

async function handlePopupConfirm() {
  const okBtn = findPopupOkButton(document)
  if (!okBtn || !workflow) return
  const isReserve = workflow.type === 'reserve'
  const isCancel = workflow.type === 'cancel'
  if (!isReserve && !isCancel) return
  attachManualSubmitTracker(okBtn, workflow.type, isReserve ? 'confirm_submitted' : 'cancel_submitted', workflow.data || {})

  const shouldAuto = settings.assistEnabled &&
    ((isReserve && settings.reserveAssistEnabled && settings.autoSubmitReserve) ||
     (isCancel && settings.cancelAssistEnabled && settings.autoSubmitCancel))

  const ctrl = createAbortController()
  try {
    if (shouldAuto) {
      if (okBtn.dataset.ajisaiClicked || pageSubmitting) return
      okBtn.dataset.ajisaiClicked = 'true'
      updateHud(isReserve ? '予約確認ポップアップを送信しています…' : '取消確認ポップアップを送信しています…')
      await waitForPageReady(settings.humanPace, ctrl.signal)
      if (pageSubmitting) return
      pageSubmitting = true
      await humanClick(okBtn, settings.humanPace, ctrl.signal)
    } else {
      await humanScrollAndFocus(okBtn, ctrl.signal)
      updateHud('確認ポップアップを表示中 — 内容を確認して OK を押してください')
    }
  } catch {}
}

async function handleReserveComplete() {
  if (completionDispatched) return
  completionDispatched = true
  const pageData = extractBookingContextFromPage(document)
  const reservationNumber = extractReservationNumber(document)
  if (reservationNumber) pageData.reservationNumber = reservationNumber
  const merged = mergeReservationContext(workflow?.data || {}, pageData)
  const record = buildReservationRecord(merged)

  updateHud('予約完了を検知 — Google カレンダーへ即時反映中…')
  try {
    const reply = await sendMessage({ type: 'BOOKING_COMPLETED', record })
    if (reply?.ok) {
      if (reply.status === 'disabled') {
        updateHud('予約完了（即時カレンダー反映はオフ）')
      } else if (reply.status === 'already_exists') {
        updateHud(`Google カレンダーに登録済みです（${reply.summary || record.place}）`, 'ok')
      } else {
        updateHud(`Google カレンダーに予約を反映しました（${reply.summary || record.place}）`, 'ok')
      }
    } else {
      updateHud(reply?.message || reply?.error || 'Google カレンダー反映を保留しました（サイドパネルで再試行可）', 'error')
    }
  } catch (err) {
    updateHud(`カレンダー反映エラー: ${err?.message || err}`, 'error')
  } finally {
    await clearWorkflowState()
  }

  if (settings.assistEnabled && settings.autoSameCondition) {
    const sameBtn = findSameConditionButton(document)
    if (sameBtn) {
      const ctrl = createAbortController()
      try {
        updateHud('同条件で予約へ移動しています…')
        await humanClick(sameBtn, settings.humanPace, ctrl.signal, { submits: true })
      } catch {}
    }
  }
}

async function handleCancelComplete() {
  if (completionDispatched) return
  completionDispatched = true
  const pageData = extractReservationDetailFromPage(document)
  const merged = mergeReservationContext(workflow?.data || {}, pageData)
  const record = buildReservationRecord(merged)

  updateHud('取消完了を検知 — Google カレンダーから予定を削除中…')
  try {
    const reply = await sendMessage({ type: 'CANCELLATION_COMPLETED', record })
    if (reply?.ok) {
      if (reply.status === 'deleted') {
        updateHud(`Google カレンダーから予定を削除しました（${reply.summary || record.place}）`, 'ok')
      } else if (reply.status === 'protected') {
        updateHud('# 保護タイトルのためカレンダー予定を維持しました。', 'ok')
      } else if (reply.status === 'ambiguous') {
        updateHud('一致候補が複数あるため削除を見送りました。サイドパネルの一括同期で確認してください。', 'error')
      } else if (reply.status === 'not_found') {
        updateHud('Google カレンダーに該当予定は見つかりませんでした。')
      } else if (reply.status === 'disabled') {
        updateHud('取消完了（即時カレンダー反映はオフ）')
      }
    } else {
      updateHud(reply?.message || reply?.error || 'カレンダー削除を保留しました（サイドパネルで再試行可）', 'error')
    }
  } catch (err) {
    updateHud(`カレンダー削除エラー: ${err?.message || err}`, 'error')
  } finally {
    await clearWorkflowState()
  }
}

async function maybeAutoCapture() {
  if (!settings.debugAutoCapture || autoCaptured) return
  autoCaptured = true
  try {
    const snapshot = capturePageStructure(document, location.href, { maskPii: settings.debugMaskPii })
    await sendMessage({ type: 'SAVE_CAPTURE', snapshot })
  } catch {}
}

async function runForCurrentScreen() {
  const screen = detectAjisaiScreen(document, location.href)
  await maybeAutoCapture()

  if (screen === 'reserve_rejected') {
    await clearWorkflowState()
    updateHud('予約が拒否またはエラーとなったため、カレンダーは変更しませんでした。', 'error')
    return
  }
  if (screen === 'cancel_rejected') {
    await clearWorkflowState()
    updateHud('取消が拒否またはエラーとなったため、カレンダーは変更しませんでした。', 'error')
    return
  }
  if (screen === 'reserve_complete') {
    await handleReserveComplete()
    return
  }
  if (screen === 'cancel_complete') {
    await handleCancelComplete()
    return
  }
  if (screen === 'agreement_confirm') {
    await handleAgreementConfirm()
    return
  }
  if (screen === 'people_input') {
    await handlePeopleInput()
    return
  }
  if (screen === 'availability_calendar') {
    setupAvailabilityCalendar()
    return
  }
  if (screen === 'reservation_detail') {
    await handleReservationDetail()
    return
  }
  if (screen === 'reservation_list') {
    await enhanceReservationList()
    return
  }
  if (screen === 'popup_confirm') {
    await handlePopupConfirm()
  }
}

export async function boot() {
  injectPageStyles()
  mountHud()

  document.addEventListener('submit', () => { pageSubmitting = true }, true)
  window.addEventListener('beforeunload', () => { pageSubmitting = true })
  window.addEventListener('pagehide', () => { pageSubmitting = true })

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && activeAbort) {
      abortActiveOperation('Esc キーでアシストを停止しました。')
    }
  })

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'CAPTURE_PAGE_STRUCTURE') {
      try {
        const useMask = typeof message.maskPii === 'boolean' ? message.maskPii : settings.debugMaskPii
        const snapshot = capturePageStructure(document, location.href, { maskPii: useMask })
        sendResponse({ ok: true, snapshot })
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || String(err) })
      }
      return true
    }
    return undefined
  })

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[STORAGE_KEYS.SETTINGS]) {
      settings = normalizeSettings(changes[STORAGE_KEYS.SETTINGS].newValue)
    }
  })

  try {
    const context = await sendMessage({ type: 'GET_CONTEXT' })
    settings = normalizeSettings(context?.settings)
    workflow = context?.workflow || null
  } catch {}

  await runForCurrentScreen()
}
