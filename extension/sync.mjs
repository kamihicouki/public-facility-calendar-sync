import { verifyBeforeWrite } from './preflight.mjs'
import { monthPicker, monthLabel } from './months.mjs'
import { authorize, validClientId } from './auth.mjs'
import { siteFor, sourceTab, openList, collect } from './site.mjs'
import { fullPlan, applicationDates, fields, accountTag, google, mirror, actionsFor, editable, bulkChoices } from './calendar.mjs'
import { findRegions, matches } from './regions.mjs'
import { DEFAULT_SETTINGS, STORAGE_KEYS, normalizeSettings } from './settings.mjs'

const $ = id => document.getElementById(id)
const localStore = globalThis.chrome?.storage?.local
let assistSettings = { ...DEFAULT_SETTINGS }

const tabs = Array.from(document.querySelectorAll('[role="tab"]'))
const panels = {
  'tab-sync': $('panel-sync'),
  'tab-assist': $('panel-assist'),
  'tab-capture': $('panel-capture')
}

function selectTab(selected, moveFocus = false) {
  for (const tab of tabs) {
    const active = tab === selected
    tab.ariaSelected = String(active)
    tab.toggleAttribute('focusgroupstart', active)
    if (panels[tab.id]) panels[tab.id].hidden = !active
  }
  if (moveFocus) selected.focus()
}

for (const tab of tabs) {
  tab.addEventListener('click', () => selectTab(tab))
  tab.addEventListener('keydown', event => {
    const index = tabs.indexOf(tab)
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      selectTab(tabs[(index + 1) % tabs.length], true)
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      selectTab(tabs[(index - 1 + tabs.length) % tabs.length], true)
    } else if (event.key === 'Home') {
      event.preventDefault()
      selectTab(tabs[0], true)
    } else if (event.key === 'End') {
      event.preventDefault()
      selectTab(tabs[tabs.length - 1], true)
    }
  })
}

function searchRegions() {
  const results = findRegions($('region').value)
  $('results').replaceChildren(...results.map(r=>{
    const item = document.createElement('div')
    const title = document.createElement('a')
    title.href = r.url
    title.target = '_blank'
    title.rel = 'noopener noreferrer'
    title.textContent = r.name
    item.append(title,element('small',r.pref+' ・ '+r.state+(r.areas.length?' ／ '+r.areas.join('、'):'')))
    return item
  }))
  if (!results.length) $('results').textContent = '該当する地域・施設は未対応です。'
}
$('region').oninput = searchRegions
$('regions').ontoggle = searchRegions
$('keyword').oninput = recount
const period = monthPicker($('period'), reset)
const oauth = chrome.runtime.getManifest().oauth2
let api, session
function status(message, error = false) {
  $('message').className = error ? 'error' : ''
  $('message').textContent = message
}
function assistStatus(message, error = false) {
  $('assistMessage').className = error ? 'error' : ''
  $('assistMessage').textContent = message
}
function captureStatus(message, error = false) {
  $('captureStatus').className = error ? 'error' : ''
  $('captureStatus').textContent = message
}
function reset() {
  session = null
  $('connect').hidden = false
  $('settings').hidden = false
  status('')
  $('preview').hidden = true
  for (const id of ['rows','orphanList','heldList','deleteList']) $(id).replaceChildren()
}
async function persistSettings(patch) {
  assistSettings = normalizeSettings({ ...assistSettings, ...patch })
  if (localStore) await localStore.set({ [STORAGE_KEYS.SETTINGS]: assistSettings })
  renderAssistTarget()
}
function renderAssistTarget() {
  if (assistSettings.calendarId) {
    $('assistTarget').textContent = assistSettings.calendarName || assistSettings.calendarId
    $('assistTargetId').textContent = assistSettings.calendarId
  } else {
    $('assistTarget').textContent = '未設定（「一括同期」タブで Google に接続して同期先カレンダーを選択してください）'
    $('assistTargetId').textContent = ''
  }
}
$('calendar').oninput = () => {
  $('dedicated').checked = false
  reset()
}
function action(id, fn) {
  $(id).onclick = async () => {
    const controls = [...document.querySelectorAll('button,input,select')]
    controls.forEach(c => c.disabled = true)
    try {
      await navigator.locks.request('ajisai-sync', { ifAvailable:true }, async lock => {
        if (!lock) throw Error('別の同期処理が実行中です。')
        await fn()
      })
    } catch (err) {
      reset()
      status(err.message + '\n元タブとカレンダーを確認し、必要に応じて再接続・再取得してください。', true)
      $('message').scrollIntoView()
    } finally {
      controls.forEach(c => c.disabled = false)
      $('calendar').disabled = $('scan').disabled = !api
      if (session) recount()
    }
  }
}

