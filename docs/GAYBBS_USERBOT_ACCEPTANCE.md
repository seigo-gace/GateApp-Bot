# GayBBS 利用者視点の実操作検証（2026-12-15）
目的は全確定機能の実Telegram操作・最新レイアウト・戻り先・入力回収・保存/公開結果を証拠化すること。既存常駐Userbotの許可済みIPCだけを使用し、TGserverは利用しない。新規セッションや認証の変更は行わない。
## 実行と受入
- 個別の固定actionを順に実行。新しい実メッセージと実際のcallbackを確認し、旧画面の誤合格と二重画面を拒否。実行前後のresident健康・同一アカウント・サービス状態を既存規則で検証する。
- 状態変更を伴う試験は専用テストアカウントの識別済み試験データのみ。公開/削除/承認/購入は別の明示的な試験対象と許可が必要。第三者の公開投稿は読取のみ。
- CIの成功はSourceのみ。Telegram上の実行証拠と端末表示は別。操作実行失敗・未実行・試験未実装はPASSにしない。
## 現在の実行資産と不足
| 機能 | 既存/追加action | 実装範囲・残存 |
|---|---|---|
| 投稿メニュー | bot_start_menu | 11ボタン配置、個別遷移は各試験 |
| 操作説明 | gaybbs_help_navigation_smoke | 5詳細・戻る・最新配置、各機能を開く実遷移は残る |
| 相手募集 | gaybbs_recruit_navigation_smoke | 試験下書き入力、選択・戻る・アルバム・取消。公開、応募、全候補は残る |
| 募集+Room | room_private_smoke, room_public_readback | 私的入力、取消、公開既存読取。選択全候補、全日時、応募・承諾/拒否・開始終了の完全実操作は残る |
| プロフ | gaybbs_profile_navigation_smoke, gaybbs_profile_fixture_smoke, gaybbs_profile_tag_{like/love}_{分類}_{ページ}_smoke | 親/容姿/全11子地域/選択/アルバムの戻り、専用下書き入力、全7ポジション、非公開保存、全28タグページ全候補ON/OFFと復元。公開後管理、閲覧リンク、容姿/地域全候補の変更は残る |
| 告知/予告 | gaybbs_notice_private_smoke | 既存Rich試験を接続。初期入力、タイトル、参加設定、写真動画、取消。残る各欄と正式公開・応募は未実装 |
| リンク作成 | link_rich_flow_smoke, link_registration_smoke, link_photo_caption_smoke, link_video_caption_smoke, link_send_saved_smoke | 既存実試験に実callback観測の条件を追加。最終採用text_linkとの一致、全リンク操作・戻るは残る |
| 検索/フィルター | gaybbs_search_navigation_smoke | 5条件ON/OFF、Like/Love、年齢、キーワード、結果、戻る。全候補/全ページ・公開結果リンク実到達は残る |
| 雑談/紹介/クリエーター入口 | gaybbs_utilities_navigation_smoke | 雑談画面と戻る、紹介copyと外部URL実データ観測。実参加、クリップボード、外部Bot操作は別受入 |
| 不具合報告 | bug_report_delivery_smoke | 既存専用受入経路。最新実行未確認 |
| 公開掲示板 | topic_entry_audit, profile_topics_by_id | 現物・ボタンtransportの読取。全公開入口クリック・通常投稿/閲覧リンク網羅は残る |
| 端末描画 | 手動端末受入 | MTProtoはiOS/Android/PCの描画そのものを保証しない |

## 一括実行・証拠の所有
既存Userbotの固定actionだけを `scripts/userbot_gaybbs_acceptance.py` で順次実行する。指定Source・実稼働Bundle SHA、同一アカウント、認証、サービスのactive/enabled/linger・セッションのメタデータを確認し、各試験の必須実行stepが不足ならFAIL。各actionの開始と終端を既存Project内のprivate `deploy/state/gaybbs-userbot-acceptance` に保存。認証情報・アカウントID・生メッセージは保存しない。途中失敗の自動再実行や次の書込み試験への進行を禁止。個別caseで失敗解消後に再実行できる。全体試験は新規の公開投稿・承認・支払を含まないため、公開系の既存専用試験と端末実機試験は別受入。

