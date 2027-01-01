# エンジンを常駐させる

`sshc open --no-browser`は、sshcエンジンが停止中なら起動し（Linuxで`sshc service install`のサービスを登録している場合はサービスを、それ以外はバックグラウンドで）、準備ができると一度限りのUI URLを表示します。ターミナルを閉じても動き続けます。停止するには`sshc stop`を実行してください。このターミナルで動かす場合は`sshc engine`を使います。

マスターパスワードをunitファイル、環境変数、コマンドライン引数へ保存しないでください。エンジンの起動後、別のターミナルからVaultのロックを解除します。パスワードなしのVaultは、エンジンの起動時に自動でロックを解除するため、この操作は不要です。

```sh
sshc open --no-browser            # バックグラウンドで起動し、URLを表示
sshc vault unlock                 # パスワード付きVaultのロックを解除
sshc ssh <接続先>                 # 保存済みの認証情報を利用して接続
sshc ssh <接続先> --non-interactive -- <コマンド...>
                                  # ターミナルを開かずにコマンドを実行
```

## 画面なし環境で同期する

同期のownerは常駐中のengineです。先にengineを起動し、別の対話型のターミナルでvaultのロックを解除します。`sshc sync`を含むすべての同期コマンドは、engine停止中、vault未作成、vaultロック中をそれぞれ拒否して復旧コマンドを表示します。

```sh
sshc vault unlock
sshc sync setup
sshc sync
sshc sync push
sshc sync pull
sshc sync now
sshc sync auto on
```

`sshc sync setup`はstdinとprompt出力の両方に対話型のターミナルを要求します。object storageのaccess key ID、secret access key、既存のsync keyはno-echoで読み取り、argv、環境変数、設定ファイルから渡すoptionはありません。空の同期先で生成されたsync keyは同じターミナルへ一度だけ表示されるため、別のマシンでの復元に備えて安全に保管してください。systemdのunitや`tmux send-keys`に認証情報を書かないでください。

通常の`push`はengineが作ったdraftを条件付きで保存し、remoteが変われば失敗します。`push --force`も確認時のexact remote ETagだけを対象とし、競合時に自動再試行しません。通常の`pull`はconflictまたはremovalが一件でもあればpreviewだけで止まり、`pull --force`はそのexact previewをremote authoritativeとして適用します。preview後にETag／revisionが変わればforceでも拒否されます。

`push`と`pull`は、転送量の要約に続けて、動かしたファイルを1行ずつ`added`／`modified`／`removed`の区分付きで表示します。通常の`pull`がconflictまたはremovalで止まった場合は、適用しなかったpreviewを同じ形でstderrへ表示します。

`sync now`は、conflict、removal、リモートの変更か削除で何も同期せずに止まったとき、終了コード1で終了します。`--json`の`kind`は`sync_blocked_conflicts`、`sync_blocked_removals`、`sync_blocked_remote_moved`、`sync_blocked_remote_deleted`のどれかで、再試行しても同じ所で止まります。同期を設定していないときの`kind`は`sync_not_configured`です。

mutationの送信後に通信が切れたり、成功応答を最後まで読めなかったりした場合、CLIは`outcome_unknown`を返します。このfailureは再試行不可です。同じ操作を直ちに繰り返さず、`sshc sync`とobject storageの状態を確認してから復旧してください。

自動処理で結果を読む場合は、対応する操作へ`--json`を付けます。stdoutには一つのJSON objectだけが出ます。`setup`はシークレットの入力を伴うためJSON modeを持ちません。

```sh
sshc sync --json
sshc sync push --json
sshc sync pull --force --json
sshc sync now --json
sshc sync auto off --json
```

接続設定だけを調べる`sshc info <alias> [--json]`はengineを必要としません。実接続と同じ`Include`／`Match`／`ProxyJump`解決を使いますが、保存済みの認証情報、`SetEnv`の値、`ProxyCommand`の本文は表示しません。

## VPNルート

