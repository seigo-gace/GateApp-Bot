# TGtumbler 共通UI・ウィザード契約｜2026-11-05 Master確定

適用：3掲示板でBotを使用するすべてのメニュー選択・テキスト/画像/動画入力・作成・編集・検索・投稿の画面操作。これは既決の共通仕様であり、新たに提案する機能ではない。未決定の各子セクションの内容は勝手に確定しない。

## 2026-11-30 JST｜Master承認：Telegram Bot 共通UI・操作実装仕様 v1.0

適用：TGtumblerのTelegram関連Bot共通（GateApp-Bot／CreateVdobotほか、利用者向け操作を持つ既存Bot）。本節は旧記述のうち操作方式だけを更新する。既定機能・ラベル・行配置・業務処理・公開権限は保持し、個別仕様の例外を消さない。

| 操作目的 | 正式方式 |
| --- | --- |
| 個別項目の編集・変更・未登録入力・追加・個別削除、内容編集 | 本文内インラインリンク MessageEntity.text_link（HTML aも可） |
| 選択・前へ・次へ・戻る・キャンセル・上下左右の画面移動・ページ送り | InlineKeyboardButton（callback_data） |
| 決定・確定・登録・投稿・保存・下書き保存・編集済み内容の変更確定 | InlineKeyboardButton（callback_data） |
| 購入 | 下部インラインボタンからTelegram公式Stars決済へ直接接続（公式URL/pay方式を用途に応じ使用） |
| 外部URL・連絡・トピック移動・登録リンク・コピー | 既存確定の公式リンク／URLボタン／コピー方式を保持 |

**明示例外：🔗ボタン作成**の本文内に配置する上下左右の矢印（⬆️⬇️⬅️➡️等）はインラインリンクとする。これは画面移動ではなくリンクボタン配置の編集操作。既存の方向・ラベル・配置・意味を保持し、未実装の方向操作を本規定だけで新設しない。下部の戻る・登録・確定・キャンセルは通常のインラインボタン。公開投稿に利用者が作った実URLボタンも従来通り下部。ほかの既決例外は個別正本で明示し、無断拡張しない。

**コマンドレス：** 通常ユーザー操作でコマンド入力・誘導・コマンドメニュー・ReplyKeyboardからのコマンド送信を禁止。初回Telegram標準Startのみ許容。公式deep link内部の /start payload受信と、公式上必要な /start・/help・/settings（該当時）・Stars販売の /paysupport の受信対応は技術上の例外として保持し、通常操作への手入力誘導に使わない。Telegramクライアント自身のStart等の表示を完全制御できるとはしない。リンクは既存の本人・対象・revision・起点検証を経て直接編集へ進む。

**互換性と共通処理：** iOS/iPadOS、Android（配布版を区別）、Telegram X、Windows/macOS/Linux Desktop、macOS専用アプリ、Web A/Kを対象。通常Bot UpdateではOSを判別できないため共通標準APIを優先。MiniAppのみplatform/version/isVersionAtLeast等で機能判定。text_linkのoffset/lengthはUTF-16、callback_dataはUTF-8 1–64 bytes、answerCallbackQueryで速やかにACK。本人・対象・状態・revision・重複/連打を検証、古いボタンは副作用なく最新画面への復帰、画面更新失敗時は状態と表示の整合を復旧する。公式HTTPSリンク優先、必要時のみ代替操作。通常時の余計な選択・再確認・重複ボタン・中間画面は禁止。RichTextButtonは調査資料として保持し、互換性未確認の標準採用を行わない。旧Rich優先・編集も下部callback・手動コマンド再開の記述は本節と衝突する範囲で失効。既存確定の保護・認可・必要な決済確認は維持。