action('connect', async () => {
  reset()
  api = null
  $('account').hidden = true
  $('dedicated').checked = false
  $('calendar').length = 1
  $('calendar').options[0].text = '選択してください'
  status('Google カレンダーを取得中…')
  const token = await authorize(chrome.identity, oauth.scopes)
  const client = google(token)
  let calendars
  try { calendars = await client.calendars() }
  catch (e) {
    if (e.message.includes('401')) await chrome.identity.removeCachedAuthToken({token})
    throw e
  }
  for (const c of calendars) {
    if (['owner','writer'].includes(c.accessRole)) {
        const name = c.summaryOverride || c.summary
        const duplicate = calendars.some(other=>other.id!==c.id && (other.summaryOverride || other.summary)===name)
        $('calendar').add(new Option(duplicate ? name+' ・ '+c.id : name, c.id))
      }
  }
  if ($('calendar').length === 1) throw Error('書き込み可能なカレンダーがありません。')
  api = client
  if (assistSettings.calendarId && Array.from($('calendar').options).some(o => o.value === assistSettings.calendarId)) {
    $('calendar').value = assistSettings.calendarId
    $('identifier').textContent = assistSettings.calendarId
    $('account').hidden = false
  }
  $('connect').textContent = '再接続'
  status('同期先と取得する月を選んでください。')
})

const labels = { protected:'# 保護', match:'一致', same:'同期済み', update:'変更あり', new:'新規', csv:'CSV 要確認', review:'要確認', conflict:'照合不可' }
const jst = new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',dateStyle:'short',timeStyle:'short'})
const when = t => t.dateTime ? jst.format(new Date(t.dateTime)) : t.date
function element(tag, text, css='') {
  const node = document.createElement(tag)
  node.textContent = text
  node.className = css
  return node
}
function describe(event) {
  if (event.start.date) {
    const end = new Date(Date.parse(event.end.date)-86400000).toISOString().slice(0,10)
    return (event.start.date === end ? end : event.start.date+' 〜 '+end)+'　終日'
  }
  const start = when(event.start), end = when(event.end)
  return start + ' – ' + (start.split(' ')[0]===end.split(' ')[0] ? end.split(' ').at(-1) : end)
}

function eventInfo(event) {
  const info = element('div','')
  info.append(element('strong',event.summary || '（無題）'),element('small',describe(event)))
  if (event.location) info.append(element('small',event.location))
  const notes = []
  if (event.recurringEventId) notes.push('繰り返しのこの回のみ')
  if (event.attendees?.length || event.attendeesOmitted) notes.push('参加者あり')
  if (notes.length) info.append(element('small',notes.join(' ・ '),'dangerText'))
  return info
}

function showRemovals() {
  const {removals,protectedCount,report} = session
  $('cleanup').hidden = !removals.length && !protectedCount
  $('protectedCount').textContent = '# 保護 ' + protectedCount + '件'
  const zero = report.filter(m=>m.active===0).map(m=>m.month.slice(0,4)+'年'+Number(m.month.slice(4))+'月')
  $('zero').textContent = zero.length && removals.length ? zero.join('、')+' の利用予約は0件です。' : ''
  $('orphanList').replaceChildren()
  $('heldList').replaceChildren()
  session.checks = removals.map(({event,candidates})=>{
    const held = candidates.length>0
    const label = element('label','','event')
    const check = document.createElement('input')
    check.type = 'checkbox'
    check.checked = !held
    check.onchange = recount
    const info = eventInfo(event)
    if (held) {
      const matches = candidates.map(i=>session.rows[i].reservation)
      const notes = element('small','照合候補　'+matches.map(r=>r.date+' '+r.start+' '+r.place+' '+r.genre).join(' ／ '))
      info.append(notes)
    } else info.append(element('small','対応する予約なし'))
    label.append(check,info)
    $(held?'heldList':'orphanList').append(label)
    return {check,event,held}
  })
  const held = session.checks.filter(item=>item.held).length
  $('orphans').hidden = held===removals.length
  $('orphans').open = true
  $('ambiguous').hidden = !held
  $('ambiguous').open = false

}