VPNプロファイルを付けた接続だけを専用のVPNへ通す。プロファイルは接続先を持たず、接続先は付けた接続のHostNameとPortである。Dockerが動いているマシンでだけ使える。

```sh
sshc vpn add tundra
sshc vpn edit tundra
sshc vpn bind lab tundra
sshc vpn up tundra --json
sshc ssh lab
sshc vpn logs tundra --json
sshc vpn down tundra
```

`add`と`edit`は対話型のターミナルを要求する。`edit`は保存済みの値を初期値にし、空欄のシークレットは保存済みの値のまま残す。秘密鍵、VPNのパスワード、IPsecの事前共有鍵、OpenConnectのパスワードと二要素認証のTOTPのシークレットはno-echoで読み、argv、環境変数、設定ファイルから渡すoptionを持たない。engineがVaultへ保存し、応答にも`--json`にもシークレットは現れない。

`vpn --json`は、ルートごとに`running`、`relaySocket`、`connections`に加えて、用意している最中は`phase`（`image`／`container`／`tunnel`／`approval`）、ルートがあるときは`tunnel`（インターフェース・アドレス・開始時刻）を返す。使えないマシンでは`available`がfalseになり、`unavailable`（`vpn_docker_missing`／`vpn_docker_not_running`）とdockerの生の文の`detail`を返す。`vpn logs <名前> --json`は、engineがルートを用意した記録とコンテナの直近の出力を`lines`として返す。保存済みのシークレットは`[REDACTED]`に置き換わる。

プロファイルを付けた接続はTerminal、SFTP、`sshc ssh <接続先>`のいずれからでも同じルートを通る。ルートを作れないマシンでは、素の回線へ切り替えずに拒否する。ホストの`ssh`・`scp`・`git`から使う場合は、プロファイルを付けずに`ProxyCommand sshc vpn proxy tundra %h %p`を書く（`%h %p`は必須）。

`relaySocket`へ接続するクライアントは、1行目に接続先（`host:port\n`）を送り、engineが返す1行のJSON（`{}`なら接続できた、`{"code":…,"reason":…}`なら理由）を読む。そのあとは両方向とも、バイト列をフレームに区切って送る。フレームは長さ（4バイト、ビッグエンディアン、64KiBまで）とその長さの中身で、長さ0のフレームは送り終えたことを知らせる。WindowsのAF_UNIXでは、ソケットの`shutdown`（CloseWrite）が読みかけの相手に届かないことがあるので、送り終えたことはフレームで知らせる。

## systemd（ユーザーサービス）

起動中のsshcエンジンがあれば、`sshc service install`が停止してから登録します。開いているターミナルと転送は終了します。engine lockを保持したままではsystemd側のengineを起動できないためです。

```sh
sshc service install
sshc service status
sshc vault unlock
```

`install`は作成するunitと実行ファイルを表示して確認を求めます。自動化で確認を省略するときは`sshc service install --yes`を使用します。

`sshc service install`は`~/.config/systemd/user/sshc.service`を0600で原子的に作成し、`systemctl --user`で有効化して起動します。unitはforegroundの`sshc engine`を`Type=simple`で実行し、`Restart=on-failure`、`SuccessExitStatus=130`、`KillMode=process`、`OOMPolicy=continue`を設定します。`KillMode=process`、`FileDescriptorStoreMax=512`、`NotifyAccess=main`、`Environment=SSHC_KEEP_SHELLS=1`は、sshcエンジンを起動し直しても、ローカルのシェルを残すための設定です。停止するときは、残ったセッションの子プロセスをsshcエンジンが終了させます。`OOMPolicy=continue`は、ターミナルの中のプログラムがメモリ不足で強制終了されたときに、sshcエンジンとほかのターミナルを残します。commandはsystemdのMain PIDとsshc handoffのPIDを照合し、status APIが応答してから成功を返します。

