# 手動受け入れ試験

自動テストの対象外とする操作をまとめます。実リモート接続、実`authorized_keys`の変更、実ssh-agentへの登録、Android実機での通知からの停止とWebViewの動作は手動で確認します。

実施前に必ず読むこと。

- 実施は使い捨ての`HOME`で行い、本番の`~/.ssh`では行いません。
  `work="$(mktemp -d)"; cp -R ~/.ssh "$work/.ssh"; HOME="$work" ./bin/sshc`
- `./bin/sshc`はブラウザを開きません。アクセスURLを標準出力に1行表示するため、手動で開いてください。
- 本番の`~/.ssh`を使う項目（ssh-agentとデスクトップ）は、事前に`~/.ssh`と`~/.ssh/sshc`を別フォルダへ退避してから行います。
- 各項目に日付、OSとOpenSSHのバージョン、結果を記録します。M3はmacOSでもLinuxでも実施できます。

## M1. 実際の接続先への接続テスト

1. 使い捨て`HOME`に、自分が管理する検証用ホストの`Host`ブロックを作る。
2. Diagnosticsタブで「疎通を確認」を実行し、`ProxyJump は使用していない`という注記が出ることを確認する。
3. 「認証テスト」を実行する。
4. 期待結果: 認証成功と、成功した認証方式（`publickey`など）が表示される。説明は8 KiB以内に切り詰められ、鍵本文とパスフレーズは表示されない。
5. 実行可能ディレクティブを持つ設定では、確認ダイアログに実際のコマンド文字列が表示され、確認するまで開始しないことを確認する。
6. Known Hostsパネルで「Scan」を実行し、候補が「unverified」と表示されること、別の手段で得たfingerprintを入力するか明示的に承認するまで「Add to known_hosts」が押せないことを確認する。この操作は実際に対象アドレスへ接続するため、自動テストには含めていません。
7. 接続を開いて実際に操作する。`vim`を開いてウィンドウを広げ、`window-change`によって描画が追随することを確認する。`LocalForward`を設定して接続し、転送が一覧に表示されること、そのポート経由で接続先に到達できること、コンソールを閉じるとポートが解放されることを確認する。
8. 未知のホストへ接続し、fingerprintを含む確認プロンプトがターミナルに表示されることを確認する。`yes`では接続されて`known_hosts`に1行追加され、`no`では接続されずファイルも変更されないことを確認する。次に、既知のホストの鍵を変更して接続し、確認プロンプトを表示せず接続を拒否することを確認する。
9. remote shellを`exit`で終了し、終了表示内の「再接続」を押す。同じpaneで新しいshellが開き、終了前のscrollbackが境界メッセージより上に残ることを確認する。再び終了させ、再接続を押した直後にconsoleを閉じた場合は、接続完了後にsessionが復活しないことを確認する。

## M2. 実`authorized_keys`への公開鍵登録

1. 検証用の接続先に、削除してよい検証用ユーザーを用意する。
2. Remote Keysパネルでaliasと公開鍵行を入力し、「Show what this would do」を押す。対象alias、実効ユーザー、宛先、fingerprint、追記される1行、リモートで実行される固定スクリプトが表示されることを確認する。ここまでは自動E2Eでも確認しています。
3. 「Register the key」を実行し、リモートの`~/.ssh`が`0700`、`authorized_keys`が`0600`になっていることを`ls -l`で確認する。
4. 同じ鍵をもう一度登録し、`already_present`として重複行が増えないことを確認する。
5. POSIX shellを持たないリモート（例: 制限付きシェル）に対しては、手順の表示のみになることを確認する。この判定は実際に接続してみるまで分からないため、事前に警告する手段はありません。
6. 登録した行をリモートから削除して原状復帰する。

## M3. 実ssh-agent

1. 本番の`~/.ssh`を退避したうえで実施する。
2. Keys画面で鍵の行の「Add to agent」を押し、ライフタイムを選んで登録し、`ssh-add -l`に現れることを確認する。
3. 画面のssh-agent節が、`ssh-add -l`と同じfingerprintを同じ数だけ表示していることを確認する。
4. `ssh-add -d <path>`で原状復帰する。
5. 登録中に`ps -ax | grep ssh-add`を実行し、`ssh-add`プロセスが起動しないことを確認する。このアプリケーションはagentプロトコルを直接使用し、プロセス内で鍵を復号してからagentに渡す。

自動テストは`x/crypto/ssh/agent`のキーリングを相手に本物のプロトコルで往復します（`internal/keys/agent_test.go`）。実際のユーザーのagentに対して成立することを示せるのはこの手動試験だけです。

## M4. エンジンとアクセスURL