function toggleRemovals(checked) {
  for (const item of session.checks) if (!item.held) item.check.checked = checked
  recount()
}
$('removeAll').onclick = () => toggleRemovals(true)
$('keepAll').onclick = () => toggleRemovals(false)

function render(row, index) {
  const r = row.reservation, box = document.createElement('article')
  const category = session.categories[index], link = session.links[index]
  const heading = element('div','','line')
  heading.append(element('strong',r.date.replaceAll('-','/') + '　' + r.start + '–' + r.end),
    element('span',labels[category],'badge ' + category))
  box.append(heading, element('div',r.place,'place'),element('div',r.genre,'meta'))
  if (!session.readOnly && ['new','csv','review','update'].includes(row.kind)) {
    const next = fields(r,row.kind==='update' ? row.candidates[0] : undefined)
    const preview = element('details','')
    preview.append(element('summary','作成・更新時の件名　' + next.summary))
    for (const line of next.description?.split('\n') || ['既存の説明欄を維持します。'])
      preview.append(element('div',line))
    box.append(preview)
  }
  const select = document.createElement('select')
  select.setAttribute('aria-label', '予約 ' + (index+1) + ' の操作')
  select.add(new Option('変更しない',''))
  const details = document.createElement('details')
  details.append(element('summary','既存の予定 ' + row.candidates.length + '件を確認'))
  const items = []
  row.candidates.forEach((e,i) => {
    const exact = e.id === link
    const label = (i+1) + '. ' + (e.summary || '無題')
    const item = element('div',(exact ? '一致　' : '') + label,'candidate')
    item.append(element('small',when(e.start) + ' – ' + when(e.end)),element('small',e.location || ''))
    items.push(item)
    details.append(item)
    if (editable(e) && ['review','update'].includes(row.kind)) {
      const op = row.kind === 'update' ? '更新' : exact ? '関連付け（一致）' : '関連付け'
      select.add(new Option(op + '　' + label,e.id))
    }
  })
  if (row.candidates.length) {
    details.open = ['review','update','conflict'].includes(category)
    box.append(details)
  }
  if (['new','csv','review'].includes(row.kind)) select.add(new Option('別の予定として作成','create'))
  if (select.length > 1) box.append(select)
  if (!session.readOnly && row.kind === 'new') select.value = 'create'
  select.onchange = () => {
    session.manual.add(index)
    recount()
  }
  $('rows').append(box)
  return { select, box, items }
}
function choices() { return session.views.map(v => v.select.value) }
function selected() {
  if (session.readOnly) return []
  return actionsFor(session,choices(),session.checks.filter(x=>x.check.checked).map(x=>x.event.id))
}
function breakdown(writes) {
  const create = writes.filter(w => w.choice === 'create').length
  const update = writes.filter(w => w.row?.kind === 'update').length
  const deleted = writes.filter(w=>w.event).length
  return '関連付け ' + (writes.length-create-update-deleted) + '　更新 ' + update + '　作成 ' + create + '　削除 ' + deleted
}
function bulkPlan() {
  const action = $('bulk').value
  const values = choices()
  const visible = session.views.map(({box},i) => !box.hidden && (action === 'clear' || !session.manual.has(i)))
  const next = bulkChoices(session.rows, values, visible, action, session.links)
  return { next, n: next.filter((v,i)=>v!==values[i]).length }
}
function recount() {
  const filter = $('filter').value
  let shown = 0
  session.views.forEach(({box, select, items},i) => {
    const category = session.categories[i]
    const r = session.rows[i].reservation
    box.hidden = !matches($('keyword').value,r.place,r.genre,r.date) || !(filter === 'all' || filter === category || (filter === 'selected' && select.value))
    if (!box.hidden) shown++
    box.classList.toggle('chosen',!!select.value)
    items.forEach((item,j)=>item.classList.toggle('active',session.rows[i].candidates[j].id===select.value))
  })
  $('empty').hidden = shown > 0
  const {n} = bulkPlan()
  $('choose').textContent = n + '件選択'
  $('choose').disabled = !n && $('bulk').value !== 'clear'
  $('hint').textContent = {
    link:'日時・施設・ジャンルが一意に一致する予定に、識別子だけを追加します。',
    update:'関連付け済みの予定のタイトル・場所・日時を置き換えます。',
    create:'既存予定とは別に追加します。重複にご注意ください。',
    clear:'表示中の選択をすべて解除します。'
  }[$('bulk').value]
  const ordinary = session.checks.filter(x=>!x.held)
  const held = session.checks.filter(x=>x.held)
  $('heldCount').textContent = '個別に確認　'+held.length+'件（削除 '+held.filter(x=>x.check.checked).length+'件）'
  $('orphanCount').textContent = '削除候補　'+ordinary.filter(x=>x.check.checked).length+' / '+ordinary.length+'件 選択中'
  $('count').className = session.checks.some(x=>x.check.checked) ? 'dangerText' : ''
  try {
    const writes = selected()
    $('filter').querySelector('[value=selected]').textContent = '反映する予約　' + writes.filter(w=>!w.event).length + '件'
    $('count').textContent = breakdown(writes)
    $('apply').textContent = writes.length + '件の反映内容を確認'
    $('apply').disabled = !writes.length
    if (session.readOnly) {
      $('hint').textContent = 'この一覧では一括操作は利用できません。'
      $('count').textContent = '検証中のため照合のみ'
      $('apply').textContent = '反映できません'
      $('choose').disabled = true
      session.views.forEach(v=>v.select.disabled = true)
    }
  } catch (e) {
    $('count').textContent = e.message
    $('count').className = 'error'
    $('apply').disabled = true
  }
}
$('filter').onchange = () => {
  recount()
  $('tools').scrollIntoView()
}
$('bulk').onchange = recount
$('choose').onclick = () => {
  const {next,n} = bulkPlan()
  session.views.forEach(({select,box},i)=>{
    if (!box.hidden && $('bulk').value === 'clear') session.manual.delete(i)
    select.value = next[i]
  })
  recount()
  $('hint').textContent = n + '件の選択を変更しました。まだ反映していません。'
}
$('edit').onclick = () => { reset(); window.scrollTo(0,0) }
$('calendar').onchange = () => {
  const value = $('calendar').value
  const label = value ? $('calendar').selectedOptions[0].text : ''
  $('identifier').textContent = value
  $('account').hidden = !value
  persistSettings({ calendarId: value, calendarName: label }).catch(() => {})
}
function preview(id,tabId,source,report,result,collectedAt,site) {
  const {rows,links} = result
  const categories = rows.map((r,i)=>links[i]?'match':r.kind)
  $('keyword').value = ''
  session = {readOnly:site.id !== 'ajisai' || !source,id,tabId,source,report,collectedAt,site,...result,categories,manual:new Set()}
  $('source').textContent = '同期元　'+site.name + (source ? ' ／ '+source : '（利用者名の表示なし）')
  $('fullPanel').hidden = session.readOnly || !session.dedicated
  showRemovals()
  if (session.readOnly) $('cleanup').hidden = true
  $('tools').hidden = !rows.length
  session.views = rows.map(render)
  $('target').textContent = $('calendar').selectedOptions[0].text
  $('targetId').textContent = id
  $('totals').textContent = period().label + '　利用 ' + rows.length + '件'
  $('report').replaceChildren(...report.map(r=>element('div',r.month.slice(0,4)+'年'+Number(r.month.slice(4))+'月　利用 '+r.active+'件・取消 '+r.cancelled+'件（'+r.pages+'ページ）')))
  $('filter').replaceChildren(new Option('すべて　'+rows.length+'件','all'))
  for(const [k,name] of Object.entries(labels)) {
    const count = categories.filter(c=>c===k).length
    if (count) $('filter').add(new Option(name+'　'+count+'件',k))
  }
  $('filter').add(new Option('反映対象','selected'))
  $('bulk').value = links.some(Boolean) ? 'link' : categories.includes('update') ? 'update' : 'clear'
  $('connect').hidden = true
  $('settings').hidden = true
  $('preview').hidden = false
  window.scrollTo(0,0)
}
action('scan', async () => {
  reset()
  const id = $('calendar').value
  const { first, last } = period()
  if (!id || !first || !last || first > last) throw Error('同期先と正しい月範囲を指定してください。')
  const [tab] = await chrome.tabs.query({active:true,currentWindow:true})
  const site = siteFor(tab?.url)
  if (!site)
    throw Error('神戸市あじさいネットか大阪市OPASを表示し、そのタブで拡張アイコンを押してください。')
  const step = sourceTab(tab.id,site)
  status('予約一覧を開いています…')
  const list = await openList(step)
  const months = list.months.filter(m => m >= first && m <= last)
  const span = (+last.slice(0,4)-Number(first.slice(0,4)))*12 + Number(last.slice(4))-Number(first.slice(4))+1
  if (months.length !== span) throw Error('指定範囲を取得できません。選択可能な年月は ' + list.months.map(m=>monthLabel(Number(m.slice(0,4))*12+Number(m.slice(4))-1)).join('、') + ' です。')
  const account = await accountTag(site.id,id,list.source)
  status('同期済みの申込日を確認中…')
  const events = await api.events(id,months)
  const { reservations, report } = await collect(step, months, status, list.source, site.id, applicationDates(events,account))
  const collectedAt = Date.now()
  status('既存予定と照合中…')
  const dedicated = $('dedicated').checked
  for (const r of reservations) r.account = account
  const result = mirror(reservations,events,months,site.id,dedicated,account)
  result.events = events
  result.account = account
  result.dedicated = dedicated
  preview(id,tab.id,list.source,report,result,collectedAt,site)
  if (session.readOnly) return status('この入口または利用者名のない一覧は照合のみです。予定の変更や削除は行いません。')
  status((list.paused ? '一時停止のお知らせから照会しました。' : '') + '取得完了。まだ書き込んでいません。')
})
$('fullAgree').onchange = () => { $('commit').disabled = !$('fullAgree').checked }
$('fullReview').onclick = () => {
  if (!session?.dedicated || session.readOnly) return
  try {
    const full = fullPlan(session.rows.map(row=>row.reservation),session.events,session.months,session.account)
    if (!full.writes.length) return status('完全同期の差分はありません。保護 '+full.protectedCount+'件。')
    confirmWrites(full.writes,full)
  } catch (err) {
    status(err.message,true)
  }
}
$('apply').onclick = () => confirmWrites(selected())
function confirmWrites(writes,full=null) {
  if (!writes.length) return
  const removals = writes.filter(w=>w.event)
  const n = removals.length
  const warnings = []
  session.full = full
  $('fullConsent').hidden = !full
  $('fullAgree').checked = false
  $('commit').disabled = !!full
  if (full) {
    warnings.push('絞り込みと個別選択は適用されません。手入力・CSV・要確認・別利用者の予定も含みます。')
    warnings.push('件名・日時・場所・色・説明欄を予約内容で上書きします。説明欄の追記も消えます。予約ID・利用者名・申込日・料金・支払方法は共有相手にも表示されます。')
    warnings.push('期間内に開始する不要な予定は、作成と上書きが成功した後に削除します。')
    const empty = session.report.filter(r=>!r.active).map(r=>monthLabel(+r.month.slice(0,4)*12 + +r.month.slice(4)-1))
    if (empty.length) warnings.push(empty.join('、')+' の利用予約は0件です。')
  }
  if (!full && writes.some(w=>w.choice==='create' || (w.row?.kind==='update' && w.choice===w.row.reservation.id)))
    warnings.push('説明欄に予約ID、利用者名、申込日、料金・申込状態・支払方法を記載します。共有相手にも表示されます。')
  if (!full && session.views.some(v=>v.box.hidden && v.select.value))
    warnings.push('絞り込みで非表示の予約も反映します。')
  if (n) {
    if (!full && $('zero').textContent) warnings.unshift($('zero').textContent)
    if (!full) warnings.push('予約の取得から15分以内は一覧を再取得しません。予約を変更した場合は再度照合してください。')
    if (!full) warnings.push('以下の予定を削除します。同期先と内容をご確認ください。')
    if (removals.some(w=>w.event.attendees?.length || w.event.attendeesOmitted))
      warnings.push('参加者にも影響する予定が含まれます。')
  }
  if (!full && writes.some(w=>w.choice==='create' && w.row.kind!=='new')) warnings.push('既存予定や CSV と重複する可能性があります。')
  if (writes.some(w=>w.row?.kind==='update')) warnings.push('更新はタイトル・場所・日時を置き換えます。')
  $('confirmTitle').textContent = n ? n+'件の予定を削除します' : '反映内容の確認'
  $('confirm').classList.toggle('danger',!!n)
  $('summary').textContent = $('source').textContent+'\n同期先　'+$('target').textContent+'\n'+$('totals').textContent+'\n'+breakdown(writes)
  $('warning').textContent = warnings.join('\n')
  $('deleteList').replaceChildren(...removals.map(({event})=>{
    const item = eventInfo(event)
    item.className = 'event'
    return item
  }))
  $('commit').textContent = n ? n+'件を削除して同期' : '反映する'
  if (full) {
    const created = writes.filter(w=>w.choice==='create').length
    $('confirmTitle').textContent = '完全同期の確認'
    $('confirm').classList.add('danger')
    $('summary').textContent = [$('source').textContent,'同期先　'+$('target').textContent,session.id,
      $('totals').textContent,'上書き '+(writes.length-created-n)+'　作成 '+created+'　削除 '+n,
      '変更なし '+full.unchanged+'　# 保護 '+full.protectedCount].join('\n')
    $('deleteList').replaceChildren(...writes.map(({event,row,choice})=>{
      const box = element('div','','event')
      box.append(element('strong',event?'削除':choice==='create'?'作成':'上書き'))
      if (event) box.append(eventInfo(event))
      else {
        if (choice!=='create') box.append(eventInfo(row.candidates[0]))
        const next = fields(row.reservation)
        box.append(element('strong','→ '+next.summary),element('small',describe(next)),element('small',next.description))
      }
      return box
    }))
    $('commit').textContent = n ? n+'件を削除して完全同期' : '完全同期する'
  }
  session.confirmed = writes
  $('confirm').showModal()
  $('confirmBody').scrollTop = 0
  $('summary').scrollTop = 0
}
action('commit', async () => {
  if (session.full && (!$('fullAgree').checked || !session.dedicated)) return
  $('confirm').close()
  const { id, months, confirmed } = session
  const deletes = confirmed.filter(w=>w.event).length
  await verifyBeforeWrite(session, api, status)
  let done = 0
  $('message').scrollIntoView()
  for (const { row, choice, event } of confirmed) {
    try {
      if (event) await api.remove(id,event,months)
      else await api.write(id,row,choice)
    } catch (e) {
      throw Error(done+'件完了。'+(event?'削除':'書き込み')+'を中断しました。反映状況を確認してください。'+e.message)
    }
    status(++done + ' / ' + confirmed.length + ' 件完了')
  }
  const full = session.full
  if (full) {
    status('完全同期後の差分を確認中…')
    const after = fullPlan(session.rows.map(row=>row.reservation),await api.events(id,months),months,session.account)
    if (after.writes.length) throw Error(done+'件を反映しましたが、差分が残っています。再取得してください。')
  }
  reset()
  status(done+'件を反映しました（削除 '+deletes+'件）。'+(full?' 完全同期後の差分は0件です。':''))
})

