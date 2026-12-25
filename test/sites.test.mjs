import test from 'node:test'
import assert from 'node:assert/strict'
import {sites,siteFor,inspectSite,parseRow,collect} from '../extension/site.mjs'
import {mirror,google} from '../extension/calendar.mjs'

const [kobe,osaka]=sites
test('対応自治体の HTTPS パスだけに限定する',()=>{
  assert.equal(siteFor(osaka.root+'menu/Login.cgi'),osaka)
  assert.equal(siteFor(kobe.root+'Welcome.cgi'),kobe)
  for(const url of [undefined,'http://reserve.opas.jp/osakashi/','https://reserve.opas.jp/other/','https://reserve.opas.jp.evil.test/osakashi/'])
    assert.equal(siteFor(url),undefined)
})
test('大阪市の表示順なし・利用実績一覧検索結果の明示的な空一覧だけを0件とする',async()=>{
  const option={value:'202612',text:'2026年12月'}
  const ym={options:[option],selectedOptions:[option]}, size={value:'5',options:[{text:'50'}]}
  const table={rows:[],innerText:' 該当する予約・利用申込がありません。'}
  let clicks=0
  const form={querySelectorAll:()=>[ym,size],querySelector:s=>s.includes('Setup')?{click(){clicks++}}:null}
  const doc={body:{innerText:'予約一覧照会 利用年月'},querySelectorAll:()=>[],
    querySelector:s=>s==='select'?{form}:s.includes('利用実績一覧検索結果')?table:null}
  const read=async cmd=>{
    assert.ok(inspectSite(cmd,doc,osaka).clicked)
    return inspectSite(null,doc,osaka)
  }
  const result=await collect(read,['202612'],()=>{},'',osaka.id)
  assert.equal(result.report[0].active,0)
  assert.equal(size.value,'50')
  assert.equal(clicks,1)
  table.innerText='通信エラー'
  await assert.rejects(collect(read,['202612'],()=>{},'',osaka.id))
})
test('同じ予約キーでもサイト別に識別し、旧版の神戸予定と大阪予定を相互に保護',async()=>{
  const raw={date:'2027年1月1日',time:'09:00～10:00',place:'体育館',genre:'練習',key:'common'}
  const a=await parseRow(raw,'202701'), b=await parseRow(raw,'202701',osaka.id)
  assert.notEqual(a.id,b.id)
  const api=google('test',async(_,opts)=>Response.json({...JSON.parse(opts.body),etag:'v1'}))
  const original=await api.write('cal',{reservation:a},'create')
  delete original.extendedProperties.private.facilitySite
  const event=await api.write('cal',{reservation:b},'create')
  for (const [site,r] of [[kobe,a],[osaka,b]]) {
    const p=mirror([r],[original,event],['202701'],site.id)
    assert.equal(p.rows[0].kind,'same')
    assert.equal(p.removals.length,0)
    assert.deepEqual(mirror([],[original,event],['202701'],site.id).removals.map(x=>x.event.id),[r.id])
  }
  assert.equal(mirror([b],[],['202701'],osaka.id).rows[0].kind,'new')
})

import {accountTag} from '../extension/calendar.mjs'
import {verifyBeforeWrite} from '../extension/preflight.mjs'
import {regions,findRegions,matches} from '../extension/regions.mjs'

test('40入口の状態と許可サイトが一致し、共同入口・通称でも検索できる',()=>{
  assert.equal(regions.length,40)
  assert.equal(new Set(regions.map(r=>r.id)).size,40)
  assert.equal(regions.filter(r=>['前6','全7'].includes(r.match)).length,38)
  for (const r of regions) assert.equal(siteFor(r.url)?.id,['同期可','照合のみ'].includes(r.state)?r.id:undefined)
  assert.equal(findRegions('オーパス').length,18)
  assert.equal(findRegions('芦屋市 体育館')[0].id,'taiikukan')
  assert.equal(findRegions('アジサイ')[0].id,'ajisai')
  assert.equal(findRegions('精華町')[0].areas.length,18)
  assert.ok(matches('ﾃﾆｽ １面','軟式テニス（1面）'))
})