登録できるのは、実行中ファイルの所有元を確認できたHomebrew版またはreceipt対応`install.sh`版だけです。Homebrew版はCellar内のversion付き実体ではなく、更新後も同じ場所を指すformulaの`opt/sshc/bin/sshc`を登録します。手動copy、`make install`、source buildは推測で登録しません。

同名unitがすでに存在し、sshcの管理markerがない場合は上書きも削除もしません。手作業で作成したunitから移行する場合は、ユーザー自身で停止して退避します。

```sh
systemctl --user disable --now sshc
mv ~/.config/systemd/user/sshc.service ~/.config/systemd/user/sshc.service.manual
systemctl --user daemon-reload
sshc service install
```

`sshc service disable`はsshc管理下のunitだけを停止、無効化、削除します。unit変更はuser単位のlockで直列化し、停止後にも内容が変わっていないことを確認してから削除します。`sshc update`は管理unitの実行パスが更新対象と完全に一致し、activeの場合だけ`try-restart`します。パスワードを設定したVaultは再起動でロックされるため、別の対話型のターミナルから`sshc vault unlock`を再実行してください。パスワードなしのVaultは、エンジンの起動時に自動でロックを解除します。停止中のunitをupdateが起動することはありません。binary更新後の再起動だけに失敗した場合は、`sshc service install`を再実行して復旧できます。管理unitが以前のsshcの書いた内容のままなら、`sshc update`と`sshc restart`が今の形に書き直します。activeなら書き直したunitで起動し直し、停止中なら書き直すだけです。

`disable`も削除対象を表示して確認を求めます。対話型のターミナルのない自動化では`sshc service disable --yes`を使用してください。

SSH loginを切断した後もuser managerを動作させる必要がある場合は、管理者にlingerの有効化を依頼するか、権限があれば次を実行します。

```sh
loginctl enable-linger "$USER"
```

## launchd（macOSユーザーエージェント）

起動中のsshcエンジンがあれば、`sshc service install`が停止してから登録します。開いているターミナルと転送は終了します。

```sh
sshc service install
sshc service status
sshc vault unlock
```

`sshc service install`は`~/Library/LaunchAgents/io.github.aida0710.sshc.plist`を0600で原子的に作成し、現在のGUIユーザードメインへ`launchctl bootstrap`で登録します。launchdのPID、sshc handoffのPID、status APIが一致してから成功を返します。再登録時は既存のsshc管理エージェントを`bootout`し、そのsshcエンジンが終了してから新しい定義を読み込みます。plistは`KeepAlive`の`SuccessfulExit`を`false`に設定し、systemdの`Restart=on-failure`と同じく、`sshc engine`が0以外で終了した場合だけ再起動します。`sshc engine --replace`による置き換えやSIGTERMで0で終了した場合は再起動しないため、エージェントに戻すには`sshc service install`を再実行します。

plistは`sshc engine --background`を起動します。launchdは、行き先を書いていないエージェントの出力を捨てるためです。sshcエンジンは同じプロセスのまま、出力を`~/.ssh/sshc/logs/engine.log`へ書きます。

同名plistにsshcの管理markerがない場合は上書きも削除もしません。`sshc service disable`はsshcが作成したplistだけを`bootout`して削除します。`sshc update`は登録内容が更新対象の実行パスと完全に一致し、エージェントがactiveの場合だけ`launchctl kickstart -k`で再起動します。plistが以前のsshcの書いた内容（無条件の`KeepAlive`など）のままなら、`sshc update`と`sshc restart`が今の形に書き直します。activeなら書き直したplistで起動し直し、停止中なら書き直すだけです。`sshc service status`と`sshc service restart`は、`sshc service install`の再実行を案内します。

## tmux

```sh
tmux new-session -d -s sshc 'sshc engine'
tmux new-window -t sshc 'sshc vault unlock; exec $SHELL'
```

`sshc vault unlock`は対話型のターミナルを必要とします。`tmux send-keys`でパスワードを送信すると履歴やログに残る可能性があるため、使用しないでください。

## Docker

