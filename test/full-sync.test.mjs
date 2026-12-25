import test from 'node:test'
import assert from 'node:assert/strict'
import {applicationDates,fullPlan,verifyFullPlan,fields,google,mirror} from '../extension/calendar.mjs'
import {verifyBeforeWrite} from '../extension/preflight.mjs'
const months=['202701']
const r={id:'a100',reservationId:'key',riyoshaName:'団体',applicationDate:'2026年10月1日(木)',account:'A',siteId:'ajisai',date:'2027-01-04',
  from:'2027-01-04T01:00:00Z',to:'2027-01-04T03:00:00Z',genre:'合唱',place:'会館 / 研修室'}
const csv={...fields(r),id:'csv',etag:'v1',description:fields(r).description+'\n\n追記'}
const plan=(events,rows=[r])=>fullPlan(rows,events,months,'A')
test('既存CSVを同じ予定IDで上書きし、再実行では変更しない',async()=>{
  const {writes:[w]}=plan([csv])
  assert.equal(w.row.kind,'overwrite')
  const api=google('demo',async(url,options)=>{
    assert.equal(options.method,'PATCH')
    assert.ok(url.endsWith('/events/csv'))
    assert.equal(options.headers['If-Match'],'v1')
    return Response.json({...csv,...JSON.parse(options.body),etag:'v2'})
  })
  const saved=await api.write('calendar',w.row,w.choice)
  assert.equal(saved.description,fields(r).description)
  assert.equal(saved.extendedProperties.private.ajisaiId,r.id)
  assert.equal(applicationDates([saved],'A')(r),r.applicationDate)
  assert.equal(plan([saved]).writes.length,0)
  assert.equal(plan([saved]).unchanged,1)
  assert.equal(plan([{...saved,summary:'edited'}]).writes[0].row.kind,'overwrite')
})
test('曖昧な重複は作成後に削除し、期間外・保護予定は残す',()=>{
  const events=[csv,{...csv,id:'dup'},{...csv,id:'protected',summary:'　＃保持'},
    {...csv,id:'p',summary:'#保持'},{...csv,id:'outside',start:{date:'2026-12-31'}}]
  const full=plan(events)
  assert.equal(full.protectedCount,2)
  assert.deepEqual(full.writes.map(w=>w.choice),['create','delete','delete'])
  assert.deepEqual(full.writes.slice(1).map(w=>w.event.id),['csv','dup'])
  assert.equal(plan(events,[]).writes.length,2)
  assert.equal(plan([{...csv,id:r.id,summary:'#維持'}]).writes.length,0)
})
test('予定の移動や変更、別利用者・別期間の予約、ロックを検知して停止',()=>{
  const full=plan([csv])
  const session={rows:[{reservation:r}],months,account:'A',full,confirmed:full.writes}
  assert.throws(()=>verifyFullPlan(session,[{...csv,etag:'new'}]),/変わりました/)
  assert.throws(()=>plan([{...csv,id:r.id,start:{date:'2027-02-01'}}]),/期間外/)
  assert.throws(()=>plan([{...csv,locked:true}]),/削除できない/)
  assert.throws(()=>plan([],[{...r,account:'B'}]),/利用者/)
  assert.throws(()=>plan([],[{...r,date:'2027-02-01'}]),/取得期間/)
})
test('完全同期は取得直後でも全月を再取得し、0件月の変化も書き込み前に検出',async()=>{
  const full=plan([csv],[])
  const session={...mirror([],[csv],months),site:{id:'ajisai'},id:'cal',source:'団体',dedicated:true,
    report:[{month:months[0],active:0,cancelled:0,pages:1}],account:'A',full,confirmed:full.writes,collectedAt:1}
  const calls=[]
  const page={kind:'list',source:'団体',months,month:months[0],size:'50',order:'2',counts:[0,0],next:false,rows:[]}
  const run=()=>verifyBeforeWrite(session,{events:async()=>[csv]},()=>{},()=>2,
    ()=>async cmd=>{calls.push(cmd?.action);return page})
  await run()
  assert.deepEqual(calls,[undefined,'refreshList','show'])
  page.counts=[0,1]
  page.rows=[{place:'【取消済み】'}]
  page.range=[1,1,1]
  await assert.rejects(run(),/予約情報が変わりました/)
})
