import test from 'node:test'
import assert from 'node:assert/strict'
import { verifyBeforeWrite } from '../extension/preflight.mjs'
import { mirror } from '../extension/calendar.mjs'

const month = '202701'
const event = {id:'test',summary:'test',etag:'v1',start:{date:'2027-01-04'},end:{date:'2027-01-05'}}
const limit = 900000
function setup(age) {
  const calls = []
  const session = {
    ...mirror([], [event], [month]), id:'cal', site:{id:'ajisai'}, source:'団体', tabId:7, collectedAt:1000000,
    confirmed:[{event,choice:'delete'}], report:[{month,pages:2,active:0,cancelled:78}]
  }
  const api = {events:async()=>{ calls.push('google'); return [event] }}
  const getTab = () => async command => {
    calls.push(command?.action ?? 'read')
    if (!command) return {kind:'list',source:'団体'}
    const first = command.action === 'show'
    return {month,source:'団体',size:'50',order:'2',counts:[0,78],next:first,
      range:first?[78,1,50]:[78,51,78],
      rows:Array(first?50:28).fill({place:'【取消済み】'})}
  }
  const run = () => verifyBeforeWrite(session,api,()=>{},()=>1000000+age,getTab)
  return {calls,session,api,run}
}

test('取得直後と15分ちょうどはタブの表示確認とGoogle照合のみ',async()=>{
  for (const age of [0,limit-1,limit]) {
    const {run,calls} = setup(age)
    await run()
    assert.deepEqual(calls,['read','google'])
  }
})
test('15分を1ミリ秒超過、時計の逆行、取得時刻なしは全ページを再取得',async()=>{
  for (const age of [limit+1,-1,null]) {
    const {run,calls,session} = setup(age)
    if (age===null) delete session.collectedAt
    await run()
    assert.deepEqual(calls,['read','show','next','google'])
  }
})
test('15分以内も利用者切替とGoogleの変更を検出して中断',async()=>{
  const a = setup(1)
  a.session.source = '別団体'
  await assert.rejects(a.run(),/利用者/)
  const b = setup(1)
  b.api.events = async()=>[{...event,etag:'v2'}]
  await assert.rejects(b.run(),/予定または保護状態/)
})
test('期限切れで予約件数が変わった場合は中断',async()=>{
  const {run,session} = setup(limit+1)
  session.report[0].cancelled = 77
  await assert.rejects(run(),/予約情報/)
})
test('削除なしでは一覧を再取得せず利用者とGoogleを再確認',async()=>{
  const {run,calls,session} = setup(limit+1)
  session.confirmed = [{choice:'create'}]
  await run()
  assert.deepEqual(calls,['read','google'])
})
