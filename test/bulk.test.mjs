import test from 'node:test'
import assert from 'node:assert/strict'
import {plan, uniqueLinks, bulkChoices, decisions} from '../extension/calendar.mjs'
const r = {id:'a1',from:'2027-01-08T00:00:00Z',to:'2027-01-08T02:00:00Z',date:'2027-01-08',genre:'バドミントン （３面）',place:'青空体育館 / 競技場（練習利用）'}
const e = {id:'event1',etag:'1',summary:'バドミントン（3面）｜青空体育館 競技場（練習利用）',location:'青空体育館',start:{dateTime:r.from},end:{dateTime:r.to}}
test('時刻が重なる別施設や異なる面数を除いて1件に絞る',()=>{
  const rows=plan([r],[{...e,id:'other',summary:'別施設'},e,{...e,id:'another',summary:e.summary.replace('3','1')}])
  assert.deepEqual(uniqueLinks(rows),[e.id])
  assert.equal(decisions(rows,bulkChoices(rows,[''],[true],'link',uniqueLinks(rows))).length,1)
})
test('複数の同一候補、同一内容の複数予約は一括対象外',()=>{
  assert.deepEqual(uniqueLinks(plan([r],[e,{...e,id:'other'}])),[''])
  assert.deepEqual(uniqueLinks(plan([r,{...r,id:'a2'}],[e])),['',''])
})
test('時刻・場所・面数の不一致や参加者付きは個別確認',()=>{
  for(const diff of [{end:{dateTime:'2027-01-08T03:00:00Z'}},{location:'別館'},{summary:e.summary.replace('3','2')},{attendees:[{}]},{locked:true}])
    assert.deepEqual(uniqueLinks(plan([r],[{...e,...diff}])),[''])
})
test('一括変更は表示中に限定し選択済みの予定を奪わない',()=>{
  const rows=plan([r,{...r,id:'a2',genre:'別競技'}],[e])
  const links=uniqueLinks(rows)
  assert.deepEqual(bulkChoices(rows,['',e.id],[true,false],'link',links),['',e.id])
  assert.deepEqual(bulkChoices(rows,['',''],[false,true],'create',links),['','create'])
  assert.deepEqual(bulkChoices(rows,[e.id,'create'],[true,false],'clear',links),['','create'])
})
test('更新は関連付け済みで変更のある行だけ',()=>{
  const rows=plan([r,{...r,id:'a2'}],[{...e,id:r.id,summary:'旧タイトル',extendedProperties:{private:{ajisaiId:r.id}}}])
  assert.deepEqual(bulkChoices(rows,['',''],[true,true],'update',uniqueLinks(rows)),[r.id,''])
})

test('短い件名では部屋・種目も照合し、新旧が重なれば保留',()=>{
  const current={...e,id:'ff',summary:'青空体育館 3面',
    description:'コート予約\n場所: 青空体育館 競技場（練習利用）\n時間: 09:00 ～ 11:00\n追加情報: バドミントン（３面）'}
  assert.deepEqual(uniqueLinks(plan([r],[current])),['ff'])
  assert.deepEqual(uniqueLinks(plan([r],[current,e])),[''])
  for(const description of ['',current.description.replace('競技場','別室'),current.description.replace('バドミントン','卓球')])
    assert.deepEqual(uniqueLinks(plan([r],[{...current,description}])),[''])
})