const settingBindings = [
  ['optAssistEnabled', 'assistEnabled', 'checkbox'],
  ['optReserveAssist', 'reserveAssistEnabled', 'checkbox'],
  ['optCancelAssist', 'cancelAssistEnabled', 'checkbox'],
  ['optInstantSync', 'instantSyncEnabled', 'checkbox'],
  ['optShowKeys', 'showUniqueKeys', 'checkbox'],
  ['optSameCondition', 'autoSameCondition', 'checkbox'],
  ['optAutoReserve', 'autoSubmitReserve', 'checkbox'],
  ['optAutoCancel', 'autoSubmitCancel', 'checkbox'],
  ['optPeopleCount', 'defaultPeopleCount', 'value'],
  ['optHumanPace', 'humanPace', 'value'],
  ['optDebugAuto', 'debugAutoCapture', 'checkbox'],
  ['optDebugMask', 'debugMaskPii', 'checkbox']
]

function applySettingsToForm(s) {
  assistSettings = normalizeSettings(s)
  for (const [id, key, mode] of settingBindings) {
    const el = $(id)
    if (!el) continue
    if (mode === 'checkbox') el.checked = Boolean(assistSettings[key])
    else el.value = String(assistSettings[key])
  }
  renderAssistTarget()
}

for (const [id, key, mode] of settingBindings) {
  const el = $(id)
  if (!el) continue
  el.addEventListener('change', async () => {
    const patch = mode === 'checkbox' ? { [key]: el.checked } : { [key]: el.value }
    await persistSettings(patch)
    if (mode === 'value') el.value = String(assistSettings[key])
    if (key.startsWith('debug')) captureStatus('設定を保存しました。')
    else assistStatus('設定を保存しました。')
  })
}

