# 公共施設予約カレンダー同期｜神戸市あじさいネット

## ストア掲載文

神戸市あじさいネットの公共施設予約を Google カレンダーに同期。サイドパネルで予定の追加・変更・削除を確認してから反映できます。

体育館でのバドミントン、卓球、バレーボール、バスケットボールや、テニスコートでのソフトテニス、グラウンドでの野球・サッカーなど、チームの練習日程を共有したいときに使えます。種目の登録は不要です。会議室や多目的ホールなども、同じ予約一覧に掲載される形式なら施設名や利用区分で探せます。

公共施設の予約を、利用日・時間・施設名・区分・ジャンルとともにカレンダーへ転記します。予約サイトにログイン後、拡張アイコンから「Google に接続」を押し、予約専用カレンダーと対象月を選んでください。Google Cloud の設定は不要です。

- 月ごとに予約を照会し、日時や施設が一致する既存予定はまとめて関連付けられます。
- 削除を含む一方向同期です。専用カレンダーにチェックすると予約が0件の月も手入力や繰り返しの予定が削除候補になります。確定前に同期先と一覧を確認してください。
- 残す予定のタイトルは # または ＃ で始めてください。対応が曖昧な予定は個別に確認できます。
- 予約の申込・取消や自動ログインは行いません。

### 対応する地域と施設

神戸市あじさいネットのパソコン向け予約一覧が対象です。大阪市オーパス（OPAS）は検証中で照合のみです。地域検索に出る候補は未対応です。自治体・運営者・Google とは独立した非公式ツールです。

## 申請情報

- カテゴリ　仕事効率化。言語　日本語
- [プライバシーポリシー](https://github.com/kamihicouki/public-facility-calendar-sync/blob/main/PRIVACY.md) ・ [サポート](https://github.com/kamihicouki/public-facility-calendar-sync/issues)
- 単一の目的　利用者が指定した公共施設予約を Google カレンダーに同期すること
- activeTab と scripting　利用者が拡張アイコンを押したタブで対応 URL を確認し、予約照会画面で表示月とページを切り替え、一覧を読み取る
- sidePanel　予約画面の横に対象月、同期先、差分と確認画面を表示する
- identity　Google への本人認証を Chrome に依頼する
- www.googleapis.com　カレンダーの一覧と予定を取得し、確認済みの操作を Calendar API で実行する
- 取扱情報　利用者名、予約サイトの表示内容、予定の日時・場所、認証トークン。予約一覧は端末で処理し、予定の反映に必要な情報を Google に送る。広告・販売・リモートコードの使用なし

## 配布元の手順

- [掲載画像](store/images)は模擬データによる操作例4枚と小型タイルです。[アイコン](extension/icons/128.png)・掲載文・権限説明・ポリシー・問い合わせ先・審査用の操作手順・配布地域は既存の下書きで確認してください。APIによるZIP更新ではこれらの入力欄は更新されません。
- 初回公開前に[実画面の検収](docs/verification.md)、配布ID用の Chrome 拡張 OAuth クライアントと[公開対象・審査](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification)、実際の接続・照合を確認します。開発版からの移行時は開発版を無効化し、配布版に再接続します。拡張IDは異なりますが、過去の予約キーは維持されます。
- GitHub 環境 chrome-web-store の対象を production に限定し、STORE_CLIENT_ID、CWS_EXTENSION_ID、CWS_PUBLISHER_ID、CWS_SERVICE_ACCOUNT、CWS_WORKLOAD_IDENTITY_PROVIDER を設定します。認証には短期トークンを使います。個別の manifest や秘密鍵はコミットしません。
- バージョンを上げ、main のテスト通過後に main → production の PR を作成します。**マージが審査申請の実行操作です。** ブランチ保護と[ワークフロー](.github/workflows/chrome-web-store.yml)でマージ元とコミットを確認し、既存項目の状態確認、ZIP更新、[通常審査と承認後の自動公開](https://developer.chrome.com/docs/webstore/api/reference/rest/v2/publishers.items/publish)を実行します。直接の push、手動起動、main へのマージでは申請しません。
- 失敗時は公開版・提出済み版・下書きを照合し、別版審査中やアップロード中は完了を待ちます。再実行は最新のマージだけが対象です。公開済み・審査中の同じ版は再提出しません。