test('49・50・51・100・101件を表示範囲どおり読み取る',async()=>{
  for(const total of [49,50,51,100,101]){
    let i=0
    const result=await collect(async cmd=>{
      assert.equal(cmd.action,i?'next':'show')
      const start=i+1
      const rows=[]
      while(i<Math.min(start+49,total)) rows.push({date:'2027年1月1日',time:'09:00～10:00',place:'会議室',genre:'合唱',key:String(++i)})
      return {month:'202701',size:'50',order:'2',counts:[total,0],range:[total,start,i],next:i<total,rows}
    },['202701'])
    assert.equal(result.reservations.length,total)
    assert.equal(result.report[0].pages,Math.ceil(total/50))
  }
})

test('別利用者、別施設、識別子のない手入力予定を隔離し、旧版のキーを維持',async()=>{
  const r=await parseRow({date:'2027年1月1日',time:'09:00～10:00',place:'会議室',genre:'合唱',key:'common'},'202701')
  assert.equal(r.id,'a1670e6793e97762dde0e4d19d9cb14f20fdd79759fcd798dab8b46d0f2ab546ec')
  r.account=await accountTag('ajisai','cal','A')
  const b=await accountTag('ajisai','cal','B')
  const event=await google('test',async(_,o)=>Response.json({...JSON.parse(o.body),etag:'v1'})).write('cal',{reservation:r},'create')
  const manual={...event,id:'manual',extendedProperties:{}}
  const list=(account,dedicated)=>mirror([],[event,manual],['202701'],'ajisai',dedicated,account).removals.map(x=>x.event.id)
  assert.deepEqual(list(b,false),[])
  assert.deepEqual(list(b,true),['manual'])
  assert.deepEqual(list(r.account,false),[r.id])
  assert.throws(()=>mirror([r],[event],['202701'],'ajisai',true,b),/別の利用者/)
  for (const site of ['sportsnet','manabinet','shimincenter','taiikukan'])
    assert.equal(mirror([],[event],['202701'],site,true,r.account).removals.length,0)
})
test('検証中の大阪・利用者不明・候補サイトでは反映前に止める',async()=>{
  for(const site of [osaka,kobe,{id:'sportsnet'}])
    await assert.rejects(verifyBeforeWrite({site,source:site===kobe?'':'A'}),/照合だけ/)
})

test('件数だけで表がない場合や、抽選・仮予約を含む一覧では停止',()=>{
  const form={querySelector:s=>s.includes('NextPage')?null:{}}
  const doc={body:{innerText:'利用件数：0件 取消件数：0件'},querySelector:s=>s.includes('RiyoshaYoyakuList')?form:null}
  assert.match(inspectSite(null,doc,kobe).error,/表/)
  for(const state of ['抽選中','仮予約','キャンセル待ち']){
    const table={rows:[{innerText:'',getAttribute:()=>'',cells:['','','','',state].map(innerText=>({innerText}))}]}
    doc.querySelector=s=>s.includes('RiyoshaYoyakuList')?form:s.includes('予約一覧検索結果')?table:null
    assert.match(inspectSite(null,doc,kobe).error,/未確定/)
  }
})

test('神戸市の0件月は件数・検索結果表がなくても空警告テーブルを0件として扱う',async()=>{
  const option={value:'202612',text:'2026年12月'}
  const ym={options:[option],selectedOptions:[option],value:'202612'}
  const size={value:'50',options:[{text:'50'}]}
  const order={value:'2'}
  const warningTable={innerText:' 該当する予約・利用申込がありません。 '}
  let clicks=0
  const form={
    querySelector:s=>s.includes('riyoShinseiYM')?ym:s.includes('reqDisplayInfoNum')?size:s.includes('reqDisplayInfoOrder')?order:s.includes('Setup')?{click(){clicks++}}:null,
    querySelectorAll:s=>s==='table'?[warningTable]:[]
  }
  const errEl={innerText:''}
  const doc={
    body:{innerText:'利用者名：テスト団体\n利用年月 2026年12月 該当する予約・利用申込がありません。'},
    querySelector:s=>s.includes('RiyoshaYoyakuList')?form:s==='#errcolumn'?errEl:null,
    querySelectorAll:()=>[]
  }
  const read=async cmd=>{
    assert.ok(inspectSite(cmd,doc,kobe).clicked)
    return inspectSite(null,doc,kobe)
  }
  const result=await collect(read,['202612'],()=>{},'テスト団体',kobe.id)
  assert.equal(result.report[0].active,0)
  assert.equal(result.report[0].cancelled,0)
  assert.equal(clicks,1)

  warningTable.innerText='エラーが発生しました'
  await assert.rejects(collect(read,['202612'],()=>{},'テスト団体',kobe.id))
})
