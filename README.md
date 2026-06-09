# 営業メモAI 初期版

Google Workspaceログイン、OpenAI API、得意先一覧による顧客名補正を使うGAS Webアプリです。

この初期版の主眼は、営業担当者がスマホに向かって自然に話した内容を、AIが「顧客 × 案件テーマ」単位に分割し、商談記録として蓄積することです。テキスト入力欄は主入力ではなく、音声認識結果の確認・修正と、音声入力できない場合の補助として扱います。

## ファイル

- `Code.gs`: GASサーバー側処理
- `Index.html`: スマホ向け入力画面
- `appsscript.json`: Apps Script設定
- `tests/customer_match.test.js`: 得意先名補正ロジックのローカル確認

## セットアップ

1. Googleスプレッドシートを新規作成する。
2. 拡張機能からApps Scriptを開く。
3. `Code.gs`、`Index.html`、`appsscript.json` の内容を配置する。
4. Apps Scriptで `setupSpreadsheet` を1回実行する。
5. `user_master` に利用者を登録する。
   - `email`: Google Workspaceメール
   - `user_fullname`: 表示名
   - `branch_name`: 営業所名
   - `active_flag`: `有効`
6. `customer_master` に得意先を登録する。
   - `customer_id`: 得意先ID
   - `customer_name`: 正式名称
   - `aliases`: 略称や旧社名をカンマ、読点、改行で区切る
   - `customer_type`: 業態
   - `active_flag`: `有効`
7. Apps Scriptのスクリプトプロパティに `OPENAI_API_KEY` を保存する。
8. 必要に応じて `OPENAI_MODEL` を保存する。未設定時は `gpt-4.1-mini` を使う。
9. Webアプリとしてデプロイする。
   - 実行ユーザー: 自分
   - アクセスできるユーザー: 組織内の全員

## 運用

- 営業担当者にはWebアプリURLだけを共有します。
- スプレッドシート本体は管理者だけが編集できる状態にします。
- 管理者は週次で `extract_status=要確認` と `customer_match_status=未照合` を確認します。
- 得意先の表記ゆれが見つかったら `customer_master.aliases` に追記します。

## 画面方針

- 画面の主導線は大きな音声入力ボタンです。
- 音声認識結果は編集可能ですが、フォーム入力を前提にした運用にはしません。
- 保存後は、保存件数ではなく「何件に分割されたか」と「顧客 × 案件テーマ」を確認できる表示にします。

## 注意

- OpenAI APIキーは画面側には出ません。GASのサーバー側プロパティだけで使います。
- Web Speech APIはブラウザ実装差があります。iPhone Safariでは途中で自動停止する場合があります。
- 未登録得意先は保存を止めず、`未照合` として記録します。
