import { regions } from '../extension/regions.mjs'
import { writeFile } from 'node:fs/promises'

const lines = ['# 地域・施設ごとの利用案内','','[使い方](../../README.md#usage) ・ [検証の手順](../verification.md)','',
  '2026年12月24日の調査をもとにした 0.6.0 の案内です。40入口のうち、予約を反映できるのは神戸市のみです。大阪市は照合まで、ほかは未対応です。施設名のリンクから各予約サイトを開けます。']
for (const pref of new Set(regions.map(r=>r.pref))) {
  lines.push('', '## '+pref)
  for (const r of regions.filter(r=>r.pref===pref)) {
    const instruction = r.id==='ajisai'
      ? 'パソコン用画面でログインし、拡張アイコンから同期先と利用月を指定してください。一時停止のお知らせ経由、利用・取消、複数ページを確認済み。完全な空一覧は模擬試験のみです。'
      : r.id==='osakashi'
      ? 'オーパスの処理選択か予約一覧を開きます。表示順指定なし、50件表示、明示的な0件での照合を確認。利用者名の表示がなく、予約明細と次ページは未確認のため書き込みません。'
      : r.state==='対象外' ? '仮予約の空き状況検索です。予約一覧との互換性は確認できません。'
      : '公開画面のみ調査。ログイン後の予約明細、空一覧、ページ送りは未検証です。'
    lines.push('', '### '+r.name, '', '['+r.name+' の入口]('+r.url+')　**'+r.state+'**　'+instruction)
    if (r.areas.length) lines.push('', '共同入口の地域選択肢は'+r.areas.join('、')+'。契約主体や対応実績を示すものではありません。')
  }
}
lines.push('', '予約サイトで選択できる月だけ取得できます。利用0件でも削除候補が出るため、必ず反映前に確認してください。施設ごとに別の入口がある場合、他施設の確認結果は適用できません。','','[問い合わせ](https://github.com/kamihicouki/public-facility-calendar-sync/issues) には自治体・施設名と画面の項目名だけを記載し、アカウントや実予約情報は送らないでください。','')
await writeFile(new URL('../docs/regions/README.md',import.meta.url),lines.join('\n'))
