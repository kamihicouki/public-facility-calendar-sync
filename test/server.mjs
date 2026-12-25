// 外部接続なしで再現する。実サイトのHTMLや個人情報は使用しない。
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
const months = {202612:[85,126],202701:[0,78],202702:[0,38],202703:[0,5],202704:[0,0],202705:[58,0]}
const link = (action, label) => `<a href="#" onclick="isSubmitDataSet('${action}');return false;">${label}</a>`
const menu = '<a href="#" onclick="oneClickSubmit(\'txtFunctionCode\',\'Enter\',\'YoyakuQuery\');return false;">予約照会・取消</a>'
const nav = '<form method="post" action="/menu/Menu.cgi"><a href="#" onclick="isNextFuncCodeSet(\'YoyakuQuery\')">予約照会・取消</a></form>'
function list(data) {
  const month = data.get('riyoShinseiYM') || '202612'
  const size = +(data.get('reqDisplayInfoNum') || 30)
  const order = data.get('reqDisplayInfoOrder') || '2'
  const page = +(data.get('pageIndex') || 0)
  if (!Object.hasOwn(months, month) || ![5,10,30,50].includes(size) || !Number.isInteger(page)) return '条件エラー'
  const [used, cancelled] = months[month], total = used+cancelled
  const select = (name, options, value) => '<select name="'+name+'">'+Object.entries(options).map(([k,v]) =>
    `<option value="${k}" ${k==value?'selected':''}>${v}</option>`).join('')+'</select>'
  const start = page * size, end = Math.min(start+size,total)
  const records = Array.from({length:total},(_,i)=>({
    i, day: 1 + Math.floor(i/8), member: i%2, facility: ['青空体育館','若葉公民館'][Math.floor(i/4)%2]
  }))
  if (order === '0') records.sort((a,b)=>a.member-b.member)
  if (order === '1') records.sort((a,b)=>a.facility.localeCompare(b.facility,'ja'))
  const rows = records.slice(start,end).map(({i,day,member,facility})=>{
    const hour = 9+2*(Math.floor(i/2)%4)
    return `<tr onclick="oneClickSubmit('selectedYoyakuUniqKey','Enter','${month}_000_00_0_0000_${String(i).padStart(6,'0')}_0');">
    <td><table class="none_style"><tr><td></td><td>${month.slice(0,4)}年${+month.slice(4)}月${day}日(月)<br>架空${member}</td></tr></table></td>
    <td>${i>=used?'【取消済み】<br><br>':''}${facility}<br>体育室Ａ</td>
    <td>${String(hour).padStart(2,'0')}:00～<br>${hour+2}:00</td>
    <td>バドミントン （${month==='202705' && i<50 && i%2 ? '２':'１'}面）</td><td>${i>=used?'―':'700円<br>決済予定<br>クレジットカード'}</td></tr>`
  }).join('')
  return nav+`<form name="yoyaku.RiyoshaYoyakuList.Form" method="post" action="/yoyaku/RiyoshaYoyakuList.cgi">
  <p>利用者名：テスト団体</p><h1>予約一覧照会</h1>
  <input type="hidden" name="pageIndex" value="${page}">
  利用年月 ${select('riyoShinseiYM',Object.fromEntries(Object.keys(months).map(m=>[m,m.slice(0,4)+'年'+m.slice(4)+'月'])),month)}
  表示件数 ${select('reqDisplayInfoNum',{5:5,10:10,30:30,50:50},size)}
  表示順 ${select('reqDisplayInfoOrder',{0:'利用者番号',1:'施設名',2:'利用日時'},order)}
  ${link('Setup','表示')}
  <p>利用件数： ${used}件　取消件数： ${cancelled}件　利用合計： 0円</p>
  <table summary="予約一覧検索結果" border="1">
  <tr><td colspan="2">${total}件中 ${start+1}～${end}件を表示</td><td colspan="2">${page?link('PrevPage','前の'+size+'件'):''} ${end<total?link('NextPage','次の'+size+'件'):''}</td></tr>
  <tr><th>利用日<br>利用者番号</th><th>施設名</th><th>区分<br>(時間帯)</th><th>ジャンル</th><th>利用料金<br>申込状態<br>支払方法</th></tr>
  ${rows}<tr><td colspan="5"></td></tr></table></form>`
}
createServer(async (req,res)=>{
  const path = req.url.split('?')[0]
  if (/^\/(extension\/(preflight.mjs|months.mjs|auth.mjs|sync.mjs|style.css|calendar.mjs|format.mjs|site.mjs|regions.mjs|settings.mjs|assist-core.mjs|dom-capture.mjs|instant-sync.mjs)|test\/demo.mjs)$/.test(path)) {
    res.setHeader('Content-Type', path.endsWith('css')?'text/css':'text/javascript')
    return res.end(await readFile(new URL('..'+path,import.meta.url)))
  }
  res.setHeader('Content-Type','text/html;charset=UTF-8')
  if(path==='/demo') {
    const html = await readFile(new URL('../extension/sync.html',import.meta.url),'utf8')
    return res.end(html.replace('href="style.css"','href="/extension/style.css"').replace('<main>','<main><strong>ローカルテスト専用 ・ Google接続なし</strong><iframe title="模擬サイト" src="/pause" style="width:100%"></iframe>').replace('src="sync.mjs"','src="/test/demo.mjs"'))
  }
  let raw = ''
  for await(const chunk of req) raw += chunk
  const data = new URLSearchParams(raw)
  if (path==='/yoyaku/RiyoshaYoyakuList.cgi' && data.get('action')==='Enter' && data.get('selectedYoyakuUniqKey'))
    return res.end('<p>申込日：2026年10月01日（木）</p>')
  const screens = {
    '/pause':'<form name="menu.PauseRiyoshaInfo.Form" method="post" action="/menu/PauseRiyoshaInfo.cgi">現在、一時停止中です。'+link('Continue','処理選択に進む')+'</form>',
    '/menu/PauseRiyoshaInfo.cgi':'<form method="post" action="/menu/Menu.cgi">処理選択 '+menu+'</form>',
    '/yoyaku/CalendarStatusBrowser.cgi':'<p>利用者名：テスト団体</p><div class="kaikan_title">青空体育館</div><table summary="空き状況を確認するための表"><tr><td class="shisetu_name"><strong>体育室Ａ</strong></td></tr><tr><th>時間帯</th><th class="day">12月28日</th></tr><tr><td class="facmdstime">09:00～11:00</td><td><input type="hidden" name="checkYoyakuStatus" value="1"><input type="image" src="btn_aki.gif" alt="空き"></td></tr></table><div id="pagerbox"><a href="/yoyaku/CalendarStatusSelect.cgi" onclick="return true;">次に進む</a></div>',
    '/yoyaku/CalendarStatusSelect.cgi':'<p>利用者名：テスト団体</p><form method="post" action="/yoyaku/ShinseiEntry.cgi"><table><tr><th>施設</th><td>青空体育館</td></tr><tr><th>利用日</th><td>2026年12月28日</td></tr><tr><th>時間</th><td>09:00～11:00</td></tr></table><input type="text" name="numberOfRiyosha" value=""><input type="text" name="nameOfRiyosha" value="テスト団体"><div id="pagerbox"><a href="#" onclick="document.forms[0].submit();return false;">次に進む</a></div></form>',
    '/yoyaku/ShinseiEntry.cgi':'<p>利用者名：テスト団体</p><textarea name="txtAgreement">利用規約</textarea><a href="#" onclick="return false;"><img id="img_chkRiyoKiyaku" alt="利用規約に同意"></a><div class="centered-paranemic-ul-div"><ul><li><a href="/yoyaku/ReserveComplete.cgi" onclick="isSubmitDataSetConfirm(\'Enter\');return true;">確定する</a></li></ul></div>',
    '/yoyaku/ReserveComplete.cgi':'<p>利用者名：テスト団体</p><div class="numbox">予約番号: 2026-123456</div><p>予約申込が完了しました。</p><a href="/yoyaku/CalendarStatusBrowser.cgi" onclick="isSubmitDataSet(\'StatusSelect\');return true;">同条件で予約</a>',
    '/yoyaku/YoyakuDetail.cgi':'<p>利用者名：テスト団体</p><input type="hidden" name="selectedYoyakuUniqKey" value="202612_000_00_0_2026_123456_0"><table summary="予約内容詳細"><tr><th>施設名</th><td>青空体育館</td></tr><tr><th>利用日</th><td>2026年12月28日</td></tr><tr><th>時間</th><td>09:00～11:00</td></tr></table><a href="/yoyaku/CancelComplete.cgi"><input type="button" value="予約取消"></a>',
    '/yoyaku/CancelComplete.cgi':'<p>利用者名：テスト団体</p><p>予約取消完了</p>',
    '/other':nav, '/login':'ログインしてください', '/maintenance':'メンテナンス中',
    '/':'<a href="/pause">一時停止</a>　<a href="/menu/PauseRiyoshaInfo.cgi">処理選択</a>　<a href="/other">共通メニュー</a>　<a href="/yoyaku/CalendarStatusBrowser.cgi">予約カレンダー</a>　<a href="/yoyaku/YoyakuDetail.cgi">予約詳細</a>　<a href="/demo?tab=1">同期テスト</a>'
  }
  const content = ['/menu/Menu.cgi','/yoyaku/RiyoshaYoyakuList.cgi'].includes(path)?list(data):screens[path] || '404'
  res.end(`<!doctype html><meta charset="utf-8"><title>模擬あじさいネット</title>${content}
  <script>
  function oneClickSubmit(name){ if(name==='txtFunctionCode')document.forms[0].submit() }
  function isNextFuncCodeSet(){document.forms[0].submit()}
  function isSubmitDataSetConfirm(){ return true }
  function isSubmitDataSet(action){
    const f=document.forms[document.forms.length-1]
    if(f && f.pageIndex) f.pageIndex.value=action==='Setup'?0:Number(f.pageIndex.value)+(action==='NextPage'?1:-1)
    if(f) f.submit()
  }
  </script>`)
}).listen(8788,'127.0.0.1',()=>console.log('http://127.0.0.1:8788/'))