アクセスURLの発行、2個目のエンジンの拒否、`.xterm`の描画はE2Eテストで確認します。
この項目では、`xdg-open` / `open`が起動するブラウザ、ブラウザによるloopback originの扱い、GUIのない環境でブラウザを起動しないことを実環境で確認します。

1. ターミナルで`sshc engine`を起動し、アクセスURLが表示されず、次に実行できる`sshc vault ...`の案内だけが表示されることを確認する。
2. 別のターミナルで`sshc`を実行し、URLが表示されて既定のブラウザで開かれることを確認する。再度実行し、前回とは異なるURLが表示されることを確認する。
3. `sshc engine`を再度実行し、2個目のエンジンが起動せず、アクセスURLの取得方法が表示されることを確認する。
4. `DISPLAY`と`WAYLAND_DISPLAY`がない状態で`sshc`を実行し、エラーにならずURLだけが表示され、ブラウザは起動しないことを確認する。
5. Ctrl-Cでエンジンを停止し、`sshc`がエンジン停止中であることと起動方法を表示することを確認する。開いていたコンソールが終了し、ロックを解除していたVaultもロックされることを確認する。
6. `tmux new -d -s sshc 'sshc engine'`で起動し、ターミナルを閉じてもエンジンが動作し続け、`tmux kill-session -t sshc`で終了することを確認する。

## M5. 実`~/.ssh`での読み取り専用リハーサル

1. 本番の`~/.ssh`をコピーした使い捨て`HOME`で起動する。
2. Connections、Config、Keys、Known Hosts、Remote Keys、Diagnostics、Historyの各画面を開くだけで、何も保存しない。
3. 終了後、`diff -r ~/.ssh "$work/.ssh"`が`sshc/`配下以外で差分を出さないことを確認する。
4. 期待: 読み取りだけで既存ファイルが1バイトも変わらない。

## M6. Android実機

エミュレータでも確認できますが、PTYと名前解決はAndroid実機でも少なくとも一度確認してください。ホスト上のテストだけでは検証できません。

準備:

```sh
go install golang.org/x/mobile/cmd/gobind   # 一度だけ。リポジトリの中で実行し、go.modのgolang.org/x/mobileと同じバージョンを入れる
make android-bind
cd android && ./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

1. アプリを起動し、`adb logcat -s sshc`に出る2行を確認する。
   - `probe dns: OK: …`: 名前解決に成功している。`FAIL`の場合、AndroidではSSH接続できない。Androidには`/etc/resolv.conf`がないため、cgoリゾルバがnetdを利用できることを確認する。
   - `probe shell: OK: /system/bin/sh`: 使用可能なログインシェルがある。
2. WebViewにUIが表示されることを確認する。これにより、埋め込みUIとCSPがAndroid WebViewで機能することを確認できる。
3. Vaultを作成し、接続を1件追加してターミナルを開く。WebSocketがCSPの`connect-src 'self'`を満たし、リモートセッションに接続できることを確認する。
4. ローカルシェルを開く。`/system/bin/sh`が起動し、`ls`でアプリ専用フォルダが表示されることを確認する。これは`creack/pty`がAndroidの`/dev/ptmx`で動作することの確認であり、失敗してもリモートセッションには影響しない。
5. ホーム画面に移動して30秒待ち、アプリに戻った後もセッションが維持されていることを確認する。別アプリへの切り替え時にセッションが終了することも確認対象とする。
6. 画面を回転し、続けてBluetoothなどの外付けキーボードを接続・切断して、`configChanges`によってActivityが再作成されず、セッションとWebViewの状態が維持されることを確認する。
7. Keys画面に`ecdsa-sk` / `ed25519-sk`が表示されず、「ssh-agentに追加」が無効であることを確認する。Androidで利用できない機能をUIに表示しないことの確認である。
8. UIのどこにもCLIの利用を案内する文言が表示されないことを確認する。Androidにはコマンドを入力できるターミナルがないためである。
9. Android 13以降で初回起動、強制停止後の起動、taskから除去してすぐ再起動を試し、毎回Web UIへ到達することを確認する。Service再生成などで同一processの起動要求が重複しても、古いengineを置き換えて通常画面へ収束し、二重起動エラー画面を表示しないことをlogcatでも確認する。private storageを開けない場合はstorage errorになることも確認する。

## M7. 実ホストでのSFTP

OpenSSHコンテナに対するプロトコル往復は`make integration`で自動検査します。この項目では実際の権限、遅延、サーバー固有設定とブラウザ操作を確認します。

1. 削除してよい検証用directoryを実ホストに作り、SFTPから開く。
2. nested directory、空directory、小さいtext／binaryを含むフォルダをDrag & Dropし、階層と空directoryが維持され、進捗とfile別結果が表示されることを確認する。
3. 別のフォルダをアップロードし、既存名へ衝突させる。上書き確認で1件を上書きし、別の1件をskipして、残りが続行されることを確認する。別の転送では取消し、未開始fileが送られないことを確認する。
4. textをMonacoで開き、別のSSH sessionから内容を変更した後に保存して、競合として拒否されることを確認する。続けて［上書き保存］を選び、確認のあとにエディタの内容でリモートのファイルが上書きされることを確認する。もう一度競合させ、上書き保存の確認ダイアログを開いたまま別のSSH sessionから内容を変更してから確定すると、上書きせずに競合として表示されることも確認する。
5. 4のエディタで、`Ctrl/Cmd+F`（検索）、置換（Windows・Linuxは`Ctrl+H`、macOSは`Cmd+Option+F`）、`Ctrl+G`（行へ移動）、`Ctrl/Cmd+/`（行のコメントの切り替え）を押す。ブラウザの検索や履歴が開かず、エディタの検索欄、行へ移動、コメントの切り替えが動くこと、`Esc`で検索欄だけが閉じてエディタは開いたままであることを確認する。E2Eは、Windowsとして動くヘッドレスのChromiumで、キーの既定の動作が止まることしか確かめないので、macOSを含む実際のブラウザで確認する。
6. 4のエディタで、行頭で`Tab`を押すとインデントが入り、`Shift+Tab`で戻り、フォーカスが［閉じる］へ移らないことを確認する。次に、Windows・Linuxは`Ctrl+M`、macOSは`Ctrl+Shift+M`を押してから`Tab`と`Shift+Tab`を繰り返し、フォーカスがエディタから［保存］や［閉じる］へ移り、エディタのダイアログの外へは出ないことを確認する。このキーをブラウザが自分の操作に使わずにエディタのモードが切り替わること、もう一度押すと`Tab`でインデントする動作に戻ることも確認する。E2EはWindowsとして動くヘッドレスのChromiumで確かめるだけなので、macOSを含む実際のブラウザで確認する。
7. file download、directoryのZIP download、rename、空directoryの作成と削除を確認する。非空directoryを削除すると、確認dialogに「フォルダ内の項目もすべて削除されます。」と表示され、配下ごと削除されることも確認する。
8. upload／file download／folder downloadを3件以上追加し、Transfer Managerが同時2件だけを実行すること、fileごとにbytes、速度、残り時間、attempt、statusを表示することを確認する。
9. 2 MiBを超えるfileをuploadし、転送中にpauseしてからresumeする。別画面へ移動して戻っても同じjobとbytes進捗が残り、完了前はtarget名のfileが見えず、完了後だけ一覧へ現れ、別画面でも完了通知が出ることを確認する。
10. folder uploadのうち1 fileだけを失敗させ、batchの「失敗した1件を再実行」で成功済みfileを再送せず失敗fileだけattemptが増えることを確認する。
11. 転送中にnetworkを一時的に切り、uploadがremote part sizeから再開し、file downloadとfolder ZIPが先頭からやり直すことを確認する。途中で切れたdownloadがブラウザに保存されないことも確認する。
12. pause／resume／retry／cancelをuploadとfile downloadで試し、cancelしたuploadのpart fileが削除されること、失敗通知を閉じられることを確認する。
13. fileとdirectoryの権限をchmodで変更し、一覧で名前の下に権限が表示されること、名前・更新日時・サイズ・種別でsortできることを確認する。symlinkにはchmodが表示されないことを確認する。
14. checkboxでfileとdirectoryを複数選択し、一括downloadと削除確認を実行できることを確認する。renameは1件だけ選んだ場合に表示されることも確認する。ファイルとフォルダの複数選択では三点menuから権限変更を開き、種類別modeと再帰適用を選んで確認modalへ進む。対象数・mode・再帰設定・部分適用の注意を確認してから適用する。入力と確認のどちらでもcancelで変更しないこと、linkを含む選択にはchmodが表示されないことを確認する。
15. text fileを開いたとき、一覧の横幅が変わらずmodal editorが表示されることを確認する。未保存の変更がある間は意図せず閉じないことも確認する。
16. desktopでtabをファイル一覧の右半分へdragし、そのtabが右の新しいペインへ移って左に空のtabが残ることを確認する。接続済みのtabを移した場合は、Connectを押さずに同じdirectoryが開き直ることを確認する。左右で複数tabを追加・切替し、各tabのhost/pathが独立すること、右ペインの最後のtabを左へdragすると1ペインへ戻ること、再読み込み後も両側のtabと分割幅が復元されることを確認する。tabを選んで`Shift`+`←`／`→`でも同じ移動ができることを確認する。異なるhostを左右に開き、fileとdirectoryを片方からもう片方へDrag & Dropする。copyではsourceが残り、moveではtargetの完了後だけsourceが消えること、ローカルのマシンに平文の一時fileが作られないことも確認する。2ペインを開いたままmobile幅へ縮めると、左右の全tabが一列にまとまり、選択したtabの一覧だけが表示されることを確認する。元の右ペインのtabへ切り替えてもhost、path、選択状態が残ること、tabのdragは無効になることを確認する。［比較］から2つの接続済みtabを選び、差分を表示できることを確認する。接続先のあるtabが1つだけなら比較を押せないことも確認する。desktop幅へ戻したときは元の左右配置が復元されることを確認する。
17. 同じhostの別directoryを2ペインに開き、moveがserver-side renameで完了することを確認する。directoryを自分自身の配下へcopy／moveしようとした場合は、targetを作らず拒否され、転送マネージャーに専用の理由（`sftp_target_inside_source`の文）が出ることも確認する。配下を指すsymlinkを経由した転送先でも同じになることを確認する。同じhostを別のaliasとして2つ登録し、片方のペインからもう片方のペインの同じfileへmoveした場合は、上書きの確認を承認したあとで拒否され、fileが消えずに残り、転送マネージャーに専用の理由（`sftp_target_is_source`の文）が出ることを確認する。
18. 2ペインの「比較」を開き、同一・片方のみ（接続名で表示）・差分・種別違いがsize、mtime、permission、種別を基準に表示されることを確認する。項目を選んで両方の向きへcopyし、上書きするファイルがあるときだけ、そのファイルを並べた確認が出ること、相手側だけのfileが自動削除されないことを確認する。
19. SFTPから「ここでTerminalを開く」を実行し、同じhostのshellが現在directoryから始まることを確認する。TerminalでOSC 7を出すshellからは、現在directoryを同じhostのSFTPで開けることを確認する。
20. 待機中・一時停止中・転送中のjobを作ってengineを再起動し、queueが復元されることを確認する。Remote→Remoteの転送中jobは待機へ戻って再実行され、`~/.ssh/sshc/transfers.json`が0600で、Remote Syncのsnapshotに含まれないことを確認する。
21. 作成したfileとdirectoryを削除して原状復帰する。

## M8. ワークスペースとコマンドの一括送信

1. 見出し「Workspaces」の［＋］からワークスペースを作り、その行の［＋］でSSHを2つ、ローカルシェルを1つ開く。3つともそのワークスペースの下に並ぶことを確認する。
2. `sshc terminal create shell`を実行し、サイドバーに出ないこと、見出しの［…］→［非表示のワークスペースも表示］で「エージェント」の下に薄い色で出ることを確認する。`--workspace <名前>`を付けると、そのワークスペースに入ることを確認する。
3. 作ったワークスペースの［…］→［コマンドを一括送信…］を開き、各セッションの対話shellで別々のdirectoryへ移動したうえで、直接入力した`pwd`のpreviewが3つのセッションをすべて表示することを確認する。
4. 送信後、各セッションにそのセッション自身のcwdが表示されることを確認する。
5. 1つを再接続中にして開き直し、未接続のセッションが送信対象外と表示されることを確認する。preview後に対象を再接続してから送信し、preview変更として拒否されることを確認する。
6. 通常変数を持つSnippetは展開後commandをpreviewして送信でき、secret変数を持つSnippetは送信できないことを確認する。
7. スマホで、セッションの［…］→［ワークスペースへ移動］で別のワークスペースへ移せること、ワークスペースを削除すると中のセッションが閉じずに「メイン」へ移ることを確認する。
8. ワークスペースの行を別のワークスペースの上半分・下半分へドラッグし、その前・後ろへ並ぶこと、スマホで［…］→［上へ移動］［下へ移動］でも動くこと、ページを読み込み直しても並びが残ることを確認する。
9. セッションの行を同じワークスペースの別のセッションの上へドラッグし、その前へ並ぶこと、スマホでセッションの［…］→［上へ移動］［下へ移動］でも動くことを確認する。別のブラウザで同じsshcエンジン（リモートセッションなら同じ接続先）を開き、同じ順に並ぶこと、ページを読み込み直しても順が残ることを確認する。

## M10. Terminal検索と入力

1. 長い出力を作り、Ctrl/Cmd+Fでscrollback内の語を検索する。Enter／Shift+Enterと前後buttonで一致を巡回できることを確認する。
2. 大文字小文字、正規表現、全一致highlightを切り替え、それぞれの結果と件数が更新されることを確認する。
3. 検索barの開閉でTerminalの高さ、PTY行数、描画位置が変わらないことを確認する。
4. shell固有のTab補完や候補UIを妨げず、sshc独自の入力候補が重ならないことを確認する。

## M11. UI外枠とタブ階層

1. 保存済み接続のsummary中央行で、カード外枠の左右線が途中で消えないことをライト／ダーク双方で確認する。ConfigではInclude階層の列とeditorの列を分ける縦線が、上端から下端まで途切れないことを確認する。
2. Basic、設定解析、詳細設定を切り替え、tablistと内容が同じ外枠内にあり、選択中の内容が一段内側に表示されることを確認する。
3. ConfigがConnectionsと同じ形で、ページの見出しの下の線から、左にInclude階層、右に開いたファイルの見出しの行とeditorが並ぶことを確認する。スマホでは、一覧から選ぶとファイルに移り、［ファイル一覧］で戻ることを確認する。
4. 大きなsurfaceとdialogが12px、inputとbuttonが8px、小さな補助要素が6pxを基準に揃い、表内部は角なし、状態badgeだけpillになっていることを確認する。

## M12. 実Serial／Telnet endpoint

CIではLinux PTYの仮想Serial routerとlocalhostの仮想Telnet serverを用い、build済み`sshc` processまでの疎通を確認します。以下はその代替ではなく、PTY／loopbackで再現できないUSB列挙、電気的通信条件、modem line、物理抜線、実Telnet実装差を確認する実機項目です。

1. 検証用Serial deviceを接続し、`sshc serial`と`sshc serial --json`の双方へ同じdeviceが現れることを確認する。Linuxではユーザーがdeviceを開く権限も確認する。
2. deviceに合うbaud、data bits、parity、stop bitsを指定して対話接続し、双方向に操作でき、`Ctrl+]`で直ちに切断して別processからdeviceを再度openできることを確認する。
3. `sshc serial ... --non-interactive --expect ... --json -- <text>`を実行し、送信終端、受信transcript、matched、stepsCompleted、`bytesReceived`、終了code 0を確認する。一致しないpatternでは指定timeout後にcode 124となることを確認する。
4. 応答しない検証endpointへ`--non-interactive --require-output --read-for 500ms --json`で送信し、終了code 1、`failure.kind`が`no_output`、`bytesReceived`が0になることを確認する。
5. timeoutするscriptに、対象の機器で安全と確認した復旧文字を`onFailure`で指定する。失敗時だけそのbyte列が送信され、JSONの`failureCleanup.attempted`と`success`がtrueになること、main step成功時には復旧文字も`failureCleanup`も現れないことを確認する。
6. 16 MiBを越えて出力し続ける検証endpointでは、`--max-bytes`到達時にcode 1で停止し、deviceが解放されることを確認する。
7. 自分で管理するTelnet serverへ接続し、平文警告、IAC option交渉、ターミナルのsize、literal 0xffの送受信、`Ctrl+]`切断を確認する。packet captureでも内容が暗号化されないことを確認し、実際の認証情報は使用しない。
8. `sendEnv`を含むscriptでserverがシークレットをechoする構成を試し、text／JSON transcriptの双方に値が残らず`[REDACTED]`になることを確認する。command引数とscript fileにはシークレットを書かない。
9. Shift_JISの検証endpointへ`--encoding shift_jis`で接続し、対話表示、送信、`--expect`、UTF-8のJSON transcriptがすべて正しく、TelnetのIAC交渉にも文字コード変換が混ざらないことを確認する。EUC-JPとISO-2022-JPも同様に確認する。
10. SSH接続詳細で文字コードを保存し、ブラウザのターミナル、`sshc ssh <alias>`、`sshc ssh <alias> --non-interactive -- <command>`が同じ設定を使うことを確認する。
11. WindowsのCOM portとmacOS／Linuxのdevice pathでそれぞれ少なくとも一度確認する。Androidはunsupported errorとなり、Linuxの`/dev`を探索しないことを確認する。

## M13. CLIの実効SSH情報とS3同期

同期試験は、削除してよい専用bucket／prefixと使い捨て`HOME`だけで実施します。本番bucketや本番`~/.ssh`を対象にしません。

1. `Include`、接続先に一致する`Match`、2段の`ProxyJump`、`IdentityFile`、文字コードを含む設定を作り、engine停止中の`sshc info <alias> --json`が実際の`sshc ssh <alias>`と同じ宛先・順序・既定`Port 22`を示すことを確認する。`SetEnv`と`ProxyCommand`に検査用sentinelを置き、その値が人向け／JSONのどちらにも出ないことも確認する。
2. engineを起動してvaultのロックを解除し、`sshc sync setup`で誤ったendpointまたは認証情報を入力する。到達確認が失敗し、`sshc sync`が未設定のままであることを確認する。
3. incomplete objectがある専用prefixを指定し、setupがcomplete保存へ進まないことを確認する。空のprefixでは生成sync keyがprompt terminalに一度だけ表示され、stdout、ログ、再表示APIには現れないことを確認して安全な保管先へ保存する。
4. 2台の使い捨てworkspaceで同じ専用prefixを使う。remoteとlocalの同じファイルを別々に変更して`sshc sync pull`を実行し、conflictが適用されずローカル内容も変わらないことを確認する。remoteで削除した場合も通常pullがremovalを適用しないことを確認する。止まったときは、適用しなかったpreviewが`added`／`modified`／`removed`／`conflict`の区分付きでstderrに出ることを確認する。
5. 同じpreviewに対して`sshc sync pull --force`を実行し、remote authoritativeとしてconflict／removalが適用されることを確認する。previewとapplyの間にremoteを更新した場合は拒否され、新しいpreviewを自動取得して適用しないことを確認する。
6. 実際に追加・変更・削除したファイルが、`sshc sync push`と適用した`sshc sync pull`の出力の一覧と一致することを確認する。remote snapshotを別のマシンから更新した直後に`sshc sync push`を実行し、通常CASが拒否することを確認する。`sshc sync push --force`ではaction token発行後にもう一度remoteを更新し、exact ETagの不一致として拒否され、二つ目のtokenや自動再試行が発生しないことを確認する。
7. `sshc sync now`と`sshc sync auto on|off`がengineのstatusに反映され、engine再起動後もautoの設定が維持されることを確認する。各`--json`出力が一つのobjectだけで、credential、cookie、CSRF／action token、handoff secretを含まないことを確認する。

## M14. VPNルート

Dockerが動くLinuxとmacOS（Docker Desktop、OrbStack、colimaのどれか）で行います。VPNサーバーは使い捨ての検証用を使い、本番の認証情報を入れません。

1. `sshc vpn add`でWireGuardのプロファイルを作成し、接続に付けて（Connections、または`sshc vpn bind`）、`sshc ssh <alias>`がその接続の`HostName`と`Port`へ届くことを確認する。`docker logs`に秘密鍵が現れないことも確認する。
2. ルートを停止した状態（`sshc vpn down`）で同じ接続を試し、VPNを通らない回線へ落ちずに拒否されることを確認する。
3. L2TP/IPsecのプロファイルで1と2を確認する。パスワードと事前共有鍵が`docker logs`と`sshc vpn`の出力に現れないことも確認する。OpenConnectのプロファイルでも1と2を確認する（実際のAnyConnect系のVPNサーバーに対しては未確認）。サーバーが配るデフォルトルートとDNSがコンテナの中にも入っていないこと（`docker exec <コンテナ> ip route`と`cat /etc/resolv.conf`）を確認する。
4. クライアント（sshcを動かしているマシン）が別のVPNへ接続したままでも、1の接続が確立することを確認する。クライアントの`ip route`と`/etc/resolv.conf`が変わらないことも確認する。
5. 1つのプロファイルを、`HostName`の違う2つの接続に付け、両方へ同時に届くことを確認する。コンテナの中のルート（`docker exec <コンテナ> ip route`）に、使った接続先の分だけ`/32`のルートがあり、それ以外が無いことを確認する。
6. `ProxyCommand sshc vpn proxy <名前> %h %p`を書いたHostへ、クライアントの`ssh`コマンドで接続できることを確認する。
7. Duoなど二要素認証のサーバーで、OpenConnectのプロファイルに「スマートフォンで承認する」を指定して接続する。パスワードだけで通知が出るサーバーでは「二要素認証で送信する文字列」を空にし、もう一問求めるサーバーでは`push`を入れる。承認を待つあいだ、VPN画面に「スマートフォンでの承認を待っています」、`sshc vpn`の一覧に`starting: waiting for approval on the phone`と出ること、承認するとルートが起動すること、承認しなければ2分で理由付きで止まることを確認する。Terminalから開いた場合も、30秒の接続タイムアウトで止まらないことを確認する。
8. 接続の`HostName`をVPNの中の名前で書き、その名前を名前解決できるDNSサーバーをプロファイルに指定して接続する。VPN画面の「ログ」に期待したアドレスが出ること、クライアントの`/etc/resolv.conf`が変わらないこと、同じ名前をクライアントで名前解決すると別のアドレス（または名前解決できない）であってもVPNの中のアドレスへ接続されることを確認する。DNSサーバーの無いプロファイルでは、Connectionsに注記が出て、接続が理由付きで断られることも確認する。
9. WireGuardのプロファイルでピアの公開鍵をわざと違う値にし、`sshc vpn up`とTerminalが「ハンドシェイクに失敗しました」で止まり、ルートが開かず、Terminalが再接続を繰り返さないことを確認する。
10. OpenConnectのルートを開いたまま`sshc vpn down`し、数秒で終わること、サーバーの管理画面（または`occtl show users`）にセッションが残らないことを確認する。実際のAnyConnect系のVPNサーバーに対しては未確認。
11. `sshc ssh <alias>`でVPN経由の接続を開いたまま10分以上待ち、ルートが停止されないことを確認する。接続を閉じてから10分後に停止されることも確認する。
12. `sshc vpn up`の承認待ちのあいだに`Ctrl-C`で止め、`docker ps -a`に`sshc-vpn-`のコンテナが残らないことを確認する。
13. プロファイルを削除し、接続に付けた設定が同時に外れること、コンテナが残らないこと、Vaultからシークレットが消えることを確認する。
14. エンジンを再起動し、前回のコンテナが引き継がれず停止することを確認する。
15. macOSで、launchdから起動したエンジンがDockerを見つけられること（VPN画面に「Dockerが見つかりません」が出ないこと）と、1の接続が確立することを確認する。
16. IKEv2/IPsecのプロファイルで、1と2をEAP（ユーザー名とパスワード）と事前共有鍵のそれぞれで確認する。公的な認証局の証明書を使うサーバーではCAの証明書を空欄にして接続できること、自前のCAのサーバーではCAの証明書を貼り付けたときだけ接続できることを確認する。サーバーが`0.0.0.0/0`を配っても、コンテナのデフォルトルート（`docker exec <コンテナ> ip route get 1.1.1.1`）が`eth0`のままであることを確認する。macOS（Docker Desktop）では、XFRMインターフェースを作れずに「IPsecのXFRMインターフェースを作成できませんでした」で止まらないかを確認する（未確認）。
17. OpenVPNで、証明書と鍵を埋め込み、`auth-user-pass`を含まない設定ファイル（.ovpn）からプロファイルを作成する。ユーザー名とパスワードを空欄のまま1と2を確認する。サーバーが`redirect-gateway`、`route`、`dhcp-option DNS`を配っても、コンテナの中のルートが接続先の`/32`だけで、コンテナの`/etc/resolv.conf`も変わらないことを確認する。`docker logs`とVPN画面の「ログ」に、埋め込んだ秘密鍵が現れないことも確認する。
18. `auth-user-pass`を含むOpenVPNの設定ファイルで、ユーザー名とパスワードを入力して1と2を確認する。パスワードが`docker logs`、VPN画面の「ログ」、`sshc vpn`の出力に現れないこと、`docker inspect <コンテナ>`のコマンドの引数（`Args`）と環境変数（`Env`）にも現れないことを確認する。パスワードをわざと違う値にし、VPN画面に「VPNサーバーが認証を拒否しました」と表示され、再試行せずに止まることを確認する。
19. OpenVPNの使用できない指示（`up /bin/sh`、`route 10.0.0.0 255.0.0.0`、ファイル名で書いた`ca ca.crt`、`setenv opt`を付けた`setenv opt up /bin/sh`）を1つずつ足した設定ファイルを、VPN画面と`sshc vpn add`の両方で読み込む。どちらでも保存されず、何行目のどの指示かが表示されることを確認する。
20. OpenVPNの設定ファイルの`<ca>`を別のCAの証明書に差し替えると「TLSのハンドシェイクに失敗しました」、`remote`を応答しないアドレスにすると「VPNサーバーから応答がありません」と、VPN画面に区別して表示されることを確認する。
21. UDPで待ち受けるOpenVPNサーバーに、`explicit-exit-notify`を含む設定ファイルで接続し、`sshc vpn down`する。サーバーの`status`ファイル（または管理インターフェースの`status`コマンド）で、そのクライアントがすぐに消えることを確認する。
22. TailscaleのプロファイルをOAuthクライアントのシークレットとタグで作成し、tailnetのマシンへ、tailnetの中のアドレスと短い名前の両方で1と2を確認する。Tailscaleの管理画面のマシンの一覧に、ルートの起動中だけephemeralのマシンが現れ、`sshc vpn down`で消えることを確認する。シークレットが`docker logs`、VPN画面の「ログ」、`docker inspect <コンテナ>`の引数（`Args`）と環境変数（`Env`）、コンテナの中のプロセスの引数（`docker exec <コンテナ> ps aux`）に現れないことを確認する。
23. Tailscaleのプロファイルで、サブネットのルートを使用する設定にして、サブネットルーターの先のマシンへそのネットワークでのアドレスで接続できること、使用しない設定では「接続先がtailnetにありません」で断ることを確認する。タグをOAuthクライアントに割り当てていない値にし、VPN画面と`sshc vpn up`が「tailnetへの参加に失敗しました」で止まり、Terminalが再接続を繰り返さないことを確認する。
24. クライアントにTailscaleが入って接続している状態で、Tailscaleのプロファイルのルートを起動して停止する。クライアントの`tailscale status`、`ip route`、`/etc/resolv.conf`が変わらないことを確認する。

## 記録

未実施は空欄のままにせず「未実施」と書きます。空欄は「実施したが記録し忘れた」と区別がつきません。

| 日付 | 項目 | OS | OpenSSH | 結果 | 備考 |
|---|---|---|---|---|---|
| 未記録 | M1 | 未記録 | 未記録 | 未実施 | 検証用の接続先が必要 |
| 未記録 | M2 | 未記録 | 未記録 | 未実施 | 削除してよいリモートアカウントが必要 |
| 未記録 | M3 | 未記録 | 未記録 | 未実施 | 本番`~/.ssh`の退避が必要 |
| 未記録 | M4 | 未記録 | 未記録 | 未実施 | 本番`~/.ssh`の退避が必要 |
| 未記録 | M5 | 未記録 | 未記録 | 未実施 | 本番`~/.ssh`のコピーが必要 |
| 未記録 | M6 | 未記録 | 未記録 | 未実施 | Android実機とadbが必要 |
| 未記録 | M7 | 未記録 | 未記録 | 未実施 | 削除してよい実ホストのdirectoryが必要 |
| 未記録 | M8 | 未記録 | 未記録 | 未実施 | 複数paneで接続できる検証用ホストが必要 |
| 未記録 | M9 | 未記録 | 未記録 | 未実施 | 複数paneで接続できる検証用ホストが必要 |
| 未記録 | M10 | 未記録 | 未記録 | 未実施 | 長い出力とSFTP可能な検証用ホストが必要 |
| 未記録 | M11 | 未記録 | 対象外 | 未実施 | Includeを含むconfigと保存済みの接続が必要 |
| 未記録 | M12 | 未記録 | 対象外 | 未実施 | 検証用Serial deviceとTelnet serverが必要 |
| 未記録 | M13 | 未記録 | 対象外 | 未実施 | 削除してよい専用S3互換bucket／prefixが必要 |
| 未記録 | M14 | 未記録 | 未記録 | 未実施 | Dockerと、方式ごとの使い捨ての検証用VPNサーバーが必要 |

## AndroidエミュレータでWebViewを調査する

実機がなくても、エミュレータのWebViewをChrome DevToolsで調査できます。
対象要素、発生したイベント、キャンセルされたイベント、計算後のスタイルを確認できます。
`pointer-events`と`contextmenu`の問題もこの方法で特定しました。

```sh
A=~/Library/Android/sdk
$A/emulator/emulator -avd Medium_Phone_API_36.1 -no-snapshot-load &
$A/platform-tools/adb wait-for-device

