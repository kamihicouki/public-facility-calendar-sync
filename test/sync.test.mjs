import test from 'node:test'
import assert from 'node:assert/strict'
import { openList, collect, parseRow, inspectSite } from '../extension/site.mjs'
import { google, plan, decisions } from '../extension/calendar.mjs'

const raw = {key:'abc',date:'2027年1月2日(土)',time:'09:00～\n11:00',place:'青空体育館\n体育室Ａ',genre:'バドミントン （１面）'}
const reservation = await parseRow(raw,'202701')
const csv = {id:'csv1', summary:'練習',location:'青空体育館',start:{dateTime:'2027-01-02T09:00:00+09:00'},end:{dateTime:reservation.to},etag:'v1'}
const page = (n=0) => ({
  month:'202701',size:'50',order:'2',counts:[58,20],range:[78,n+1,Math.min(78,n+50)],next:n===0,
  rows:Array.from({length:n?28:50},(_,i)=>({...raw,key:String(n+i),place:n+i>=58?'【取消済み】':raw.place}))
})

test('一時停止・処理選択・一覧からの開始',async()=>{
  for (const start of [0,1,2]) {
    const states = [{kind:'continue'},{kind:'menu'},{kind:'list',months:['202701']}].slice(start)
    let last
    const list = await openList(async cmd=>{
      assert.equal(cmd?.action,last?.kind)
      return last = states.shift()
    })
    assert.equal(list.paused,start===0)
  }
})
test('ログイン・メンテナンスはエラー',()=>{
  for (const text of ['ログインしてください','メンテナンス中'])
    assert.ok(inspectSite(null,{body:{innerText:text},querySelector:()=>null}).error)
})
test('50+28件、同じ日時・施設でもキーごとに保持、取消除外',async()=>{
  const {reservations,report} = await collect(async cmd=>page(cmd.action==='next'?50:0),['202701'])
  assert.equal(new Set(reservations.map(r=>r.id)).size,58)
  assert.deepEqual(report,[{month:'202701',pages:2,active:58,cancelled:20}])
  assert.equal(reservations[0].from,'2027-01-02T00:00:00.000Z')
  assert.ok(!JSON.stringify(reservations).includes('利用者番号'))
})
test('欠落・ページ循環・重複・取消数相違は失敗',async()=>{
  for (const change of [p=>p.next=false,p=>p.rows.pop(),p=>p.rows[1]=p.rows[0],p=>p.range[1]++,p=>p.counts=[57,21],p=>p.month='202702']) {
    const p=page()
    change(p)
    await assert.rejects(collect(async cmd=>cmd.action==='show'?p:page(50),['202701']))
  }
  await assert.rejects(collect(async()=>page(),['202701']))
})
test('0件・月外・存在しない日付・逆転時刻・キー欠落',async()=>{
  assert.deepEqual((await collect(async()=>({...page(),next:false,counts:[0,0],rows:[],range:null}),['202701'])).reservations,[])
  for (const data of [{date:'2027年2月1日'},{date:'2027年1月32日'},{time:'11:00～09:00'},{key:null}])
    await assert.rejects(parseRow({...raw,...data},'202701'))
})
test('架空CSV 58件は候補、未一致も保留、二重関連付け禁止',async()=>{
  const rs = await Promise.all(Array.from({length:58},(_,i)=>parseRow({...raw,key:String(i),date:'2027年1月'+(i%29+1)+'日'},'202701')))
  const events = rs.map((r,i)=>({...csv,id:'e'+i,start:{dateTime:r.from},end:{dateTime:r.to}}))
  const rows = plan(rs,events)
  assert.ok(rows.every(row=>row.kind==='review' && row.candidates.length===2))
  assert.equal(decisions(rows,[]).length,0)
  assert.throws(()=>decisions(rows,rows.map(()=> 'e0')))
  assert.equal(decisions(rows,events.map(e=>e.id)).length,58)
  assert.ok(plan(rs,[]).every(row=>row.kind==='csv'))
})
test('関連付けは元予定を維持。無関係な予定や招待に書き込まない',async()=>{
  const calls=[]
  const api=google('test',async(url,opts)=>{calls.push(opts);return Response.json({})})
  const rows=plan([reservation],[csv,{...csv,id:'other',attendees:[{}]}])
  assert.throws(()=>decisions(rows,['other']))
  await api.write('cal',rows[0],'csv1')
  assert.equal(calls[0].method,'PATCH')
  assert.equal(calls[0].headers['If-Match'],'v1')
  const body=JSON.parse(calls[0].body)
  assert.deepEqual(Object.keys(body),['extendedProperties'])
  assert.equal(plan([reservation],[{...csv,...body}])[0].kind,'same')
  assert.deepEqual(plan([], [csv]),[])
})
test('同一予約の再実行と変更検知、時刻・場所・ジャンルの反映',async()=>{
  const r=await parseRow({...raw,date:'2027年5月1日'},'202705')
  const api=google('test',async(url,opts)=>Response.json({...JSON.parse(opts.body),etag:'v1'}))
  const [row]=plan([r],[])
  assert.equal(row.kind,'new')
  const event=await api.write('cal',row,'create')
  assert.match(event.id,/^[0-9a-v]{5,1024}$/)
  assert.equal(event.location,'青空体育館')
  assert.equal(event.summary,'青空体育館 1面')
  assert.equal(event.colorId,'2')
  assert.equal(event.description,'コート予約\n場所: 青空体育館 体育室Ａ\n時間: 09:00～ 11:00\n予約ID: abc\n追加情報: バドミントン （１面）')
  assert.equal(plan([r],[event])[0].kind,'same')
  assert.equal(plan([r],[{...event,summary:'変更'}])[0].kind,'update')
  assert.equal(plan([r],[event,{...event,id:'copy'}])[0].kind,'conflict')
})
test('Googleのカレンダー・予定一覧のページングと年越し',async()=>{
  const urls=[]
  const api=google('test',async path=>{
    const url=new URL(path)
    urls.push(url)
    const second=url.searchParams.has('pageToken')
    return Response.json({items:[{id:String(urls.length)}],nextPageToken:second?undefined:'n'})
  })
  assert.equal((await api.calendars()).length,2)
  assert.equal((await api.events('a#b',['202612','202701'])).length,4)
  assert.equal(urls.at(-1).searchParams.get('timeMax'),'2027-01-31T15:00:00.000Z')
  assert.match(urls.at(-1).pathname,/a%23b/)
})
test('Google API競合を自動再送しない',async()=>{
  for(const status of [401,403,409,412,429,500]){
    let count=0
    const api=google('test',async()=>{count++;return new Response(null,{status})})
    await assert.rejects(api.write('cal',{reservation},'create'),new RegExp(String(status)))
    assert.equal(count,1)
  }
})

