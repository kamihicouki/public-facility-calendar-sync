// 公開画面の調査台帳。実行を許可する入口は site.mjs で別途制限する。
export const kyoto = '京都府 京都市域 福知山市 綾部市 宇治市 宮津市 亀岡市 向日市 長岡京市 八幡市 京田辺市 南丹市 木津川市 大山崎町 久御山町 精華町 京丹波町 与謝野町'.split(' ')
export const regions = [
  ["ajisai", "兵庫県", "神戸市 あじさいネット", "https://shisetsu-yoyaku.jp/ajisai/Welcome.cgi", "同期可", "前6"],
  ["osakashi", "大阪府", "大阪市 OPAS", "https://reserve.opas.jp/osakashi/Welcome.cgi", "照合のみ", "全7"],
  ["sportsnet", "兵庫県", "西宮市 スポーツネットにしのみや", "https://yoyaku-nishi.growone.net/sportsnet/Welcome.cgi", "候補", "全7"],
  ["manabinet", "兵庫県", "西宮市 まなびネットにしのみや", "https://yoyaku-nishi.growone.net/manabinet/Welcome.cgi", "候補", "全7"],
  ["taiikukan", "兵庫県", "芦屋市 体育館・青少年センター", "https://shisetsu-yoyaku.city.ashiya.lg.jp/taiikukan/menu/Welcome.cgi", "候補", "全7"],
  ["shimincenter", "兵庫県", "芦屋市 市民センター", "https://shisetsu-yoyaku.city.ashiya.lg.jp/shimincenter/menu/Welcome.cgi", "候補", "全7"],
  ["teikyujo", "兵庫県", "芦屋市 芦屋公園テニスコート", "https://shisetsu-yoyaku.city.ashiya.lg.jp/teikyujo/menu/Welcome.cgi", "候補", "全7"],
  ["shioashiyaexchangecenter", "兵庫県", "芦屋市 潮芦屋交流センター", "https://shisetsu-yoyaku.city.ashiya.lg.jp/shioashiyaexchangecenter/menu/Welcome.cgi", "候補", "全7"],
  ["sogokoen", "兵庫県", "芦屋市 総合公園", "https://shisetsu-yoyaku.city.ashiya.lg.jp/sogokoen/menu/Welcome.cgi", "候補", "全7"],
  ["shiminkatsudo", "兵庫県", "芦屋市 あしや市民活動センター（リードあしや）", "https://shisetsu-yoyaku.city.ashiya.lg.jp/shiminkatsudo/menu/Welcome.cgi", "候補", "全7"],
  ["fukushicenter", "兵庫県", "芦屋市 福祉センター", "https://shisetsu-yoyaku.city.ashiya.lg.jp/fukushicenter/menu/Welcome.cgi", "候補", "全7"],
  ["kamimiyakawa", "兵庫県", "芦屋市 上宮川文化センター", "https://shisetsu-yoyaku.city.ashiya.lg.jp/kamimiyakawa/menu/Welcome.cgi", "候補", "全7"],
  ["danjokyodosankaku", "兵庫県", "芦屋市 男女共同参画センター（ウィザスあしや）", "https://shisetsu-yoyaku.city.ashiya.lg.jp/danjokyodosankaku/menu/Welcome.cgi", "候補", "全7"],
  ["uchidebunkacenter", "兵庫県", "芦屋市 打出教育文化センター", "https://shisetsu-yoyaku.city.ashiya.lg.jp/uchidebunkacenter/menu/Welcome.cgi", "候補", "全7"],
  ["osakafu", "大阪府", "大阪府営公園 OPAS", "https://reserve.opas.jp/osakafu/Welcome.cgi", "候補", "全7"],
  ["sakai", "大阪府", "堺市 OPAS", "https://reserve.opas.jp/sakai/Welcome.cgi", "候補", "全7"],
  ["toyonaka", "大阪府", "豊中市 OPAS", "https://reserve.opas.jp/toyonaka/Welcome.cgi", "候補", "全7"],
  ["ikeda", "大阪府", "池田市 OPAS", "https://reserve.opas.jp/ikeda/Welcome.cgi", "候補", "全7"],
  ["ibaraki", "大阪府", "茨木市 OPAS", "https://reserve.opas.jp/ibaraki/Welcome.cgi", "候補", "全7"],
  ["suita", "大阪府", "吹田市 OPAS", "https://reserve.opas.jp/suita/Welcome.cgi", "候補", "全7"],
  ["takatsuki", "大阪府", "高槻市 OPAS", "https://reserve.opas.jp/takatsuki/Welcome.cgi", "候補", "全7"],
  ["izumi", "大阪府", "和泉市 OPAS", "https://reserve.opas.jp/izumi/Welcome.cgi", "候補", "全7"],
  ["takaishi", "大阪府", "高石市 OPAS", "https://reserve.opas.jp/takaishi/Welcome.cgi", "候補", "全7"],
  ["kumatori", "大阪府", "熊取町 OPAS", "https://reserve.opas.jp/kumatori/Welcome.cgi", "候補", "全7"],
  ["higashiosaka", "大阪府", "東大阪市 OPAS", "https://reserve.opas.jp/higashiosaka/Welcome.cgi", "候補", "全7"],
  ["osakasayama", "大阪府", "大阪狭山市 OPAS", "https://reserve.opas.jp/osakasayama/Welcome.cgi", "候補", "全7"],
  ["kawachinagano", "大阪府", "河内長野市 OPAS", "https://reserve.opas.jp/kawachinagano/Welcome.cgi", "候補", "全7"],
  ["tondabayashi", "大阪府", "富田林市 OPAS", "https://reserve.opas.jp/tondabayashi/Welcome.cgi", "候補", "全7"],
  ["taishi", "大阪府", "太子町 OPAS", "https://reserve.opas.jp/taishi/Welcome.cgi", "候補", "全7"],
  ["kanan", "大阪府", "河南町 OPAS", "https://reserve.opas.jp/kanan/Welcome.cgi", "候補", "全7"],
  ["chihayaakasaka", "大阪府", "千早赤阪村 OPAS", "https://reserve.opas.jp/chihayaakasaka/Welcome.cgi", "候補", "全7"],
  ["g-kyoto", "京都府", "京都府・市町村共同施設予約システム", "https://g-kyoto.growone.net/eshisetsu/menu/Welcome.cgi", "候補", "全7"],
  ["minoh-shisetsuyoyaku", "大阪府", "箕面市", "https://minoh-shisetsuyoyaku.growone.net/eshisetsu/menu/Welcome.cgi", "候補", "全7"],
  ["wacaf", "和歌山県", "和歌山県民文化会館", "https://wacaf.growone.net/eshisetsu/menu/Welcome.cgi", "候補", "全7"],
  ["habikinosports", "大阪府", "羽曳野市 スポーツ", "https://habikinosports.growone.net/pc/", "候補", "前6"],
  ["katano", "大阪府", "交野市", "https://shisetsu-yoyaku.jp/katano/", "候補", "全7"],
  ["itami", "兵庫県", "伊丹市 itami", "https://shisetsu-yoyaku.jp/itami/Welcome.cgi", "候補", "前6"],
  ["kadoma", "大阪府", "門真市", "https://shisetsu-yoyaku.jp/kadoma/menu/Welcome.cgi", "候補", "全7"],
  ["itami_k", "兵庫県", "伊丹市 itami_k", "https://shisetsu-yoyaku.jp/itami_k/", "部分一致", "formMain・補助項目なし"],
  ["cf-izumisano", "大阪府", "泉佐野市 泉の森ホール 仮予約", "https://cf-izumisano.growone.net/kariyoyaku/Welcome.cgi", "対象外", "0"],
].map(([id,pref,name,url,state,match]) => ({id,pref,name,url,state,match,areas:id==='g-kyoto'?kyoto:[]}))

export function matches(query, ...values) {
  const normalize = s => s.normalize('NFKC').toLowerCase().replaceAll('オーパス','opas').replaceAll('アジサイ','あじさい')
  const text = normalize(values.join(' ')).replace(/\s/g,'')
  return normalize(query).trim().split(/\s+/).every(word=>text.includes(word))
}

export function findRegions(query) {
  return regions.filter(r=>matches(query,r.pref,r.name,...r.areas))
}