make android-bind ANDROID_VERSION=0.33.2-mobile.1-dev
cd android && ./gradlew clean assembleDebug -PsshcVersionName=0.33.2-mobile.1 && cd ..
$A/platform-tools/adb install -r android/app/build/outputs/apk/debug/app-debug.apk
$A/platform-tools/adb shell am start -n com.github.aida0710.sshc.dev/com.github.aida0710.sshc.MainActivity
```

画面の取得には`adb exec-out screencap -p > shot.png`、操作には
`adb shell input tap X Y`と`adb shell input swipe X1 Y1 X2 Y2 <ミリ秒>`。
同じ座標を始点と終点に指定した900 msのswipeは長押しとして扱われます。

内部状態を調査するには、debuggableビルドが開くDevToolsソケットへ接続します。

```sh
PID=$($A/platform-tools/adb shell cat /proc/net/unix | grep -o "webview_devtools_remote_[0-9]*" | head -1)
$A/platform-tools/adb forward tcp:9222 localabstract:$PID
curl -s http://127.0.0.1:9222/json      # page の webSocketDebuggerUrl が出る
```

CDPの`Runtime.evaluate`を使用すると、ページ内で任意のJavaScriptを実行できます。
Node 22はWebSocketを内蔵しているため追加依存は不要です。Playwrightの
`connectOverCDP`は、browser context管理を持たないAndroid WebViewには接続できません。

デバイスの座標とCSSの座標は次で対応が取れる。倍率はデバイスごとに違うので、
決め打ちにせず毎回測ること。

```js
document.addEventListener("touchstart", (e) => {
  console.log(e.touches[0].clientX, e.touches[0].clientY);
}, true);
```

リリースビルドではDevToolsを有効にしません。`MainActivity`は
`FLAG_DEBUGGABLE`を確認してから有効にします。DevToolsが有効な場合、同じデバイスから画面の内容とsession cookieを読み取れるためです。