test('Field Finderの固定面数・面数なし・施設色',async()=>{
  const api=google('test',async(url,opts)=>Response.json(JSON.parse(opts.body)))
  for (const [place,genre,summary,colorId] of [
    ['兵庫区文化センター','バドミントン（１面）','兵庫区文化センター 3面','11'],
    ['葺合公民館','バドミントン','葺合公民館 2面','7'],
    ['南須磨公民館','','南須磨公民館','7'],
    ['磯上体育館','バドミントン ３ 面','磯上体育館 3面','2']
  ]) {
    const r={...reservation,place,genre}
    const event=await api.write('cal',{reservation:r},'create')
    assert.equal(event.summary,summary)
    assert.equal(event.colorId,colorId)
    assert.equal(event.description.includes('追加情報:'),!!genre)
  }
})

test('旧形式の同期予定を同じIDで更新し、再照合では変更なし。手書きメモは保つ',async()=>{
  const r=reservation
  const api=google('test',async(url,opts)=>{
    assert.equal(opts.method,'PATCH')
    assert.ok(url.endsWith('/'+r.id))
    return Response.json(JSON.parse(opts.body))
  })
  const old={...csv,id:r.id,summary:r.genre+'｜'+r.place,location:r.place,extendedProperties:{private:{ajisaiId:r.id}}}
  for(const description of ['', '持ち物メモ']){
    const e={...old,description}
    const [row]=plan([r],[e])
    assert.equal(row.kind,'update')
    const patch=await api.write('cal',row,r.id)
    assert.equal(patch.summary,'青空体育館 1面')
    const updated={...e,...patch}
    assert.equal(plan([r],[updated])[0].kind,'same')
    if(description) assert.ok(updated.description.endsWith('\n\n'+description))
    else assert.equal(plan([{...r,place:'青空体育館 / 体育室Ｂ'}],[updated])[0].kind,'update')
  }
})

test('月別の全ページを確認してから詳細へ進み、後続月の件数が不正なら詳細も開始しない',async()=>{
  for(const invalid of [true,false]){
    const calls=[]
    const run=()=>collect(async cmd=>{
      calls.push(cmd.action)
      if(cmd.action==='detail'){
        assert.equal(cmd.month,'202701')
        return {applicationDate:'2026年10月1日(木)'}
      }
      if(cmd.month==='202702')return {...page(),source:'A',month:'202702',next:false,counts:[0,0],range:null,rows:invalid?[raw]:[]}
      return {...page(cmd.action==='next'?50:0),source:'A'}
    },['202701','202702'],()=>{},'A')
    if(invalid)await assert.rejects(run(),/不一致/)
    else assert.equal((await run()).reservations.length,58)
    assert.deepEqual(calls,['show','next','show',...Array(invalid?0:58).fill('detail')])
  }
})
