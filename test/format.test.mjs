import test from 'node:test'
import assert from 'node:assert/strict'
import { collect, inspectSite, sites } from '../extension/site.mjs'
import { fields, plan, uniqueLinks } from '../extension/calendar.mjs'

const row = {key:'202701_123_456',date:'2027年1月2日',time:'09:00～\n11:00',place:'磯上体育館\n競技場（練習利用）',
  genre:'バドミントン （３面）',fee:' 700円\n決済予定\n\n クレジットカード ',displayName:'団体Ａ'}
const page = {source:'団体A',month:'202701',size:'50',order:'2',counts:[1,1],range:[2,1,2],next:false,
  rows:[row,{place:'【取消済み】'}]}
const read = detail=>collect(async cmd=>{
  if(cmd.action==='show') return page
  assert.deepEqual(cmd,{action:'detail',key:row.key,month:page.month,source:page.source})
  return detail
},[page.month],()=>{},page.source)

test('Field Finder main の説明欄、全項目の順序・空白・改行・料金内訳が一致する',async()=>{
  const {reservations:[r]}=await read({applicationDate:'2026年10月1日(木)'})
  const e={...fields(r),id:'ff',etag:'etag'}
  assert.equal(e.description,`コート予約
場所: 磯上体育館 競技場（練習利用）
時間: 09:00～ 11:00
予約ID: 202701_123_456
利用者名: 団体Ａ
申込日: 2026年10月1日(木)
利用料金: 700円（決済予定／クレジットカード）
追加情報: バドミントン （３面）`)
  assert.deepEqual(uniqueLinks(plan([r],[e])),['ff'])
  assert.deepEqual(uniqueLinks(plan([r],[{...e,description:e.description.replace(row.key,'別予約')}])),[''])
  for(const fee of ['―','1,200円','']){
    const desc=fields({...r,fee}).description
    assert.equal(desc.split('\n').find(l=>l.startsWith('利用料金:')),fee?'利用料金: '+fee:undefined)
  }
  const updated=fields({...r,fee:'900円'},{...e,id:r.id})
  assert.equal(updated.description,e.description.replace('700円（決済予定／クレジットカード）','900円'))
  await assert.rejects(read({}),/申込日/)
})

test('詳細照会は表示中の予約に限定し、曜日・ゼロ埋め・別利用者・ログイン切れを処理する',async()=>{
  let html='<td>申込日：</td><td>2026年 01月 02日（金）</td>'
  const doc={body:{innerText:'利用者名：団体Ａ'},URL:sites[0].root+'menu/Menu.cgi',characterSet:'UTF-8',
    querySelector:q=>q.includes('RiyoshaYoyakuList')?{
      action:{name:'action',value:''},
      getAttribute:name=>name==='action'?'/ajisai/yoyaku/RiyoshaYoyakuList.cgi':null,
      querySelector:()=>({value:page.month}),
      querySelectorAll:()=>[{innerText:'利用',getAttribute:()=>`oneClickSubmit('selectedYoyakuUniqKey','Enter','${row.key}')`}]
    }:null,
    defaultView:{FormData:class extends FormData { constructor(){super()} },fetch:async(url,opts)=>{
      assert.equal(url,sites[0].root+'yoyaku/RiyoshaYoyakuList.cgi')
      assert.equal(opts.body.has('txtFunctionCode'),false)
      assert.equal(opts.body.get('action'),'Enter')
      assert.equal(opts.body.get('selectedYoyakuUniqKey'),row.key)
      assert.equal(opts.redirect,'error')
      return new Response(html)
    }}}
  const run=(key=row.key)=>inspectSite({action:'detail',source:page.source,month:page.month,key},doc,sites[0])
  assert.deepEqual(await run(),{applicationDate:'2026年1月2日(金)'})
  assert.ok((await run('unknown')).error)
  html='利用者名：別団体\n申込日：2026年1月2日'
  assert.ok((await run()).error)
  html='<input type="password">'
  assert.ok((await run()).error)
})

import { applicationDates } from '../extension/calendar.mjs'

test('同じ利用者・予約の生成済み申込日だけを再利用し、取消と取得済みの詳細POSTを省く',async()=>{
  const date='2026年10月1日(木)'
  const {reservations:[r]}=await read({applicationDate:date})
  const meta={facilityAccount:'owner',facilitySite:'ajisai',ajisaiId:r.id,ajisaiSource:'v1'}
  const event={...fields(r),id:r.id,extendedProperties:{private:meta}}
  const lookup=applicationDates([event],'owner')
  assert.equal(lookup(r),date)
  const result=await collect(async cmd=>{
    assert.equal(cmd.action,'show')
    return page
  },[page.month],()=>{},page.source,'ajisai',lookup)
  assert.deepEqual(result.reservations,[r])
  assert.equal(applicationDates([event],'another')(r),undefined)
  for(const diff of [{status:'cancelled'},{id:'other'},{extendedProperties:{}},
    {description:event.description.replace(row.key,'other')},
    {description:event.description.replace(row.displayName,'別団体')},
    {description:event.description.replace(date,'2026年2月30日(月)')},
    {description:event.description.replace(date,'2026年10月1日(金)')},
    {description:event.description.replace('申込日:', '\n申込日:')}]){
    assert.equal(applicationDates([{...event,...diff}],'owner')(r),undefined)
  }
})

test('詳細は最大2件ずつ取得し、完了順が逆でも一覧順を維持する',async()=>{
  let running=0,peak=0
  const rows=['a','b','c'].map(key=>({...row,key}))
  const result=await collect(async cmd=>{
    if(cmd.action==='show')return {...page,counts:[3,0],range:[3,1,3],rows}
    peak=Math.max(peak,++running)
    if(cmd.key==='a')await new Promise(resolve=>setImmediate(resolve))
    running--
    return {applicationDate:cmd.key}
  },[page.month],()=>{},page.source)
  assert.equal(peak,2)
  assert.deepEqual(result.reservations.map(r=>r.applicationDate),['a','b','c'])
})
