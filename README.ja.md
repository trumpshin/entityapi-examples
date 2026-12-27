# EntityAPI サンプル

[English](README.md) | [한국어](README.ko.md) | [日本語](README.ja.md)

[EntityAPI](https://entityapi.keepoz.app/ja/)のサンプルコードです。日本語・韓国語・英語の会社名を送ると、確認できる範囲で公式の登録番号、正式名称、LEI、証券コードを返します。マニュアルは[https://entityapi.keepoz.app/ja/docs/](https://entityapi.keepoz.app/ja/docs/)にあります。

## キーの取得

[マイアカウント](https://entityapi.keepoz.app/ja/account/)でKeepozアカウントにログインし、キーを作ります。キーが表示されるのは一度だけです。コードには書かず、環境変数やシークレットの保管先に保存してください。

## クイックスタート

```sh
export ENTITYAPI_KEY=eap_example_not_a_real_key   # 架空の値です。ご自身のキーを指定します

curl "https://entityapi.keepoz.app/v1/company/enrich" \
  -H "X-API-Key: $ENTITYAPI_KEY" \
  -H "Content-Type: application/json" \
  -d '{"query":"トヨタ自動車","country_hint":"JP"}'
```

サンプルはリポジトリのフォルダーで実行します。

```sh
sh curl/enrich.sh
sh curl/lookup.sh domain samsung.com
node node/example.mjs "삼성전자" "Sony"
python3 python/entityapi.py "삼성전자" "Sony"
node tools/fill-csv.mjs examples/companies.csv
```

サンプルはキーを`ENTITYAPI_KEY`から読みます(スプレッドシート関数はスクリプトプロパティから読みます)。`ENTITYAPI_BASE`で基準URLを変更できます。NodeとPythonのクライアントがhttpを受け付けるのはローカルアドレスだけです。NodeのサンプルにはNode 22以上、PythonのクライアントにはPython 3.8以上が必要です。インストールするパッケージはありません。

## サンプル一覧

| パス | 内容 |
| --- | --- |
| `curl/` | enrich、batch-enrich、search、番号・ドメインでのlookup |
| `node/entityapi.mjs`, `node/example.mjs` | タイムアウトと429の処理を備えたNodeクライアントと使用例 |
| `python/entityapi.py` | 標準ライブラリだけを使うPythonクライアント |
| `tools/fill-csv.mjs` | 会社名のCSVを埋めるコマンドラインツール |
| `sheets/Code.gs` | Googleスプレッドシートのカスタム関数 |
| `openapi.json` | API仕様(OpenAPI 3.1) |
| `test/` | `node --test`で実行するテストです。キーもネットワークも不要です |

## CSVを埋める

```sh
node tools/fill-csv.mjs input.csv --name-column name --country JP -o output.csv
```

- 入力は見出し行のあるUTF-8のCSVです。名前の列は`name`、`company`、`company_name`、`회사명`、`会社名`です。ほかの列名の場合は`--name-column`で指定します。
- 結果は新しいファイル(既定は`<入力>.enriched.csv`)に書きます。入力ファイルには書き込みません。空行は除かれます。
- 追加する列は`entityapi_`で始まります。state、decision、reason、matched_on、confidence、ambiguous、英語・韓国語・日本語の名前、法人番号・韓国の法人登録番号・事業者登録番号、LEI、ticker、country、status、invoice_number、invoice_status、invoice_as_of、sent_with、country_hintです。
- `invoice_`の列は、日本の適格請求書発行事業者の登録状況です(法人のみ)。`invoice_as_of`の日付の時点で、`registered`(登録)、`cancelled`(取消)、`expired`(失効)、`not_listed`(登録なし)のいずれかです。国税庁のデータを加工したもので、公式の確認ではありません。日本以外の会社では空欄です。
- `entityapi_state`は`matched`、`not_matched`、`unchecked`、`pending`、`no_name`、`name_too_long`(200文字超)のいずれかです。
- 1回のリクエストで最大100件を送ります。同じ名前が複数回あっても送るのは一度です。
- `--address-column`、`--website-column`、`--number-column`、`--country-column`を指定すると、その列を名前と一緒に送ります。同じ名前の会社が複数あるときは、住所がいちばん役に立ちます。長すぎる値や2文字コードでない国は外し、名前だけを送ります。名前が同じでも値が違う行は別々に送り、別々に数えます。
- 上限やリクエストの失敗で停止した場合、完了した行は保存され、終了コードは2になります。同じコマンドをもう一度実行すると続きから処理します。`--max-wait 3600`を指定すると、時間の上限が戻るまで待ちます。
- 残りの件数より多い名前を含むリクエストは、全体が拒否されます。`--batch-size`で件数を減らしてください。
- `=`、`+`、`-`、`@`、タブ、復帰文字(全角も含みます)で始まるセルには先頭に`'`を付け、表計算ソフトが数式として実行しないようにします。
- 番号の列は文字列として取り込んでください。そうしないと、長い番号が変わったり、先頭の0が消えたりすることがあります。

## Googleスプレッドシート

1. シートで拡張機能 > Apps Scriptを開き、`sheets/Code.gs`を貼り付けます。
2. プロジェクトの設定 > スクリプトプロパティに`ENTITYAPI_KEY`を追加します。
3. 右側の列が空いているセルに`=ENTITY_MATCH(A2:A101)`または`=ENTITY_MATCH(A2:A101, "JP")`を入力します。

列は判定、英語・韓国語・日本語の名前、会社番号、LEI、証券コード、confidence、ambiguousの順です。確認を完了できなかった回答は判定が`unchecked`になるため、後でもう一度実行してください。結果は最大6時間キャッシュします。シートが後で関数を再実行すると、キャッシュにない名前は再び数えられるため、結果が出たら値として貼り付けてください。シートを編集できる人は、スクリプトを開いてキーを読めます。

## 上限

現在はすべて無料です。

| 現在の上限 |  |
| --- | --- |
| 1分のリクエスト数(アカウントごと) | 60 |
| 1時間の件数(アカウントごと) | 1,000 |
| 1日の件数(アカウントごと) | 1,000 |
| 1日の件数(全アカウントの合計) | 40,000 |

まとめて送った場合は、含まれる会社名の数で数えます。上限は利用状況に応じて変わることがあります。時間の上限は毎時0分に、1日の上限はUTCの0時に戻ります。全利用者で共有する1日の上限があるため、ご自身の上限が残っていても429になることがあります。上限の最後の4分の1では、そのリクエストを含むその日の利用が100件以下の場合だけ受け付けます。上限に達した後も、その日の最初の10件は全体が60,000件になるまで利用できます。ひとつの接続元(IPアドレス)からは、キーに関係なく1分に約300回までリクエストできます。

## エラー処理

エラーは`{"detail": "..."}`という形のJSONで、内容は英語です。

| コード | 意味 |
| --- | --- |
| 400 | 値が正しくありません(100件を超える指定など) |
| 401 | キーが送られていません |
| 403 | キーが誤っている、削除または置き換えられている、もしくはアカウントが停止されています |
| 413 | 本文が200KBを超えています |
| 422 | 必須項目がない、長すぎる、または形式が正しくありません |
| 429 | 上限に達しました。`Retry-After`の秒数だけ待ちます |
| 503 | 一時的に利用できません。後でもう一度お試しください |

NodeとPythonのクライアントは、429と503で`Retry-After`が60秒以下の場合、待ってから最大3回まで再試行します。1日の上限のような長い待ち時間は、秒数を含むエラーとして返します。タイムアウトの後は再試行しません。

会社が見つからないことはエラーではありません。200と`matched: false`が返ります。まとめて送った場合は`succeeded`と`failed`で件数を数えます。

## 結果を使う前の確認

一致の結果はスコア付きの提案であり、保証ではありません。回答ごとに`decision`が付きます。`accept`はそのまま使える回答、`review`は人が確認する回答、`reject`は合う会社がないという意味です。`reason`はその理由で、`exact_name`、`address`、`name_number_conflict`などがあります。CSVツールとシート関数は、APIの判定をそのまま表示します。与信、法務、本人確認、制裁対象の判断を、この結果だけで行わないでください。

## データの出典

[データの出典](https://entityapi.keepoz.app/ja/#sources)、[データポリシー](https://entityapi.keepoz.app/ja/data/)、`GET /v1/sources`をご覧ください。EntityAPIは公開データを統合・加工しており、出典の各機関が保証するものではありません。データを第三者に提供する場合は、元の出典と、加工したデータであることを明記してください。

## ライセンス

[MITライセンス](LICENSE)は、このリポジトリのサンプルコードだけに適用されます。APIが返すデータには適用されません。出典ごとに利用条件があります。