```dockerfile
FROM debian:stable-slim
COPY sshc /usr/local/bin/sshc
RUN install -d -o 1000 -g 1000 /home/sshc
USER 1000:1000
ENV HOME=/home/sshc
ENTRYPOINT ["sshc", "engine"]
```

```sh
docker run -d --name sshc -v sshc-home:/home/sshc sshc
docker exec -it sshc sshc vault unlock
docker exec -it sshc sshc ssh <接続先>
```

vaultのロック解除には対話型のターミナルが必要なので、`docker exec`に`-it`を指定します。マスターパスワードを`docker run -e`で渡す機能はありません。

エンジンはコンテナ内のループバックアドレスで待ち受けます。ホスト側の`sshc`からこのエンジンへ接続することはできないため、UIを使わない運用では接続コマンドも`docker exec`で実行します。

## Windows（PowerShell）

```powershell
sshc engine
```

別のPowerShellからvaultのロックを解除します。

```powershell
sshc vault unlock
```

タスクスケジューラへ登録する場合は、対話的なログオン時に通常のユーザー権限で実行してください。エンジンは実行ユーザーの`~/.ssh`を使用するため、別のユーザーやSYSTEMとして起動すると異なるSSH設定を参照します。

ログオン時に起動するには、PowerShellのインストーラーで導入し、動作中のsshcエンジンを停止してから登録します。

```powershell
sshc stop
sshc service install
sshc service status
# 稼働中のタスクを再起動する
sshc service restart
# sshcエンジンを停止して登録を削除する
sshc service disable
```

タスクスケジューラのルートへ`sshc Startup Task-<ユーザーのSID>`という名前で登録します。ルートのフォルダはマシンで1つなので、OneDriveなどユーザーごとに入るソフトと同じく、名前の末尾にSIDを付けてユーザーごとに分けます。現在のユーザーのSIDを指定し、ログオン時に`InteractiveToken`・`LeastPrivilege`で`sshc.exe engine --background`を起動します。管理者権限は不要です。sshcエンジンは`FreeConsole`でコンソールを手放すため、窓が閉じても動作を続けます。ログは`%USERPROFILE%\.ssh\sshc\logs\engine.log`へ追記します。Vaultはブラウザや別のターミナルから解除できます。

`restart`と`disable`はsshcエンジンに正常終了を要求し、終了を待ちます。同名の手作りのタスクは変更しません。`install.ps1`の導入記録とexeのSHA-256が一致しない場合は登録を拒否します。導入記録を確認できる場合は、Windowsでも`sshc update`とWeb画面から更新できます。更新前に動いていたエンジンは、更新後に起動し直します。

## 終了コード

| 終了条件 | 終了コード | 意味 |
| --- | --- | --- |
| Ctrl+C / SIGINT | 130 | ユーザーが停止した |
| SIGTERM | 0 | プロセス管理ツールが停止した |
| エンジンロックの取得失敗 | 1 | 同じユーザーのエンジンが既に動作している |

Ctrl+Cの終了コード130を正常終了として扱うよう、プロセス管理ツールを設定してください。systemdでは上の`SuccessExitStatus=130`が該当します。

SIGINTとSIGTERMの終了動作は`integration/signals_unix_test.go`、WindowsのCtrl+Breakは`integration/signals_windows_test.go`で実プロセスに対して検証しています。

## Vaultの自動ロック

常駐モードでは、パスワードを設定したVaultは既定で、最後に画面を操作するかVault内のシークレットを読み書きしてから12時間後に自動でロックされます。Settingsで1〜999分／時間に変更するか、自動ロックを無効にできます。自動ロックを無効にすると、手動でロックするかエンジンを再起動するまで導出済みの鍵がメモリに残ります。パスワードなしのVaultは自動ではロックされず、エンジンの起動時に自動でロックを解除します。ロック後もエンジンは動作を続けますが、保存済みのパスワードや鍵パスフレーズを必要とする操作は、`sshc vault unlock`を実行するまで利用できません。
