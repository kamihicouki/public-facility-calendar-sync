import test from 'node:test'
import assert from 'node:assert/strict'
import {mirror, actionsFor, checkPreview, google, protectedTitle, editable} from '../extension/calendar.mjs'
import {collect} from '../extension/site.mjs'

const months = ['202701']
const r = {id:'r1',date:'2027-01-04',from:'2027-01-04T00:15:00Z',to:'2027-01-04T06:30:00Z',place:'体育館 / 体育室',genre:'練習'}
const event = (id,summary='test',extra={})=>({id,summary,start:{dateTime:r.from},end:{dateTime:r.to},etag:'"v1"',...extra})
const linked = {extendedProperties:{private:{ajisaiId:r.id,ajisaiSource:'v1'}}}
const ids = p=>p.removals.map(x=>x.event.id)

test('テスト団体の全件取消でも手入力と取消後の関連付け予定が対象、半角・全角シャープを除外',async()=>{
  const result=await collect(async cmd=>{
    const offset=cmd.action==='next'?50:0
    return {month:'202701',source:'テスト団体',size:'50',order:'2',counts:[0,78],range:[78,offset+1,offset?78:50],next:!offset,
      rows:Array.from({length:offset?28:50},()=>({place:'【取消済み】'}))}
  },months,()=>{},'テスト団体')
  const p=mirror(result.reservations,[event('a'),event('b',' #保護'),event('c','　＃保護'),event('d','練習 #1',linked)],months)
  assert.equal(p.protectedCount,2)
  assert.deepEqual(ids(p),['a','d'])
  assert.deepEqual(actionsFor(p,[],['a']).map(x=>x.event.id),['a'])
  assert.throws(()=>actionsFor(p,[],['b']))
})
test('利用者切替、矛盾した0件、空の取得範囲は中断',async()=>{
  const page={month:'202701',source:'別団体',size:'50',order:'2',counts:[0,0],next:false,rows:[]}
  await assert.rejects(collect(async()=>page,months,()=>{},'テスト団体'),/利用者/)
  await assert.rejects(collect(async()=>({...page,range:[78,1,50]}),months),/不一致/)
  await assert.rejects(collect(async()=>page,[]))
})
test('日本時間の開始日で月境界を判定し、終日と各回を含めて昇順、親を除外',()=>{
  const p=mirror([],[
    event('last','月末',{start:{dateTime:'2027-01-31T14:59:00Z'},end:{dateTime:'2027-02-01T01:00:00Z'}}),
    event('prev','前月',{...linked,start:{dateTime:'2026-12-31T14:59:00Z'}}),
    event('first','月初',{start:{dateTime:'2026-12-31T15:00:00Z'}}),
    event('next','翌月',{start:{dateTime:'2027-01-31T15:00:00Z'}}),
    event('day','終日',{start:{date:'2027-01-02'},end:{date:'2027-01-03'}}),
    event('parent','親',{recurrence:['RRULE:FREQ=WEEKLY']}),
    event('instance','子',{recurringEventId:'parent',attendees:[{}]}),
    event('cancel','中止',{status:'cancelled'})
  ],months)
  assert.deepEqual(ids(p),['first','day','instance','last'])
})
test('保護した予定は予約一致・手動関連付け・更新・削除の全経路から外す',async()=>{
  let calls=0
  const api=google('test',async()=>{calls++})
  for(const title of ['#休み','　＃休み',' \t #test']){
    const e=event('id',title,linked)
    assert.ok(protectedTitle(e))
    assert.ok(!editable(e))
    const p=mirror([r],[e],months)
    assert.equal(p.rows[0].kind,'protected')
    assert.deepEqual(ids(p),[])
    assert.throws(()=>actionsFor(p,['id'],[]))
    assert.deepEqual(mirror([r],[event('other',title)],months).rows[0].candidates,[])
    await assert.rejects(api.write('cal',{reservation:r,kind:'update',candidates:[e]},'id'))
    await assert.rejects(api.remove('cal',e,months))
  }
  assert.equal(calls,0)
})
test('同一候補2件は個別保留、同時に関連付けと削除は不可',()=>{
  const a=event('a','練習｜体育館 体育室'),b={...a,id:'b'}
  const p=mirror([r],[a,b],months)
  assert.ok(p.removals.every(item=>item.candidates.length===1))
  assert.deepEqual(actionsFor(p,[''],[]),[])
  assert.throws(()=>actionsFor(p,['a'],['a']))
  assert.deepEqual(actionsFor(p,['a'],['b']).map(w=>w.choice),['a','delete'])
  assert.deepEqual(ids(mirror([r],[a],months)),[])
  assert.deepEqual(ids(mirror([r],[event('a','別名',linked)],months)),[])
})
test('確認以降の追加・消失・保護・ETag差異・予約対応の変化は中断',()=>{
  const a=event('a')
  const p=mirror([],[a],months)
  for(const list of [[],[a,event('b')],[{...a,summary:' #休み'}],[{...a,etag:'"v2"'}]])
    assert.throws(()=>checkPreview(p,mirror([],list,months)))
  assert.throws(()=>checkPreview(p,mirror([r],[a],months)))
  assert.doesNotThrow(()=>checkPreview(p,mirror([],[a],months)))
})
test('各回IDのみをIf-Match付きでDELETE、204の空レスポンスを処理',async()=>{
  const calls=[]
  const api=google('test',async(url,init)=>{calls.push({url,init});return new Response(null,{status:204})})
  await api.remove('a#b',event('instance','練習',{recurringEventId:'series',attendees:[{}]}),months)
  assert.match(calls[0].url,/calendars\/a%23b\/events\/instance$/)
  assert.equal(calls[0].init.method,'DELETE')
  assert.equal(calls[0].init.headers['If-Match'],'"v1"')
  assert.equal(calls[0].init.body,undefined)
  await assert.rejects(api.remove('a',event('series','親',{recurrence:['rule']}),months))
  await assert.rejects(api.remove('a',event('a'),['202702']))
  await assert.rejects(api.remove('a',event('a','test',{etag:null}),months))
  assert.equal(calls.length,1)
})
test('確認後に予定が変わった場合は412で中断し再送しない',async()=>{
  let calls=0
  const api=google('test',async()=>{calls++;return new Response(null,{status:412})})
  await assert.rejects(api.remove('a',event('a'),months),/412/)
  assert.equal(calls,1)
})
test('同時刻の別候補は他方の関連付け後も個別確認を維持する',()=>{
  const other=event('other')
  const p=mirror([r],[event('known','予約',linked),other],months)
  assert.deepEqual(ids(p),['other'])
  assert.deepEqual(p.removals[0].candidates,[0])
  assert.deepEqual(actionsFor(p,[''],[]),[])
})