function renderLogs(logs) {
  const list = Array.isArray(logs) ? logs : []
  $('activityEmpty').hidden = list.length > 0
  $('activityLog').replaceChildren(...list.map(entry => {
    const item = element('div', '', 'logItem')
    const header = element('div', '', 'line')
    header.append(element('strong', entry.summary || entry.kind), element('span', entry.status || 'info', 'badge ' + (entry.status || '')))
    const time = entry.at ? jst.format(new Date(entry.at)) : ''
    item.append(header, element('small', [time, entry.detail].filter(Boolean).join(' ・ ')))
    return item
  }))
}

function renderPending(queue) {
  const list = Array.isArray(queue) ? queue : []
  $('pendingBox').hidden = list.length === 0
  $('pendingCount').textContent = `${list.length}件`
  $('pendingList').replaceChildren(...list.map(item => {
    const row = element('div', '', 'pendingItem')
    const label = item.kind === 'cancel' ? '取消' : '予約'
    const rec = item.record || {}
    row.append(
      element('strong', `${label} ・ ${rec.date || ''} ${rec.timeLabel || ''} ${rec.place || ''}`.trim()),
      element('small', item.error || '再試行待ち')
    )
    return row
  }))
}

let currentCaptures = []
function renderCaptures(captures) {
  currentCaptures = Array.isArray(captures) ? captures : []
  $('captureCount').textContent = `${currentCaptures.length}件`
  $('captureEmpty').hidden = currentCaptures.length > 0
  $('captureList').replaceChildren(...currentCaptures.map(snap => {
    const item = element('div', '', 'captureItem')
    const details = document.createElement('details')
    const time = snap.capturedAt ? jst.format(new Date(snap.capturedAt)) : ''
    const path = snap.url?.pathname || ''
    details.append(element('summary', `${snap.screen || 'unknown'} ・ ${path} (${time})`))
    const jsonText = JSON.stringify(snap, null, 2)
    const pre = element('pre', jsonText, 'capturePre')
    const copyBtn = element('button', 'この JSON をコピー', 'outline')
    copyBtn.type = 'button'
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(jsonText)
        captureStatus('JSON をクリップボードにコピーしました。')
      } catch {
        captureStatus('コピーに失敗しました。', true)
      }
    })
    details.append(pre, copyBtn)
    item.append(details)
    return item
  }))
}