## 公開・編集の実受入（追加）
個別の固定action gaybbs_public_{recruit,profile,room,notice}_smoke を追加。現物の公開入口、専用テスト原本、所有者確認、実公開先のTelegramメッセージ、元message_idへの編集反映・重複なしを評価する。プロフィール3掲示板、ROOM2公開先、募集・告知1公開先を分離。公開は個別実行だけ。既存Owner/Hostで承認済みの試験対象を deploy/state/gaybbs-public-acceptance-scope.json（0600、短期、一意run_id、実入口chat/thread/messageおよび対象chat/thread）で固定する。公開効果の直前に同run_idの一回限りclaimを永続化し、不明結果の再送を禁止する。通常の利用者データの上書きは禁止。告知の公開後編集入口は現行Sourceにないため未達として検出する。公開後の製品実装を完成させない限り当該ケースはPASSにならない。今回の追加は試験Sourceのみ。実機未実行。

## 既存実操作資産の統合
既存Room入力/取消、リンク登録・写真・動画・Rich編集、不具合報告の固定6actionも同一ランナーで個別実行と合否記録を行う。各action固有の必要結果を検査する。既存試験原本の安全な下書き条件は保持し、個別で実行する。公開編集4caseは引き続き実機未実行。告知の現行公開編集入口欠落は製品不具合であり、公開編集ケースはその未達を検出する。操作説明と入力案内を現行告知の7項目・3下部ボタンに合わせる（既存レイアウトは変更なし）。

## 全候補操作の追加
プロフィール髪型10・体型13・全国13ブロック（配下の全エリア）の固定15ケースを追加。採用済み候補の名前と並び、実候補のON/OFF、表示要約、元の選択復元、子→親→プロフィールの本文と実ボタン配置/transport/style復帰を確認する。試験用の既存非公開プロフィールだけを対象とし、エリア未設定の前提が崩れている場合は無断上書きせず失敗とする。操作案内の初回/再開/個別編集を同一の表示関数に統合し、説明の旧版への復帰を防ぐ。

リンク作成の既存Rich試験に、登録コードから自分の保存済みメッセージへの実投稿、本文とURLボタンの照合、登録済み原本の本文変更と同じコードからの再投稿・変更結果照合を接続した。新しい自身のテストメッセージだけを削除する。既存の第三者投稿・掲示板は変更しない。Userbot実機未実行。

## 2026-12-15 公開済み告知の編集経路（追加実装）
元の７項目編集画面を再利用し、公開後のみ管理画面から「編集」→「変更を反映／キャンセル」。投稿前の３ボタンと既存管理行の順序を保持。確認済みSource・既存配信レシート・宛先・リンク・所有者・revisionを照合し、本文/キャプション/開催/受付/参加方法/リンクの変更は元message_idへ反映、sourceとreceiptを同期。既存の別下書きを上書きしない。新規投稿callbackへの混入を拒否。素材の変更/アンカー形状変更は未実装で、元投稿へ影響させず拒否する。隔離DBと偽Telegramで実callbackを検査。本番実機は別判定。


告知DMと既存編集の入力Ownerを共通化。新しい編集が選択された後、古い参加者DMは本文入力を横取りしない。送信・削除は実行せず既存下書きが保持されることを隔離DBで検証。公開後編集の実callback試験は実登録text handlerに接続し、元の入力メッセージ削除と最新プレビュー復帰を検査。単一写真/動画のキャプション変更は元ID・本文・キーボードの応答を検査する。公開済み素材そのものの置換は残件。

写真・動画の元IDを維持する素材置換と、素材なしの短い本文→写真/動画1件の変換をTelegram公式Bot API editMessageMedia（https://core.telegram.org/bots/api#editmessagemedia）で接続。全変更素材のfile_unique_idを事前取得し、既存message_id・素材種別・file_unique_id・本文/ボタン応答を照合する。既存ステッカーの置換やcaptionから素材なしへの変換、複数素材の件数変更は元ID保全と両立する方法が未実装のため、新規送信/削除で代用せず拒否する。複数素材の部分失敗は同期不明として自動再送しない。
