import test from 'node:test'
import assert from 'node:assert/strict'
import {publish} from '../store/publish.mjs'

const itemId='oiohioehjoedmelhdibhmnpoeaiajcgl'
const env={CWS_PUBLISHER_ID:'mock',CWS_EXTENSION_ID:itemId,CWS_ACCESS_TOKEN:'mock'}
function mock(status,uploadState='SUCCEEDED'){
  const calls=[]
  const run=()=>publish(env,async(url,options)=>{
    const op=url.split(':').at(-1)
    calls.push(op)
    if(op==='fetchStatus')return Response.json({name:'publishers/mock/items/'+itemId,itemId,...status})
    if(op==='upload')return Response.json({uploadState})
    assert.deepEqual(JSON.parse(options.body),{publishType:'DEFAULT_PUBLISH',skipReview:false})
    return Response.json({state:'PENDING_REVIEW'})
  },async path=>path.endsWith('zip')?'zip':'{"version":"1.0.0"}')
  return {run,calls}
}
test('ストアの同版再送と別版審査中の上書きを防ぐ',async()=>{
  for (const crxVersion of ['1.0.0','0.9.0']) {
    const {calls,run}=mock({submittedItemRevisionStatus:{state:'PENDING_REVIEW',distributionChannels:[{crxVersion}]}})
    if(crxVersion==='1.0.0')await run()
    else await assert.rejects(run(),/Another revision/)
    assert.deepEqual(calls,['fetchStatus'])
  }
})
test('対象項目とアップロード成功を確認してから通常審査を申請',async()=>{
  await assert.rejects(mock({itemId:'other'}).run(),/unexpected/)
  await assert.rejects(mock({},'FAILED').run(),/Upload/)
  const {calls,run}=mock({})
  await run()
  assert.deepEqual(calls,['fetchStatus','upload','publish'])
})