$('pendingRetry').addEventListener('click', async () => {
  try {
    assistStatus('保留分を再試行しています…')
    const reply = await chrome.runtime.sendMessage({ type: 'RETRY_PENDING_QUEUE', interactive: true })
    if (!reply?.ok) throw Error(reply?.error || '再試行に失敗しました。')
    assistStatus(`再試行完了: ${reply.done}件反映 / 残り ${reply.remaining}件`, reply.remaining > 0)
  } catch (err) {
    assistStatus(err?.message || '再試行に失敗しました。', true)
  }
})

$('pendingDiscard').addEventListener('click', async () => {
  if (!localStore) return
  await localStore.set({ [STORAGE_KEYS.PENDING_QUEUE]: [] })
  if (chrome.action?.setBadgeText) await chrome.action.setBadgeText({ text: '' }).catch(() => {})
  renderPending([])
  assistStatus('保留キューを破棄しました。')
})

$('clearLogs').addEventListener('click', async () => {
  if (!localStore) return
  await localStore.set({ [STORAGE_KEYS.ACTIVITY_LOG]: [] })
  renderLogs([])
})

$('captureNow').addEventListener('click', async () => {
  try {
    captureStatus('ページ構造を収集中…')
    const reply = await chrome.runtime.sendMessage({
      type: 'CAPTURE_ACTIVE_TAB',
      maskPii: assistSettings.debugMaskPii
    })
    if (!reply?.ok) throw Error(reply?.error || '構造収集に失敗しました。')
    captureStatus(`保存しました（画面種別: ${reply.snapshot.screen}）`)
  } catch (err) {
    captureStatus(err?.message || '構造収集に失敗しました。', true)
  }
})