**実装マッピング（確認済みSource入口、全画面一致とは別）：**
- GateApp-Bot `artifacts/bot/src/services/inlineSelection.ts` の nextSelection/selectionRows/selectionLabel：選択・callback長の既存共通部品を再利用。
- 同 `services/dmWizardScreen.ts` の showWizardScreen/wizardEditOutcome：画面更新・失敗復旧。 `bot/postingHandlers.ts` の registerPostingHandlers/startLinkEditor/linkPreviewKeyboard/announcementPanel：投稿・リンク・告知・ROOMの操作分類を照合。旧手動 /room 再開誘導は不一致候補。
- 同 `services/recruitmentRichPreview.ts` の buildRecruitmentRichPreview：旧RichTextButton編集が存在、本文text_link標準への移行対象。 `gaybbsBot.ts` のstart受付：既存deep linkを再利用し本人・状態・起点を維持。リンク配置編集は [PR #62 HEAD a5c4df6](https://github.com/seigo-gace/GateApp-Bot/blob/a5c4df6f269f439ab52ddaf37efe070df34c3b81/artifacts/bot/src/services/linkRichPreview.ts) の linkRichPlacement（85行～）、richAction、linkRichContentEditor、linkRichPreview にマッピング。現行は RichTextButton(style:link) callback で ➡️ post:link:beside、⬇️ post:link:add（97/100行）を構成するため、今回の例外で定めた text_link とは技術方式が異なる。将来修正時は既存の操作意味・位置を保持し、未実装の上/左を勝手に追加しない。 [同PR postingHandlers.ts](https://github.com/seigo-gace/GateApp-Bot/blob/a5c4df6f269f439ab52ddaf37efe070df34c3b81/artifacts/bot/src/bot/postingHandlers.ts#L477-L484) の登録・キャンセルおよび登録済み画面の既決操作を照合する。既決個別例外は維持し、文書更新を機能修正済みとはしない。
- CreateVdobot `src/telegram/creatorBot.mjs` の createCreatorBotUpdateHandler：既存deep link・callback振分。 `src/telegram/creatorScreenTransport.mjs`：同一画面更新。 `src/telegram/stickerSales.mjs`：購入、ページ送り、戻る、登録、callback revisionの照合（既存PR #1／Current #4）。動画・ステッカー・その他の各画面は個別Sourceを照合し、共通処理を再利用。
- 各画面の対象Bot/機能/画面/操作/現行方式/採用方式/Repo・ファイル・関数/共通処理/一致・不一致・未実装/CI・Runtime・OS実機結果を対応付ける。既に一致する箇所は変更しない。実装・CI・本番・各クライアントで実押下から目的完了までを別々に検証。未確認は未確認。新規共通サービスを乱立させない。

技術出典：[Bot API](https://core.telegram.org/bots/api)、[Bot Features / Deep Linking](https://core.telegram.org/bots/features#deep-linking)、[Mini Apps](https://core.telegram.org/bots/webapps)、[Stars](https://core.telegram.org/bots/payments-stars)。Notionの技術調査・UI設計変更履歴・文書マッピングへ対応付ける。本更新は仕様記録であり、機能コード変更・全OS実機合格を意味しない。

## 1. ボタン・遷移
- 操作方式は直前の2026-11-30 Master承認共通仕様 v1.0に従う。本文内リンクによる編集と、下部インラインボタンによる進行・確定を区別し、ボタンラベルを利用者の通常発言として投稿しない。
- セクション遷移は基本的に同じBotメッセージIDを編集し、前画面をチャット内に積み重ねない。画面本文とInlineKeyboardを一緒に更新。入力欄に自由入力が必要な場合以外、無意味なBot replyを増やさない。
- 通常のテキスト/写真/動画等を本人DMに送信させた場合、処理の成功/失敗にかかわらず送信メッセージ削除を試行し、入力エラーは同一画面で再入力案内する。API拒否時には削除済みと報告せず手動削除案内。データベース下書きへの必要な保存とは区別。
- 古いボタン操作は利用者・所属チャット・revision・現在stepなどで拒否。二重送信や他人操作を許さない。入力失敗時には正常に選択済みの値を消さず、部分編集と戻り先を保護。
- 取消や戻るは当該画面で確定した戻り先へ誘導し、保存済み原本・他セクション・公開済み投稿を誤削除しない。進行途中の別画面操作では下書き保持・復帰を優先し、無用な全再入力はさせない。
- ボタンは確定された横並びの行構成、順序、表示文言を維持。空欄やダミーの穴埋め禁止。全ボタンを無条件で縦1列にしない。長文プレビューと操作ボタンを分離し、カテゴリーの必要な選択肢だけ表示。
- Telegramにより前画面の編集が拒否された場合だけ代替画面を作り旧画面の削除を試行。Telegramの制限上、消去100%保証はしない。公開投稿、常設案内、公開用メッセージ、送信台帳は画面掃除の対象外。
- 公開グループのURL/deep linkボタンはBot DMのcallbackとは異なる。押下元のグループ・Topicを検証済みトークンのDB対応表から復元。Telegramが/startを表示する可能性を否定しない。
- Android/iOS/iPadOS/Windows/macOSでTelegram標準機能を採用。CIと端末実機テストは別評価で、実機未検証をPASSと報告しない。

## 2. 3つの採用メニュー
投稿メニュー：3 / 2 / 2 / 3（Master 2026-11-09更新）
1. [相手募集] [募集+Room] [告知/予告]
2. [プロフ作成] [クリエーター有料ビデオ投稿]
3. [🔗ボタン作成] [検索/フィルター]
4. [雑談] [紹介/招待] [操作説明]

総合案内：2 × 6
1. [お知らせ] [フリートーク/雑談]
2. [全国エリアボード] [カテゴリーボード]
3. [ビデオチャット/動画] [検索/フィルター]
4. [みんなのプロフ] [コミュニティリンク]
5. [グループルール] [使い方]
6. [安全ガイド] [利用規約]

操作説明：3 × 2
1. [プロフ] [Room+募集] [告知/予告]
2. [🔗ボタン作成] [検索/フィルター] [戻る]

エリアブロック：地域案内に加え検索・フィルターの両方を設ける。雑談/戻るの配置も既決契約に従う。エリア固有の未確定ラベルを作らない。

**2026-11-09 Master変更：** 投稿メニュー2段目左へ「プロフ作成」を追加。既存プロフィール作成処理へ接続する。旧9ボタン（3/1/2/3）に代わる現行正本は全10ボタン（3/2/2/3）。他のボタン・順序は変更しない。

## 2026-11-09 Master追加：各エリア・カテゴリートピックの固定DM入口
- 各既存エリア・カテゴリートピックには Bot DMへ移動する単一のURLインラインボタン付き常設投稿をピン留めする。**Topic側に投稿メニューの10ボタンは置かない**。
- Bot DMに移動してから、共通投稿メニュー全10ボタン（3/2/2/3）を表示。元グループと実Topicを検証済み不透明トークンで引き継ぎ、本人が公開するまで投稿しない。
- 認証済みの元Topicが当該投稿種別の送信先として未検証なら公開拒否。推測したTopic IDや他群への代替投稿禁止。
- 各Topicにつき既存ピンを再利用・重複設置しない。message_idと送信結果・固定状態を永続記録。未確認Topicは未設置と報告し本番実行済み扱いしない。

## 3. プロフィール基本登録の確定UI
- 初回Bot DMに目的、作り方の①2行入力→②ポジション→③プレビュー、公開は別操作、再入力可、具体的な入力例を表示。
- 1行目はニックネーム、2行目は身長(cm)/体重(kg)/年齢(歳)。例：ゼロ ＋ 改行 ＋ 175 80 40。区切りは半角スペース、/、#、- を許容し3値の異常はエラー。
- 入力範囲は身長100～250cm、体重50～250kg、年齢18～89歳。17歳以下/90歳以上は入力不可。グループ参加条件も18歳以上であり旧20歳案は失効。
- ポジション1段目はタチ/タチリバ/リバの3ボタン、2段目はウケリバ/ウケ/S/Mの4ボタン、下にキャンセルして戻る。単一選択。2行テキストとポジション選択は前後どちらからでも可。エラー時に選択値を保持。
- プロフィールは非公開保存と公開を分離。キャンセルは未保存の今回の入力だけに適用。次のプロフィール②～⑤の未決定詳細は今後のロープレと決定を待つ。

## 4. モードを混同しない
- 作成中：共通プロフィール等を再利用し、選択・入力・部分修正から同じ枠のプレビューへ戻す。全項目の再入力を要求しない。
- 公開前：公開される本人情報・本文・投稿先を確認し、公開は明示操作の後。公開済み投稿の削除操作を公開前画面へ混ぜない。
- 公開後の本人専用マイ投稿：編集/コピー/転送用再生成/削除は本人限定。保存済み公開投稿のmessage_id等の同期は既決仕様に従い、一般的なウィザード画面掃除の対象にしない。
- 常設案内は既存公開メッセージIDへのリンク、検索・フィルターはBot DMの別操作。投稿管理と混在させない。

## 5. 開発・検証の完成条件
- 各ボタンの中身はMasterと逐次ロープレで確定し、確定範囲だけ実装する。未決定項目の推測追加/配置変更/勝手な公開接続は禁止。
- 確定した行配置・ラベル、ボタン内処理、画面ID維持、前後/取消、入力削除/失敗案内、値保持、競合/古いボタン拒否、DM/本人制御、非公開保存、公開資産の保護について毎セクション実装・テストを要する。
- 各メニューの配置が完成した段階で下位機能や公開接続が未完なのは当然。順次確定した後に接続・検証するので、現段階で配置が未完成という判定にはしない。
- Source/CIの合格とTelegram/iOS/Android実機合格を混同しない。Bot公開、PR merge、本番配備を実行したと装わない。

参照：GitHub GateApp-Bot Issue #4/#7、Notion 画面設計・UI/UX正本。これはTGtumbler固有の永続的な共通UI契約であり、他Projectのルール変更ではない。
## 2026-11-05 Profile screen A agreed replacement (Master)
After basic profile input and selecting position, show overview A with exact 3/3/2 rows:
row1: 基本情報 | 容姿/エリア | 🖼️画像🎬動画/自己PR
row2: #Like | #Love | プレビュー
row3: 保存 | キャンセル
No numeric section prefixes on buttons. Save means private save; cancel destination is 投稿メニュー. Internal callback only; no chat text from button clicks. The unspecified child sections are not to be invented or silently assumed complete.
Current code fixes the row layout and initial actions. Cancel-to-posting-menu full navigation depends on the subsequently integrated posting-menu link/return handler; do not report that as connected until verified.

## 2026-11-05 決定：選択ボタンのオン/オフ共通化（すべての該当セクションで必読）
- Telegramには選択状態を自動保持する標準トグルがない。Bot側で callback_query → 本人/権限/revision照合 → DB下書き更新 → 元Botメッセージのボタンを編集、の順に実現する。通常の発言を生成しない。
- 必須単一選択：押すと✅、別候補を押すと✅移動。同じ選択肢の再押下でも必須値は解除しない。プロフィール①ポジションはこの方式。
- 任意単一選択：押すと✅、同じ項目の再押下で選択解除（未設定）、別候補で切替。
- 複数選択：候補ごとに再押下でON/OFF。ほかの選択状態を維持し、カテゴリ/ページを跨いでも下書きを保つ。
- 見た目：選択中✅、未選択▫️。Telegram本体のチェックボックスではなく同じBotメッセージに編集反映。候補が追加/削除された場合は許可リストで検証、未知値や重複・不正なcallbackを拒否。
- 共通実装は artifacts/bot/src/services/inlineSelection.ts の nextSelection / selectionRows / selectionLabel。仕様に応じて各画面がモードを選び、確定済み候補・既存保存処理のみを接続する。本人認証、下書き保存、重複処理、古いcallback拒否、UI書換えは各業務ハンドラーの責務であり、この純粋関数だけでは完成とはしない。
- 各下位セクションの候補と単一/複数の細部は個別のMaster確定仕様に従う。未決定機能へ勝手に候補や画面を追加しない。

## 2026-11-05 Master最新訂正｜プロフィール②は髪型・体型を別画面で選択
- 15:21に出た「髪型＋体型を全件同時表示」はMasterによって15:27に撤回された。最終決定は**個別画面**であり、統合表示へ戻さない。
- ②容姿/エリアの要約画面：［髪型］［体型］［エリア］［戻る］を横１列。髪型・体型は別画面。エリアの詳細画面はMasterの別指示まで設計・実装しない。
- 髪型：原表記10種類を3/3/3/2のボタン行（最後の行に［ロング］［戻る］）。単一任意選択で再押下解除、選択済み✅。色指定は利用可能なBot APIのprimary。
- 体型：原表記13種類を3/3/3/3/2のボタン行（最後の行に［デブ］［戻る］）。単一任意選択で再押下解除、選択済み✅。色指定はsuccess。
- それぞれの戻る→②要約画面、②要約の戻る→画面A。片方を選択・変更・解除しても他方の値を保持。元Botメッセージを編集し、下書きrevision照合と保存に接続する。
- 髪型・体型の選択肢はNotion原表記資料（40ecdcf1-28e4-81ff-acfe-ca0ef85c1988）の10件・13件を変更せず使用。UIは別々に見せ、共通selection helperを再利用する。

## 2026-11-05 Master確定｜プロフィール② エリア（13ブロック・子エリア）共通実装
- ②親画面は［髪型］［体型］［エリア］［戻る］横一列。髪型と体型の個別画面・全候補・単一任意ON/OFF・色分けは維持。
- エリア選択は既存台帳（Notion 地域・Topic現物台帳 40dcdcf128e4815f9640dbe6613521aa）の13ブロック名と全配下エリア名を再利用し、追加・改名・省略しない。北海道と沖縄は唯一の子エリアなので、ブロックを押した時点で確定／再押下解除する。
- 全国ブロックは13ボタンと戻るの14個を3/3/3/3/2で配置。配下エリアは基本3列・候補数および表示名の長さで4列または2列に適応。末尾の戻るボタンを候補と同じ行に収める。空白埋めボタンを作らない。
- 配下エリアは1つだけ任意選択、同じ候補の再押下で解除。別ブロックへ移る際、異なるブロックの親/子を混在させない。遷移中は旧確定ペアを保ち、新しい配下エリアを選んだ時点で親/子を同時に置換。前に選んだ地域を取り消せる。
- 戻る経路：配下エリア→13ブロック→②親→画面A。選択状態を下書きに保持し、同一Botメッセージの編集・保存・再開・revisionによる古いボタン拒否に接続。
- エリアは表示上の地域IDであり、Telegram Topic ID/message ID/URLとは別に扱う。実Topic URLへ自動変換しない。端末実機テスト未完了のまま「本番公開済み」と宣言しない。
- 実装: src/services/profileArea.ts / src/bot/profileHandlers.ts / src/services/profileRepository.ts。テスト: tests/profileArea.test.ts / tests/profileHandlers.test.ts。プロフィール内エリア選択だけで、エリアボード/Topic運用機能を拡張しない。

## プロフィール③｜媒体本体をDBに保存しない
Master決定：③はTelegram通常入力欄へ画像・動画・自己PRを送る。画面のボタンは「↩ 戻る」だけ。画像・動画の実体はTelegram側にあり、DBにはfile_idと本人・固定項目番号等の参照情報だけ保存。自己PR本文はDB外の永続ファイルに保存し、DBにはpr_refだけを保持する。自己PRは全文差し替えとPR削除に対応。画像・動画はNo.番号による「差替 番号」「削除 番号」、差替取消、一覧ページ番号によるページ移動を通常テキスト入力で受け付ける。番号は一度削除しても使い回さない。入力メッセージは成功／失敗を問わずBotが削除を試み、削除できなければ手動削除案内を表示する。本人以外の項目編集は不可。登録・保存のCI合格と実Telegram検証は区別する。

## 2026-11-06 自己PR DB外保存｜Bot再構成方式
- Master確定：画像・動画・自己PRの実体はプロフィールDBへ格納しない。画像・動画の実体はTelegram、DBには既存の小さなfile_id/所有者/メッセージ参照を保持する。
- 自己PRは全文差し替えで、部分編集は行わない。Botは受信した文章をDB外の永続オブジェクト領域に保持し、DBにはpr_refのみを記録する。Bot再起動後もpr_refから原文を読み戻し、固定プロフィールカードを再構成する。Telegramのmessage_idだけを文章原本にしない。
- 実装 profilePrStorage.ts は各本人別、SHA256識別、原子的書き込み、読み戻し検証、失敗時の閉塞を備える。PROFILE_PR_STORAGE_DIRは絶対パスの専用永続マウントを要求。マウント・バックアップ・復旧の実機確認前に公開可と扱わない。
- 保存対象はBotが受領して管理するもの。ユーザー投稿そのものは公開プロフィールの原本ではない。公開カードの差し替えはBot自身の既存投稿編集を原則とし、削除API48時間制限を編集APIへ混同しない。公開後同期・削除失敗・部分障害のE2Eは未完了。
- 既存profiles.pr列は過去データ保護のため残置。新しい自己PR本文はSQLへ書かない。旧文のDB外移行完了とreadbackまでは既存データを消さない。

## 2026-11-06 プロフィール③ Source完成判定（実機除外）
- ③画像/動画：本人が送信した媒体file_idをDBへ参照登録。項目ごとに不変のitem_idを発行し、差し替え/削除で別項目を保持。media_next_idは保存済みプロフィールまで永続化。再起動後のBIGINT値を安全な数値へ復元。削除済み番号は再利用しない。ボタンは「↩ 戻る」一つのまま。
- ③自己PR：DB外永続テキスト（参照IDだけSQLへ保存）、全文上書き、PR削除、保存後の再読込。旧PRがDBにある場合の明示移行用スクリプトは保持し、本人データの実機移行成功前に自動削除・無断移行しない。
- 単体/DM模擬テストとPostgreSQL実DB保存・読込テストをCIで検証。CI実績はGitHub Issue #4の最新コメントを参照。実Telegram、本番永続ストレージ設定、公開投稿・同期、他セクションUIは別受入であり③のSource PASSから本番完成を推測しない。

## 2026-11-06 Master確定｜プロフィール④ #Like・⑤ #Love共通タグUI
- Master承認により④/⑤を同じ選択UIで実装する。#Likeは**自分に対する特徴・好み・趣味・スタイル**、#Loveは**相手に求める特徴・好み・趣味・スタイル**と、両方の親画面・候補画面に説明を出す。
- タグ候補の正本は移管済み原辞書04の6分類・140件（11/22/54/25/16/12）。候補・並び・カテゴリ見出しは共通、個別の保存データは `purpose=like` / `purpose=love` で分離する。募集用の目的タグとは別。
- タグカテゴリー親画面は3/3/2（6分類、最終段は［↩ 戻る］［保存］）。候補画面は1ページ最大12候補を基本3列で横並びに配置し、末端の余りは同じ行で自然に収める（空白・ダミーなし）。操作行は存在する［◀ 前へ］［次へ ▶］だけ表示し、［↩ 戻る］［この分類を解除］［保存］を同じ行に配置。**親・全候補ページのどこからでも保存可能**。
- Telegram InlineKeyboardの行配列とcallback_dataによる本人・目的・カテゴリー・候補・revision識別を採用し、Telegram描画幅のピクセル制御・CSS均等強制・標準トグルは行わない。ボタン選択は共通 `nextSelection("multiple", ...)` でON/OFF、✅/▫️を描画し、同一メッセージを編集する。
- どのカテゴリー／ページへ移動しても他の選択を保持。分類解除は現在の分類＋現在の目的のみ対象。戻るは候補→分類親→画面A。保存は非公開・既存プロフィール保存トランザクションに統合し、グループへの自動投稿は禁止。保存後の再入場・保存済み値の再表示・旧callback拒否を維持。②③の入力および公開データは変更しない。
- 永続化は既存 `profile_tags` と `profile_tag_catalog` を共用し、新DBを作らない。旧タグの未知値は勝手に削除・修正しない。プレビューの公開カード／グループ同期は別受入であり、本ページのSource/CI完了から実機公開済みと推測しない。

## 2026-11-06｜Master最新確定：①〜⑤全体保持と各画面保存（Source実装済）
- ①〜⑤は本人ID単位の単一プロフィール下書きで管理し、各項目を切り替えても他の入力済み値を消さない。どの［保存］からでも、その時点の**全セクション**をひとつのSQLトランザクションで非公開保存。セクションだけの部分保存ではない。
- ②容姿/エリア親画面の既定4ボタン横並びは保持し、別段に［保存］を追加。髪型・体型の既定3/3/3/2・3/3/3/3/2と末尾［戻る］行は変更せず、別段に［保存］を追加。全国13ブロック・子エリア画面も既定候補/戻る行は変更せず［保存］段を追加。
- ③は以前「戻るだけ」の1ボタンを確定していたが、後からMasterが「各セクションごとの保存、どこで保存しても全データ保持」を明示。今回の最新決定の範囲内で、③の操作行を［↩ 戻る］［保存］とし、画像・動画・自己PRの入力方法や保存先は変えない。これは今回に限った**確定仕様の更新**であり、旧記録は履歴として残す。
- ④⑤のカテゴリー親・全候補ページに既設の［保存］を維持。画面Aの3/3/2、プレビュー、取消、古いcallback拒否は維持。いずれの保存も元のBot画面を編集してAへ戻り、グループへ自動投稿しない。
- PostgreSQL統合テストは `preview / appearance / hair / body / area-blocks / area-children / media / like-categories / like-items` の全状態で①〜⑤の入力済み値をSQLへ保存→読戻し照合する。Source CIと実Telegram動作確認は区別する。
- 公開カードのSourceは既存`/publishprofile`→検証済みTopic選択→公開内容確認→明示同意→既存MPB公開ゲートを使う。固定カードは7行の①〜⑤見出し・タグ各3件・PR短縮・メディア初期非表示、下部［🪪プロフ］［画像/動画］［#Love & Like］の3URLボタンを採用。ボタンは公開済み元投稿のrevision/Topic/受領済み状態に紐付く不透明トークンからDM参照し、未公開／未受領は拒否する。
- 実Telegram・本番の公開許諾/配備・公開後の編集同期・非公開/削除の端末E2EはSource CIから自動的にPASSとはしない。

## 2026-11-06｜プロフィール公開・管理 Source契約（Master「Telegram実機確認以外は仕上げる」）
- ①〜⑤共通下書き・全画面保存は `profileHandlers.ts` の単一 `persistCompleteProfile` 経路へ統合。②・③の各画面、④⑤の全候補ページ、画面Aのどの保存からでも全項目を保存し、既存項目・PR外部参照・媒体番号・Like/Loveを維持。DB実保存/読戻しは `profilePersistenceIntegration.ts` で全ステップを検証。
- 既存 `/publishprofile` の検証済みTopic選択→本人の公開内容確認→明示同意→release gate→既存MPB deliveryを維持し、公開元Topicの選択・権限未検証時は公開しない。SourceとCIの成功は本番ゲート解除の証拠に代用しない。
- 公開本文の全員固定7行を `profileCore.ts` で共通描画。基本情報、髪型/体型、エリア、#Like、#Love、PRの各見出しを保持し、未登録値は空欄。#Like/#Love各最大3件、PRは短縮、画像/動画はカード初期非表示。
- 元公開カード下部は［🪪プロフ］［画像/動画］［#Love & Like］の3ボタン。不透明トークンのBot DM viewerは `profilePublicView.ts`／`profileViewerHandlers.ts` が担当。公開成功レシート・元投稿・revision・Topicとの照合ができた場合のみ閲覧可。タグは6分類の詳細、媒体はユーザーが選んだ番号のみ表示、PR全文は任意操作で表示。画像/動画の実体とPR本文はプロフィールSQLへ保存しない。
- 公開時の内容はPR本文ではなく外部 `prRef` とタグ/媒体参照の**公開版スナップショット**として保存。保存済み本人プロフィールの修正では公開版を勝手に上書きしない。公開更新は改めて本人が対象と本文を確認し、既存元投稿の `message_id` に対する `editMessageText` を使用。成功記録とのズレ・通信断の結果不明時は `sync_error` に保持し、自動再投稿しない。
- 本人DMの `/myprofileposts` は投稿単位で［編集］［コピー］［転送用出力］［非公開］［削除］を持つ。非公開・削除は明示確認を要求し、元投稿の処理結果不明時は `delete_error` に留め、本人原本は誤削除しない。実Telegram操作、公開済み投稿の削除制限、外部検索/募集/ROOM参照の完全同期・削除済みアカウント連動までは本Source CIで証明されない。
- 2026-11-06 Source/CI: Draft PR #11 `chat/tgtumbler-profile-a05-20261104` の `9fa7c6c2653f8cea954c6efa218b574c61ffea48` で [Profile A05 run 42089747000](https://github.com/seigo-gace/GateApp-Bot/actions/runs/42089747000) SUCCESS／[CM run 42089747162](https://github.com/seigo-gace/GateApp-Bot/actions/runs/42089747162) SUCCESS。ここでの送信テストは模擬TelegramとCI PostgreSQLであり、実運用の公開許可・Telegram E2E実績を意味しない。

## 2026-11-06｜Master確定：相手募集の1通入力→回収→整形プレビュー→項目別編集→明示投稿
- 投稿メニューの既決「相手募集」からBot DMへ入り、利用者が送った**1通の原文はグループへ直接転送しない**。Botが入力を受信して本人用下書きへ分離保存し、作成した整形プレビューを元Bot DMの画面IDに表示する。本人が［✅ 投稿］を押すまで公開不可。
- **プロフ未作成**：入力1行目タイトル／2行目ニックネーム／3行目「身長 体重 年齢」／4行目以降**末尾まで全行を募集本文**として取得。ポジションは必須の単一選択、目的は原13タグの複数選択、場所は「場所あり／なし」択一＋「足あり」独立。画面下は［ポジション選択（青）］［目的選択（緑）］［場所選択（赤）］。基本入力はこの募集だけに保存し、本人の共通プロフィールを勝手に作らない。
- **プロフ作成済**：入力1行目タイトル、2行目以降すべて募集本文。共通プロフィールは参照にとどめ、本人プロフィールのニックネーム・基本数値・ポジションを再入力させない。画面下は［目的タグ］［場所タグ］。募集の編集で共通プロフィール原本を更新しない。
- **プレビュー**：タイトル、ニックネーム/基本数値（プロフなし時）、募集本文を整形して表示。対象テキスト付近の［📝 編集］から特定1項目のみ修正し、ほかのセクションと目的/場所選択済み値を保持。本人が通常テキストを送信しても一度に複数項目を誤上書きしない。複数行の募集本文編集は新しい本文全文で置換し、最後の行まで改行を保持。
- Telegram Bot API 10.3のRichMessage本文内ボタンを**優先実装**（`recruitmentRichPreview.ts`）。Bot APIの`RichTextButton`に同じ編集callbackを設定し、API側が拒否した場合だけ既存Telegraf InlineKeyboardの項目名付き編集ボタンを本文の直下へ置く**機能的フォールバック**へ切り替える。Rich本文のAPI/SDK・実端末での表示とcallbackは未E2E。単なる本文「📝」を実ボタンと扱わない。公開先の実Topicが未確定の場合は本人に選択を要求し、Verified Topic/Feature Release Gateを迂回しない。
- 実装箇所：`src/services/recruitmentCompose.ts`（複数行解析・欄別編集・表示）、`src/bot/recruitmentHandlers.ts`（専用Bot DM操作・本人/step/revision/投稿・中断再開）、`src/gaybbsBot.ts`（既存Telegrafへの配線）、`tests/recruitmentCompose.test.ts`。既存告知・予告・ROOMの入力ロジックを変更しない。実Telegram動作、Richインラインボタンの正式受入、実Topic接続は別ゲート。

## 2026-11-06｜Master確定変更：相手募集の選択列とキャンセル
- 相手募集の候補ボタンは3列を基本とし、候補数・視認性に合わせ2列/4列へ調整する。ポジション7件は3+4、目的13件は3+3+3+2+2、場所3件は3。空の穴埋めボタンは追加しない。親画面と選択パネルの既存色分け・選択値保持・callback/revision方式は維持。
- 募集作成中の親画面は［戻る］でなく［キャンセル］を採用。押下時は当該作成中の募集下書きのみキャンセル状態にし、入力中の本文・本人基本値・タグを破棄し、古いcallbackを拒否する。保存済み共通プロフィール、別の下書き、公開済み募集/ROOM、投稿レシートは変更・削除しない。既存の検証済み投稿メニューへのリンクがある場合だけ案内を出す。選択パネル内の［プレビューに戻る］は取消ではなく画面遷移であり維持。
- 実装：recruitmentButtonLayout.ts、recruitmentHandlers.ts、publicPostRepository.ts、recruitmentCompose.test.ts。実Telegram操作は別受入。

## 2026-11-06｜Master最終採用・相手募集の実装進行と原本保持
- 「これで決定でいい。実装をはじめろ。マッピングも記録も忘れるな」を最終採用として記録。以後ここで決まった入力・表示・3/2/4列・キャンセル・プレビュー・📝項目別編集・本人のみの明示投稿を変更しない。
- 検査したSource欠落を修正。プロフィールありの募集は「参照している」という文言だけでなく、ニックネーム・身長・体重・年齢・ポジションの本人確認用表示を整形プレビューと公開カードへ反映。プロフィールなしは今回限りの本人基本値を表示し、共通プロフィール原本には書き戻さない。
- 既存 `announcement_posts` の `conditions` にタイトル/今回限りの入力項目、`profile_snapshot` にプロフィール利用時の本人基本情報を記録する。新テーブルは作らない。公開元のタイトル・改行入り募集文は区別して保持。予約・応募・ROOMなど未確定の別セクションは混在させない。
- 照合対象：`recruitmentCompose.ts`／`recruitmentRichPreview.ts`／`recruitmentHandlers.ts`／`publicPostRepository.ts`／`gaybbsMigrationIntegration.ts`／`recruitmentCompose.test.ts`。登録先は既存 `gaybbsBot.ts`。投稿可否は従来のVerified Topic/feature-release gateを迂回しない。
- **Source CIはPostgreSQL分離DBとテスト限定の成功であって、実Telegram・Gserver・公開Topicの実動作を意味しない。** 本番投稿ゲートは未解除。

## 2026-11-06｜A06「相手募集」Source受入・最終差分（Master追加実装指示）
- 既決レイアウト、プロフィール別の1通入力、末尾までの本文、Bot再構成、本文横📝編集／通常InlineKeyboard代替、3/2/4列、作成中［キャンセル］、本人［投稿］の**UI仕様は固定**。今回別仕様への変更はしない。
- 入力管理の欠陥を是正：`dmInputOwner.ts` は取消済み／公開済み／保存済みの `public_post_drafts` を進行中DM入力の所有者として扱わない。取消後の新規作成はrevisionを更新して古いボタンを拒否。
- **募集専用ディープリンク**：既存の署名相当の不透明メニュートークン・DB照合はそのまま使用し、`r_`で始まる募集用/startを`@GayBBS_bot`へ追加。既存`m_`の告知/予告のフローは不変。 `r_` は `board_menu_entry_tokens.feature='announcement'` で検証できる場合だけ有効。実公開メニューがこの入口のURLを正しい［相手募集］に結びつけた証拠は**まだ無い**（他セクションとの全体メニュー接続で検証）。
- **公開プロフィールの一致確認**：保存済みプロフィールの必須ポジションまで揃っている場合のみ連動入力を使う。プレビュー表示後に本人がプロフィールを更新した場合は、更新後の内容を再プレビューして、［投稿］の再押下を必要とする。プレビューを経ない変更後プロフィールの自動公開は禁止。公開API直前にもrevisionを照合。
- **A06の既存業務DB**：タイトル・本文・本人の今回限りの基本情報または参照プロフィールのスナップショットを`announcement_posts.conditions`と`profile_snapshot`に分けて保存。作成中画面は`public_post_drafts`で管理。別DB・別Projectは作らない。
- **CI追加検証**：isolated PostgreSQL integrationで取消と入力所有、再開始・旧callback revision、検証済み`r_`入口の受理／別featureの拒否、募集原本とプロフィールsnapshotの読戻し。DM模擬/単体テストでプロフィール有無・行末本文・候補列・編集・必須ポジション確認。最後の送信だけは既存Verified Topic / source release gate / delivery冪等が保護。
- **残る実機／他セクション境界**：実Telegram Rich描画と押下、実Topic ID/権限・本番Gserver・`@GayBBS_bot`配備・公開Feature Gate、既存投稿メニュー全体のURL実配線は未検証／未配備。募集への応募・承認、ROOM、検索はそれぞれ別セクションの仕事でありA06の未完成として混同しない。


## 2026-11-06｜募集+Room 確定仕様のSource実装・共通責務マッピング（ROOM CU）

**Master最終UI決定**：グループ選択名は「エリア’s BBS」「ビデオChatの掲示板」「🆕ゲイのための掲示板♂」。3グループの検証済み既存各Topicから投稿先を明示選択（実Topic ID/権限未確認なら公開拒否、無断代替なし）。1行目タイトル・2行目以降全文説明文を1通入力、両方必須。ホスト紹介・独立規約同意・録画UIは追加しない。保存済み公開プロフィールは本人が選んだ場合のみリンクを公開し、原本を改変しない。

**作成・投稿画面**：［無料Jitsi／URL持込］［自由参加／応募受付］［📝 タイトル・説明を修正／プロフ連携］［▶ 開始する／📅 予告する］［下書き保存／キャンセル］。予告にだけJST日時入力。非公開テンプレは次回再利用、キャンセル時の旧保存テンプレは保護。Telegram callbackと会議URL起動は別操作なので即時投稿のACK後にホストへ外部会議リンクのボタンを出す。会議への実接続をBotが測定したとは表示しない。

**公開の状態**：予告は **「📅 予告中」**＋開催日時、参加ボタン/URL非公開。開催日時到達だけでは自動LIVE化せず、既存のOpt-in Workerからホストへ1回の開始確認。本人の［開始する］で元の公開メッセージを **「🔴 LIVE中」** に編集してBot DMの認可済み参加ボタンを表示、本人の［終了する］で同じ投稿を **「✅ 終了」** とし参加ボタンを消す。会議サービス実際の開始/全員終了をBotが保証しない。開始時は事前応募のaccepted/submitted/heldに各1回だけDM通知し、acceptedだけがBot DMでROOM URLを取得可能。辞退/取消済は除外。二重タップ、Telegram送達結果不明は既存DB冪等/needs_reconcile境界を維持。ROOM公開後の業務編集はタイトルと説明文のみ。

**共通責務とSource対応**：
- Bot DM入力と画面共通: `bot/postingHandlers.ts`, `services/dmInputOwner.ts`, `services/dmWizardScreen.ts`, `services/publicPostRepository.ts`, `services/postingDomain.ts`。
- グループ/Topic認証と公開の再利用: `services/topicRouting.ts`（正確な3グループ表示名）、`services/postingDelivery.ts`（verified Topic）、`services/publishService.ts`（feature-release gateとMPB送信）、`services/telegramDispatcher.ts`。
- 業務状態と同一公開カード変更: `services/roomLifecycle.ts`, `services/announcementRoomEvents.ts`, `services/roomPostStatus.ts`, `bot/roomHandlers.ts`。募集申込・承認は既存 `services/announcementApplications.ts` と `bot/applicationHandlers.ts` を再利用しROOM内には複製しない。
- 通知/開始監視: `services/announcementNotifications.ts`（1回配信の既存outbox）、`services/gaybbsWorkers.ts`（許可前OFFの既存Worker）。追加Bot画面/別DB/新サーバは作らない。
- 秘密URLの本人判定: `services/roomJoinLinks.ts`, `services/roomAccess.ts`, `gaybbsBot.ts`; 公開投稿にJitsi/持込URLを出さず、入室のたびにLIVE/応募承認等を照合。プロフィールは `services/profilePublicView.ts` 既存公開リンクのみ。
- 既存Postgres Migration: `db/migrate.ts`。テストは `tests/roomLifecycle.test.ts` / `tests/roomPostStatus.test.ts` / `tests/postingDomain.test.ts` / `tests/announcementNotifications.test.ts` / `tests/gaybbsMigrationIntegration.ts`。

**完成境界**：Source/CIは該当HEADに紐付く成功Runで判断。実Bot配備、Gserver、3グループの本番Topic IDsと書込権限、iOS/Android等の入退室実機E2E、明示feature-release gateは別に未検証のため、Source/CI PASSだけで公開済みとは扱わない。新たなBot起動・Worker有効化・PR mergeや本番送信は行わない。直前のROOM v2にあった同グループビデオChat Topic固定や準備報告必須等の旧仕様は、今回のMaster最新決定によりROOM UIでは変更対象（履歴は保存）。


## 2026-11-12 Master確定追補｜共通InlineKeyboard 4/3/2列と募集+Room応募

**既存確定仕様を上書きする範囲:** 選択候補の配置列数に限る。ポジション7件の確定 **3＋4**、ボタン文言・色・トグル状態・callback識別・同一DM画面切替・入力メッセージ削除・本人限定の保存/投稿・公開承認は従前維持する。

- **全選択画面の共通レイアウト基準:** 横最大4列。候補文字数・実際の数に応じ、**4列／3列／2列**から読みやすいものを選ぶ。候補が2件以上あるとき、候補が1件だけ残る最終行を原則作らない。穴埋めの空ボタンは作らない。決定・確定・送信・保存等の単独操作ボタンだけは1列を許容する。長い操作名を4列へ無理に詰め込まない。
- **本文とキーボードの関係:** Telegram標準InlineKeyboardには端末共通のピクセル幅強制パラメータがない。200px・432pxなど固定値やテキスト空白で幅を偽装せず、実際の表示文字数を考慮した2〜4列配列で見た目を安定させる。iOS/Android双方で折り返し・切れ・表示幅が変動する可能性は実機で判定し、未検証ならPASSにしない。HTML Widget等の別表示方式への移行は別変更で仕様互換を検証する。
- **共通責務:** 候補の配列化／列数選択は汎用レイアウト関数が所有。ポジションの必須単一選択、#Like/#Loveの複数トグル・候補定義・ページング、戻る／取消、応募保存はそれぞれ既存Ownerを再利用する。機能ごとに候補マスタやトグル機構を複製しない。
- **募集+Room応募:** 相手募集の4行入力（保存済プロフィールの場合は2行）、同一DMプレビュー、プロフィール・ポジションの既存共通処理を使用。目的・場所に代えて **#Like（自分の特徴・好み）／#Love（相手に求める特徴・好み）** をプロフィール共通候補で選ぶ。選択値はカテゴリ間・ページ間で保持し、応募確認時のスナップショットと募集主DMに反映。応募後は編集画面にしない。既存募集/Room/投稿データを破壊しない。
- **完成判定:** 2〜12件以上の各候補配列、長いラベル、異なる幅、単独候補例外、選択・解除・ページング・戻る・保存、プレビュー・応募・承諾／拒否・結果DM・Room許可判定のテストと、該当Sourceの本番反映・実Telegram検証を区別して記録。常駐Userbotは `server-core/docs/USERBOT_TEST_SAFETY.md` に従って停止・再認証・二重セッションを禁止。
