const frame = document.querySelector('iframe')
// 5月の架空の58件と同じ時間帯に、各2件のCSV予定を置く。
const events = Array.from({length:58}, (_,i) => {
  const day = 1 + Math.floor(i/8), hour = 9 + 2*(Math.floor(i/2)%4)
  const at = h => ({dateTime:new Date(Date.UTC(2027,4,day,h-9)).toISOString()})
  const location = ['青空体育館','若葉公民館'][Math.floor(i/4)%2]
  const summary = 'バドミントン（' + (i<50 ? 1+i%2 : 1) + '面）｜' + location + ' 体育室Ａ'
  return {id:'csv'+i,summary,location,
    start:at(hour),end:at(hour+2),etag:'v1'}
})
// 「ミラー確認用」だけに、全件取消と月境界を再現する架空の予定を用意する。
const sample = (id,summary,day,extra={})=>({
  id,summary,etag:'v1',start:{dateTime:day+'T09:15:00+09:00'},end:{dateTime:day+'T15:30:00+09:00'},...extra
})
const mirrorEvents = [
  sample('test','test','2027-01-04'),
  sample('protected','　＃休館日','2027-01-05'),
  sample('keep','#自主練習','2027-01-06'),
  sample('weekly_1','定例練習','2027-01-07',{location:'青空体育館',recurringEventId:'weekly'}),
  sample('guest','打ち合わせ','2027-01-08',{attendees:[{}]}),
  sample('day','施設確認','2027-01-10',{start:{date:'2027-01-10'},end:{date:'2027-01-11'}}),
  sample('outside','前月からの予定','2026-12-31',{end:{dateTime:'2027-01-01T11:00:00+09:00'}})
]
let current, version = 0
const memStore = {}
const storeListeners = []
window.chrome ??= {}
Object.assign(window.chrome, {
  action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
  storage: {
    local: {
      get: async keys => {
        if (!keys) return { ...memStore }
        const list = Array.isArray(keys) ? keys : [keys]
        return Object.fromEntries(list.filter(k => Object.hasOwn(memStore, k)).map(k => [k, memStore[k]]))
      },
      set: async items => {
        const changes = {}
        for (const [k, v] of Object.entries(items)) {
          changes[k] = { oldValue: memStore[k], newValue: v }
          memStore[k] = v
        }
        storeListeners.forEach(fn => fn(changes, 'local'))
      }
    },
    onChanged: { addListener: fn => storeListeners.push(fn) }
  },
  runtime: {
    getManifest:()=>({oauth2:{client_id:'123456789012-local.apps.googleusercontent.com',scopes:[]}}),
    sendMessage: async msg => {
      if (msg?.type === 'RETRY_PENDING_QUEUE') return { ok: true, done: 0, remaining: 0, errors: [] }
      if (msg?.type === 'CAPTURE_ACTIVE_TAB') {
        const mod = await import('/extension/dom-capture.mjs')
        const snapshot = mod.capturePageStructure(frame.contentDocument, frame.contentWindow.location.href, { maskPii: msg.maskPii })
        const list = mod.appendCapture(memStore.ajisaiPageCaptures, snapshot, 30)
        await window.chrome.storage.local.set({ ajisaiPageCaptures: list })
        return { ok: true, snapshot }
      }
      return { ok: true }
    }
  },
  identity: {getAuthToken:async()=>({token:'local'})},
  tabs:{query:async()=>[{id:1,url:'https://shisetsu-yoyaku.jp/ajisai/'}],get:async()=>({status:'complete'})},
  scripting:{executeScript:async ({func,args})=>{
    if (current !== frame.contentDocument) {
      current = frame.contentDocument
      version++
    }
    return [{documentId:String(version),result:args?.length===3?await func(args[0],current,args[2]):true}]
  }}
})
window.fetch = async (path,options)=>{
  if (path.includes('calendarList')) return Response.json({items:[{id:'mock',summary:'テスト用',accessRole:'owner'},{id:'mirror',summary:'ミラー確認用',accessRole:'owner'}]})
  const store = path.includes('/calendars/mirror/') ? mirrorEvents : events
  const at = t=>Date.parse(t.dateTime || t.date+'T00:00:00+09:00')
  if (options.method==='GET') {
    const q=new URL(path).searchParams
    const items=store.filter(e=>q.has('privateExtendedProperty') ? e.extendedProperties?.private?.ajisaiSource==='v1'
      : at(e.start)<Date.parse(q.get('timeMax')) && at(e.end)>Date.parse(q.get('timeMin')))
    return Response.json({items})
  }
  const index = store.findIndex(e=>e.id===path.split('/').at(-1))
  if (options.method !== 'POST' && (index<0 || options.headers['If-Match']!==store[index].etag))
    return new Response(null,{status:412})
  if (options.method==='DELETE') {
    store.splice(index,1)
    return new Response(null,{status:204})
  }
  const body = JSON.parse(options.body)
  if (options.method==='POST') store.push({...body,etag:'v1'})
  else Object.assign(store[index],body,{etag:store[index].etag+'x'})
  return Response.json(body)
}
await import('/extension/sync.mjs')