$('copyAllCaptures').addEventListener('click', async () => {
  if (!currentCaptures.length) return captureStatus('コピー対象がありません。')
  try {
    await navigator.clipboard.writeText(JSON.stringify(currentCaptures, null, 2))
    captureStatus(`${currentCaptures.length}件の JSON をコピーしました。`)
  } catch {
    captureStatus('クリップボードへのコピーに失敗しました。', true)
  }
})

$('downloadCaptures').addEventListener('click', () => {
  if (!currentCaptures.length) return captureStatus('出力対象がありません。')
  const blob = new Blob([JSON.stringify(currentCaptures, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `ajisai-captures-${new Date().toISOString().slice(0, 10)}.json`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  captureStatus(`${currentCaptures.length}件の JSON をダウンロードしました。`)
})

$('clearCaptures').addEventListener('click', async () => {
  if (!localStore) return
  await localStore.set({ [STORAGE_KEYS.CAPTURES]: [] })
  renderCaptures([])
  captureStatus('収集履歴を消去しました。')
})

async function initAssistAndCaptureState() {
  if (!localStore) {
    applySettingsToForm(DEFAULT_SETTINGS)
    renderLogs([])
    renderPending([])
    renderCaptures([])
    return
  }
  const data = await localStore.get([
    STORAGE_KEYS.SETTINGS,
    STORAGE_KEYS.ACTIVITY_LOG,
    STORAGE_KEYS.PENDING_QUEUE,
    STORAGE_KEYS.CAPTURES
  ])
  applySettingsToForm(data[STORAGE_KEYS.SETTINGS])
  renderLogs(data[STORAGE_KEYS.ACTIVITY_LOG])
  renderPending(data[STORAGE_KEYS.PENDING_QUEUE])
  renderCaptures(data[STORAGE_KEYS.CAPTURES])

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return
    if (changes[STORAGE_KEYS.SETTINGS]) applySettingsToForm(changes[STORAGE_KEYS.SETTINGS].newValue)
    if (changes[STORAGE_KEYS.ACTIVITY_LOG]) renderLogs(changes[STORAGE_KEYS.ACTIVITY_LOG].newValue)
    if (changes[STORAGE_KEYS.PENDING_QUEUE]) renderPending(changes[STORAGE_KEYS.PENDING_QUEUE].newValue)
    if (changes[STORAGE_KEYS.CAPTURES]) renderCaptures(changes[STORAGE_KEYS.CAPTURES].newValue)
  })
}

initAssistAndCaptureState().catch(() => {})

if (!validClientId(oauth?.client_id)) {
  $('connect').disabled = true
  status('この版では Google 接続の準備が完了していません。配布元に設定済みの版をお問い合わせください。', true)
}
