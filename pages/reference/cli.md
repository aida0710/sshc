---
title: CLI
description: sshc CLIの主なコマンドと、自動化で使うときの注意点。
---

# CLI

利用できるオプションはバージョンによって異なります。インストール済みの`sshc help`で全体の一覧を、`sshc <command...> --help`または`sshc help <command...>`で各コマンドの正確な引数を確認できます。例: `sshc sync push --help`、`sshc help terminal send`

値を取るオプションは、`--jobs 4`と`--jobs=4`のどちらの形でも指定できます。`-j`のような短い名前は`-j 4`の形だけです。同じオプションを2回指定するとエラーになります。

SSH接続、SFTP転送、同期、Terminal操作の各コマンドは、起動中のsshcエンジンを通して、OpenSSH設定、Vault、セッションを使います。`sshc info`や`sshc completion`など、情報をローカルで読み取るだけのコマンドはsshcエンジンを必要としません。自動化では、人向けの表示文を解析せず、対応するコマンドの`--json`を利用できます。

CodexなどのAIエージェントからも直接実行できます。非対話SSHは、Vaultのロックを解除し、接続ルートにあるすべてのホスト鍵と必要な認証情報を保存してから実行してください。サーバーがOTPの入力を明示的に求めるプロンプトには、接続先に割り当てたTOTPを自動入力します。未登録のホスト鍵や未保存の認証情報など、ユーザーの入力や判断が必要な接続は実行できません。条件を満たす場合はsshcが認証するため、AIエージェントへ認証情報そのものを渡す必要はありません。

## `--json`の出力

`--json`を付けたコマンドは、成功しても失敗しても、標準出力へ次の形のJSONを1つだけ出力します。

```json
{"schemaVersion":1,"success":true,"result":{}}
{"schemaVersion":1,"success":false,"failure":{"kind":"engine_not_running","retryable":true}}
```

`success`が`true`なら`result`にコマンドの結果が入ります。`false`なら`failure`に失敗の種類（`kind`）と、時間をおいて再実行すれば成功する見込みがあるか（`retryable`）が入り、終了コードは0以外になります。人向けの表示文は解析せず、`success`と`kind`で判断してください。Serial／Telnetの非対話の自動処理（`--non-interactive`）の結果だけは、送受信の記録を含む独自の形式で出力します。

引数を解釈できずにコマンドを開始できない場合（必要な引数が無い、値の形式が正しくない、同じオプションを2回指定したなど）は、`--json`を付けていてもJSONを表示しません。理由と使い方を標準エラー出力へ表示し、終了コード2で終了します。このとき標準出力は空なので、JSONとして解析する前に終了コードを確認してください。

## エンジンとVault

```sh
sshc engine
sshc engine --port 60001
sshc engine --replace
sshc engine --background
sshc
sshc open
sshc open --no-browser
sshc open <alias>
sshc stop
sshc restart
sshc status --json
sshc logs
sshc logs -n 500
sshc version
sshc vault status
sshc vault create
sshc vault unlock
sshc vault lock
sshc vault change-password
sshc service install
sshc service status
sshc service restart
sshc service disable
sshc update
```

引数なしの`sshc`と`sshc open`は、sshcエンジンが停止中なら起動します。Linuxで`sshc service install`のサービスを登録している場合はサービスを起動し、それ以外はバックグラウンドで起動します。準備ができてから、一度限りのURLを表示してブラウザで開きます。`sshc open --no-browser`も必要なら起動しますが、URLの表示だけで終了します。画面のないマシンやSSH経由で使う場合に指定してください。URLの有効期限は10分です。期限が切れたら`sshc open`をもう一度実行してください。

`sshc open <alias>`は、SSHの接続先で動作しているsshcエンジンを、クライアント（`sshc open`を実行した、画面を表示している側のマシン）のブラウザで開きます。クライアントのsshcエンジンが接続先へSSHで接続し、接続先の`sshc open --no-browser`が表示した一度限りのURLを受け取ります。そのURLを、クライアントの`127.0.0.1`で待ち受ける中継のポートに置き換えて表示し、ブラウザで開きます。接続先のターミナルとワークスペースは接続先のsshcエンジンが保持するので、ブラウザを閉じても接続先で動作し続けます。

- 中継のポートは接続先ごとに保存して、次回も同じポートを使用します。ブラウザに保存される設定がポートごとに分かれるためです。
- 中継はクライアントのsshcエンジンが停止するまで継続します。停止したあとや、接続先のsshcエンジンが再起動したあとは、もう一度`sshc open <alias>`を実行してください。
- SSH接続は、確認を表示せずに行います。初めての接続先は、先に`sshc ssh <alias>`でホスト鍵を確認してください。パスフレーズやパスワードが必要な接続先は、あらかじめConnectionsで保存してください。
- 接続できるまで待ちます。VPNルートの起動やスマートフォンでの承認に時間がかかる接続先でも、途中で打ち切りません。中止するにはCtrl+Cを押してください。
- 接続先のSSHサーバーが、接続先の`127.0.0.1`へのTCP転送を許可している必要があります（`sshd_config`の`AllowTcpForwarding`が`yes`か`local`）。許可されていなければ、URLを表示する前にその旨を表示して終了します。
- 接続先には、先にsshcをインストールしておく必要があります。`PATH`のほか、`~/.local/bin`、`/home/linuxbrew/.linuxbrew/bin`、`/opt/homebrew/bin`、`/usr/local/bin`から探します。接続先はmacOSかLinuxに限ります。
- どちらのマシンでも、待ち受けは`127.0.0.1`だけです。Linuxでは、クライアントの別のOSユーザーからの接続は中継しません。
- クライアントのsshcの画面と接続先の画面は、同じブラウザで同時に開けます。

`sshc stop`は、起動中のsshcエンジンへ停止を要求し、終了するまで待ちます。開いているターミナルや転送も終了します。停止中なら終了コード0で終了します。Linux・macOS・Windowsでログイン時の自動起動を有効にしている場合は、次のログインで再び起動します。停止したままにするには`sshc service disable`を実行してください。

`sshc restart`は、sshcエンジンを再起動します。`sshc service install`で登録したサービスがあればサービスで、なければバックグラウンドで起動します。開いているターミナルや転送は終了するため、実行前に確認します。Linuxのサービスで動いている場合、[ローカルのシェルは残ります](/guide/install#再起動してもローカルのシェルを残す)。確認を省略するには`--yes`を付けます。

`sshc restart`、`sshc update`、`sshc service install`・`restart`・`disable`の確認には、sshcエンジンが停止すると終了するターミナルの一覧を表示します。作業中のプログラムや、回答を待っているプログラムがあるターミナルを先頭に並べます。再起動しても残るローカルのシェルは一覧に含めず、件数を表示します。sshcエンジンの停止中と、Vaultのロック中は一覧を表示しません。

| sshcエンジンの状態 | `sshc restart`の動作 |
|---|---|
| サービスで稼働中 | サービスを再起動します |
| サービスを登録済みで、サービスの外で稼働中または停止中 | 稼働中のsshcエンジンを停止し、サービスを起動します |
| サービスを未登録 | 稼働中のsshcエンジンを停止し、バックグラウンドで起動します |

以前のバージョンのsshcが作成した、この導入を指す定義は、現在の形式に更新してから起動します。管理外のサービスと、別の実行ファイルを指すサービスは拒否し、終了コード1で終了します。

バックグラウンド起動のログは`~/.ssh/sshc/logs/engine.log`（Windowsは`%USERPROFILE%\.ssh\sshc\logs\engine.log`）へ追記します。起動前に5MiBを超えていた場合は`engine.log.1`へ移動し、以前の`.1`を置き換えます。フォルダとファイルは本人だけが読み取れる権限で作成し、暗号化同期から除外します。準備ができる前に終了した場合は、終了コードとログの末尾20行を表示します。

Linuxで`sshc service install`を使っている場合、ログはsystemdのjournalに入ります。

`sshc logs`は、ログの最後の100行を古い順に表示します。行数は`-n <行数>`（`--lines`、1〜100000）で変更できます。sshcエンジンの停止中や、起動に失敗しているときも使えます。sshcエンジンの動かし方に合ったログを選び、読み取り元を標準エラー出力に表示します。

- Linuxのサービスを登録している場合は、journalから、sshcエンジンが書いた行と、サービスの起動・停止・失敗についてsystemdが書いた行を表示します。ターミナルの中のプログラムがjournalに書いた行は含みません。
- サービスの外で稼働中の場合と、そのほかの場合は、`engine.log`を表示します。行数が足りなければ`engine.log.1`の末尾も表示します。
- `sshc engine`をターミナルで直接実行した場合、ログはそのターミナルにだけ表示するため、`sshc logs`では表示できません。

ログには、ターミナルを開いた・接続した・接続が切れた・終了した時刻と、sshcエンジンが停止した理由を記録します。終了の行の`endedBy`は、自分で終了した（`itself`）、ユーザーが閉じた（`user`）、sshcエンジンの停止で終了した（`engine stop`）のどれかです。再起動でローカルのシェルを残したときは、`terminal handed over`（渡した）と`terminal adopted`（引き継いだ）を記録します。強制終了されたターミナルには`signal=killed`が付きます。ターミナルの名前、作業フォルダ、入出力は記録しません。

- `sshc engine`はフォアグラウンドで動作します。
- `--background`はサービスやバックグラウンド起動から使うオプションです。標準出力・標準エラーとログを上記のファイルへ追記します。Windowsではコンソールから切り離します。
- `sshc engine --port <n>`（1024〜65535）は待ち受けポートを固定します。
- `sshc version`（`-v`、`--version`）はこのバイナリのバージョンを表示します。
- `sshc vault status`は`sshc status`と同じ表にVaultの状態を含めて表示します。
- `sshc status`は、表のあとに次の2つを標準エラー出力へ表示します。sshcエンジンのバージョンがこの`sshc`と異なるとき（更新のあとも古いsshcエンジンが動作している）と、Linux・macOSでサービスを登録しているのにsshcエンジンがサービスの外で動作しているときです。どちらも`sshc restart`で解消します。`--json`には表示しません。

Vaultのマスターパスワードなどを対話入力すると、入力した値の代わりに`*`を表示します。入力値がTerminalのスクロールバックへ平文で残ることはありません。

`sshc service`はLinuxではsystemdユーザーサービス、macOSではlaunchdユーザーエージェント、Windowsではログオン時のタスクを管理します。

| サブコマンド | 動作 |
|---|---|
| `install` | Homebrew、`install.sh`、Windowsの`install.ps1`で導入された安定パスを登録する |
| `restart` | この導入と定義が一致する稼働中のサービスを再起動する |
| `disable` | sshcが作成した定義だけを削除する |

`install`、`restart`、`disable`、`update`は変更内容を表示してから確認を求めます。自動化で確認を省略する場合だけ`-y`または`--yes`を付けてください。

`sshc service restart`は、停止中・未登録・管理外・古い定義・別の実行ファイルを指すサービスを拒否し、終了コード1で終了します。接続中のセッションと転送は再起動で終了します。Linuxでは、ローカルのシェルは残ります。再起動後のsshcエンジンの起動情報と応答を照合してから成功と表示します。Windowsでは、起動情報のPIDの実行ファイルが登録先と一致することも確認します。詳しい対処は[インストール](/guide/install)を参照してください。

`sshc vault change-password`は、現在のパスワードを入力してEnterを押すと、検証後に新しいパスワードの入力を求めます。パスワードなしのVaultでは、現在のパスワードの入力は不要です。新しいパスワードと確認を両方空欄にすると、パスワード保護を解除できます。変更すると、サインインしているブラウザをすべてサインアウトさせます。パスワードなしのVaultでは、`sshc vault lock`を実行してもロックされません。ロックを使う場合はマスターパスワードを設定してください。CLI更新後はsshcエンジンも再起動して変更を反映してください。

## OTP

```sh
sshc otp list [--json]
sshc otp <name>
sshc otp show <name> --json
sshc otp add <name>
sshc otp edit <name>
sshc otp remove <name> [-y|--yes]
```

`list`は保存名と割り当て先だけを表示します。`sshc otp <name>`または`show`は、時刻の境界付近でも確認できるよう、1つ前・現在・1つ後のコードと現在コードの残り秒数を表示します。セットアップキーはsshcエンジン内に保持され、表示結果やJSONには含めません。

`add`と`edit`は対話ターミナルでBase32セットアップキーまたは`otpauth://` URIを受け取り、入力中は値の代わりに`*`を表示します。使用中のTOTPは、先にConnectionsで割り当てを解除しない限り`remove`できません。

## SSH

```sh
sshc ssh
sshc ssh --list
sshc ssh <alias>
sshc ssh <alias> --non-interactive -- <command...>
sshc info <alias> --json
```

Homebrew版ではbash、zsh、fishの補完が一緒に導入されます。その他の導入方法では、利用中のシェルに合わせて次のいずれかをシェルの初期化ファイルへ追加してください。

- サブコマンド、オプション、列挙値に加え、`sshc ssh`、`sshc info`、`sshc terminal create ssh`、`sshc sftp`、`sshc vpn bind`／`unbind`では接続先も補完します。
- 接続先候補は、Tabを押した時点の`~/.ssh/config`と到達可能な`Include`から取得されます。
- シェル展開やコマンド連結につながるメタ文字、空白、先頭の`-`などを含む接続名は、`sshc ssh --list`と補完候補から除外し、理由を標準エラー出力へ表示します。

コマンドの解釈、個別ヘルプ、bash／zsh／fishの補完は、同じコマンド定義から作成されています。補完に表示される名前や選択肢は、そのバージョンの`sshc help`と一致します。

```sh
# bash
source <(sshc completion bash)

# zsh
source <(sshc completion zsh)

# fish
sshc completion fish | source
```

Linuxでは、システムのBash補完がHomebrewの補完フォルダを検索しない場合があります。ファイル名しか表示されないときは、現在のシェルで`source <(sshc completion bash)`を実行してください。同じ行を`~/.bashrc`に追加すれば、新しいシェルでも現在のコマンド定義を読み込みます。更新後も古い候補が残る場合は、現在のシェルでも再読み込みしてください。

`sshc info`では、sshcエンジンを起動せずに、実際の接続時と同じ規則で`Include`、`Match`、`ProxyJump`、文字コード、使用するVPNルートを読み込み、最終的に使われる値を確認できます。保存済みの認証情報、`SetEnv`の値、`ProxyCommand`の本文は表示されません。

保存済みのホスト鍵が変わっていた場合、`sshc ssh`は接続せずに、保存済みの鍵と今回の鍵のフィンガープリントを表示し、保存済みの鍵を`~/.ssh/known_hosts`から削除して再接続するかを確認します。`yes`と入力したときだけ削除します。サーバーの再構築など、変更された理由が分かっているときだけ`yes`と入力してください。詳しくは[セキュリティ](/reference/security)を参照してください。

非対話コマンドは次の形式です。

```sh
sshc ssh bastion --non-interactive -- uname -a
```

標準入力はリモートのコマンドへ渡します。スクリプトのファイルを実行する場合は、`sshc ssh bastion --non-interactive -- sh < script.sh`と指定します。

`--non-interactive`を付けない`sshc ssh <alias>`は、ターミナルからの入力だけを受け付けます。パイプやファイルを標準入力に渡すと（`echo uptime | sshc ssh bastion`など）、接続せずに終了します。

### 終了コード

`sshc ssh <alias>`と、`sshc ssh`の選択画面から開始した対話接続は、次の終了コードで終了します。

- 接続したあとは、リモートのシェルの終了コード
- 引数が正しくない場合と、標準入力がターミナルでない場合は2
- sshcエンジンに接続できない、Vaultのロックが解除されていない、sshcエンジンに拒否された、SSH設定を読み込めないなど、SSH接続の開始前に失敗した場合は1
- SSH接続（VPNルート、名前解決、TCP接続、ハンドシェイク、認証）に失敗した場合は、OpenSSHの`ssh`と同じ255。接続中の入力待ち（ホスト鍵、パスワード）で`Ctrl+C`を押した場合も255
- sshcエンジンが動作しているか、Vaultのロックが解除されているかを確認している間や、選択画面で`Ctrl+C`を押した場合は130。接続したあとの`Ctrl+C`はリモートへ送信します
- SIGTERMかSIGHUP（ターミナルのウィンドウを閉じた場合など）で停止した場合は0。Windowsでは、ウィンドウを閉じたとき、サインアウトしたとき、シャットダウンしたときが該当します
- 選択画面で接続先を選択せずに閉じた場合は0

SIGTERMとSIGHUPで0を返す規則は、Serial／Telnetの対話接続と`sshc engine`も同じです。対話の接続をシグナルで停止するのは、ユーザーがターミナルを閉じたときや、プロセスを管理する側が停止したときなので、失敗として扱いません。

自動処理向けの実行は、シグナルで停止しても0を返しません。`sshc ssh --non-interactive`は、リモートのコマンドの終了コードを返します。引数が正しくない場合は2、接続できなかった場合はOpenSSHの`ssh`と同じ255です。シグナルを受けるとそのまま終了するので、シェルからは130（`Ctrl+C`）、143（SIGTERM）、129（SIGHUP）として扱われます。Serial／Telnetの自動処理は130を返します（[SerialとTelnet](/cli/serial-telnet)）。

## Sync

```sh
sshc sync setup
sshc sync --json
sshc sync push [--force] [--json]
sshc sync pull [--force] [--json]
sshc sync now [--json]
sshc sync auto on|off [--json]
```

`sshc sync push`と`sshc sync pull`は、転送量の要約に続けて、転送したファイルを1行ずつ`added`、`modified`、`removed`の区分付きで表示します。競合または削除があって通常の`pull`が停止した場合は、適用されなかった変更のプレビューを同じ形で標準エラー出力へ表示します。`--json`では、pullは`written`、`added`、`removed`、`conflicts`を、pushは`added`、`modified`、`removed`をパスの配列として返します。

`sshc sync setup`は、設定済みのエンドポイント、バケット、パス、リージョン、同期方向を既定値として表示します。同期方向は`both`、`push`、`pull`から選択します。

- Access Key IDは末尾5文字以外を伏せ字にして表示します。
- Secret Access Keyと同期の暗号化キー（CLIの表示は`Sync key`）は値を表示せず`configured`と示します。
- 再設定時にシークレットの入力欄を空のままEnterキーを押すと、sshcエンジンに保存済みの値を維持します。
- 新しい値の入力中は、平文の代わりに`*`を表示します。

## VPN

VPNプロファイルを設定した接続の通信だけを専用のVPN経由にします。プロファイルには接続先を含めず、設定した接続の`HostName`と`Port`を接続先として使用します。Dockerが動作しているマシンで利用できます。詳しくは[接続ごとのVPN](/features/vpn)を参照してください。

```sh
sshc vpn [--json]
sshc vpn add <名前>
sshc vpn edit <名前>
sshc vpn remove <名前> [-y|--yes]
sshc vpn rename <古い名前> <新しい名前> [--json]
sshc vpn up <名前> [--json]
sshc vpn down <名前> [--json]
sshc vpn logs <名前> [--json]
sshc vpn proxy <名前> <host> <port>
sshc vpn bind <alias> <名前> [--json]
sshc vpn unbind <alias> [--json]
```

`sshc vpn add`は新しいプロファイルを作成します。同じ名前のプロファイルがすでにある場合は何も変更せずにエラーになり、`sshc vpn edit`で編集するか、`sshc vpn rename`で名前を変更するよう案内します。

設定はターミナルで対話的に入力します。`HostName`をホスト名で指定した接続に使用する場合は、その名前解決に使うVPN内のDNSサーバーも入力します。方式ごとの入力は次のとおりです。

| 方式 | 入力するもの |
|---|---|
| WireGuard | 設定ファイル（`[Interface]`と`[Peer]`）のパス。DNSサーバーは設定ファイルの`DNS`を使う。`sshc vpn edit`では、空欄なら保存済みの設定ファイルをそのまま使う |
| OpenConnect | パスワードのあとに追加の認証を求めるサーバーのために、二要素認証の方法（`none`／`approve`／`totp`） |
| OpenVPN | 設定ファイル（.ovpn）のパスと、任意のユーザー名。読み込んだ時点で内容を確認し、使用できない指示があれば、該当する行番号と指示を表示して中止する |
| IKEv2/IPsec | 認証方式（`eap-mschapv2`／`psk`）と、サーバーの証明書を検証するCAの証明書のファイルの場所（空欄なら公的な認証局） |
| Tailscale | タグ（カンマ区切り）、サブネットのルートを使用するか（`yes`／`no`）、自分で運用しているコントロールサーバーのURL、認証キーまたはOAuthクライアントのシークレット。DNSサーバーは、空欄なら`100.100.100.100`になる |

シークレットの扱いは次のとおりです。

- 秘密鍵、VPNのパスワード、IPsecの事前共有鍵は入力時に表示せず、コマンド引数や環境変数からは受け取りません。保存先はVaultです。
- OpenVPNとWireGuardの設定ファイルは、鍵を含むため、全体をシークレットとしてVaultに保存します。
- `sshc vpn edit`は保存済みのシークレットを表示しません。空欄のまま入力すると、保存済みの値を使います。

`sshc vpn edit`は保存済みのプロファイルを編集します。各項目の初期値は保存済みの値です。空欄のシークレットは保存済みの値を維持し、任意の項目は`-`を入力すると削除できます。方式を変更した場合だけ、新しい方式のシークレットを入力します。

`sshc vpn`の一覧には、VPNが接続中であれば、トンネルのインターフェース名、トンネルのアドレス、接続開始時刻も表示されます。

`sshc vpn down`はルートを切断します。そのルートを使っている接続も切断され、Terminalでは自動再接続しません。

`sshc vpn remove`と`sshc vpn rename`にはVaultのロック解除が必要です。`sshc vpn rename`は、設定、シークレット、接続との関連付けをまとめて新しい名前へ移動します。接続中のルートはいったん切断しますが、新しい名前が使用できない場合は切断しません。

`sshc vpn logs`は、そのプロファイルについて、sshcエンジンがVPNルートを用意した記録と、コンテナの直近のログを表示します。保存済みのシークレットは`[REDACTED]`に置き換えます。接続できないときは、まずこのログを確認してください。

`sshc vpn proxy`は、標準入出力をそのルートへ中継します。sshcが動作しているマシンの`ssh`、`scp`、`git`からVPNルートを使うためのコマンドで、`~/.ssh/config`に次のように記述します。

```text
Host lab
  HostName 10.9.9.1
  ProxyCommand sshc vpn proxy tundra %h %p
```

接続先は`%h %p`で渡します。省略できません。接続先に到達できない場合は、通常のネットワークへ切り替えずに接続を中止し、原因を標準エラーに表示します。SSHのハンドシェイクと鍵は`ssh`側で扱い、sshcはデータを中継するだけです。

`bind`でプロファイルを設定した接続は、Terminal、SFTP、`sshc ssh <alias>`のいずれから開いても同じルートを使用します。ルートを用意できないときは、通常のネットワークへ切り替えずに接続を中止します。

`bind`と`unbind`でプロファイルを設定・解除・変更すると、その接続に割り当てた保存済みパスワード、ワンタイムパスワード、起動スニペットは停止中になります。Web UIの［Connections］で基本設定をもう一度保存し、［Snippets］で起動スニペットを割り当て直してください。`sshc vpn rename`で名前を変更した場合と、`sshc vpn edit`で編集した場合は、割り当てはそのまま使用できます。

## SFTP転送

起動中のsshcエンジンと、Web UIと同じOpenSSH設定、ホスト鍵の検証、Vaultの認証情報を使って転送します。リモートパスは`/var/log/app.log`のような絶対POSIXパスか、`~/`で始まるパスで指定します。`~/`は、SFTPサーバーのログイン先（通常はホームフォルダ）を基準にします。`~`は`'~/logs/app.log'`のように引用してください。引用しないと、シェルがローカルのホームフォルダに置き換えてからsshcに渡します。ローカルのパスでは、引用した`~`もローカルのホームフォルダとして解釈します。

```sh
sshc sftp get bastion /var/log/app.log ./app.log
sshc sftp put bastion ./release.tar.gz /tmp/release.tar.gz
sshc sftp get bastion /srv/data ./data --recursive
sshc sftp put bastion ./public /var/www/public --recursive
sshc sftp get bastion /srv/archive ./archive --recursive --jobs 4
sshc sftp get bastion /srv/archive ./archive --recursive --max-total-size 8192
sshc sftp settings
sshc sftp settings --split-size 73 --split-jobs 6 --chunk-size 41
sshc sftp get bastion /backup/disk.img ./disk.img --split-size 100 --split-jobs 4 --chunk-size 512
sshc sftp put bastion ./disk.img /backup/disk.img --split-size 100 --split-jobs 4 --chunk-size 512
```

`sshc sftp settings`は、WebとCLIが共通で使う分割転送を始めるサイズ、1ファイルの接続数、チャンクサイズを表示します。同じコマンドへ`--split-size`（16〜1024 MiB）、`--split-jobs`（1〜128）、`--chunk-size`（8〜4096 MiB）を付けると、指定した項目だけを既定値として保存します。`--json`では保存後の値を機械可読形式で取得できます。

`-j`または`--jobs`には、同時に転送するファイル数を1〜8で指定します。既定は1です。通常ファイルはアップロード、ダウンロードともに512 GiBまで転送できます。

`get`／`put`へ分割オプションを付けた場合は、保存済みの既定値をその実行だけ上書きします。初期値は100 MiB以上、1接続（分割しない）、32 MiBチャンクです。

- `--split-jobs 1`は分割しません。
- 並列にするには`--split-jobs`でその実行の接続数を指定するか、`sshc sftp settings --split-jobs`かWebの転送マネージャーで既定値を変更してください。
- `--split-jobs`は最大128まで指定できますが、実際の接続数は未転送チャンク数までです。
- ワンタイムコードで認証するホストは、指定に関わらず1接続で転送します。
- 複数ファイルを同時に分割転送すると合計接続数が増えるため、接続先と、sshcが動作しているマシンの上限に合わせて指定してください。

再帰ダウンロードは、選択したルート以下の深さ64段、ファイルとフォルダを合わせて10,000項目、合計1,024 MiBを既定の安全上限とします。上限に達した場合は何も転送せずに停止します。意図して大きなツリーを取得する場合だけ、`--max-depth`（最大256）、`--max-entries`（最大1,000,000）、`--max-total-size`（MiB単位、最大8 TiB）でその実行の上限を引き上げてください。これらは`get --recursive`専用です。

`put`と`get`の動作は次のとおりです。

- 転送したファイルに元の更新日時を設定します。
- シンボリックリンクはWinSCPやscpと同じくリンク先として転送し、フォルダへのリンクはその内容ごと送信します。
- リンク先が無いリンクと、ファイルでもフォルダでもないものは、その項目だけを`skip`として標準エラーへ表示してスキップし、結果の`skipped`に数えます。
- フォルダを`--recursive`で送信するときは必要なリモートフォルダを作成しますが、ファイル1つの`put`は送信先のフォルダが無ければ`remote_directory_missing`で停止します。
- 新しく作成されるファイルの権限はサーバーの既定（umask）に従い、上書きしたファイルは元の権限を維持します。
- 途中で失敗したときは、理由と、どのファイルで止まったかを標準エラー出力へ表示します。クライアント側のファイルを読み書きできなかったとき（空き容量の不足、権限など）の`kind`は`local_file_failed`です。転送中にファイルが変わったとき（`local_file_changed`、`remote_file_changed`）と、内容が途中までしか届かなかったとき（`download_incomplete`）は、もう一度実行してください。

対話ターミナルで`sshc sftp get`を実行すると、sshcエンジンがリモートファイルを準備している間の進捗を接続ごとに表示します。分割している場合は接続ごとの進捗バーになります。分割しない場合は進捗バーが1本です。表示するのは転送中のファイルだけで、完了したファイルの行は非表示になります。複数のファイルを転送するときは、先頭の1行に転送が完了したファイルの数を表示します。`--json`を付けた場合や出力先が対話ターミナルでない場合は進捗を表示しないため、機械処理向けの出力に進捗表示が混ざりません。

既定では既存ファイルを上書きしません。上書きする場合は`--overwrite`を付けると実行前にまとめて確認し、`--yes`を併用した場合だけ確認を省略します。既存ファイルを残す場合は`--skip-existing`、変更せず転送計画だけ確認する場合は`--dry-run`を利用できます。自動化では`--json`を付けると標準出力へ1つのJSON結果を表示し、進捗は標準エラー出力へ分離します。`Ctrl+C`で中断したアップロードでは、sshcがリモート側に作成した一時ファイルも削除します。

## Serial / Telnet

```sh
sshc serial
sshc serial /dev/ttyUSB0 --baud 9600
sshc telnet console.example:23
```

SerialとTelnetの対話接続は`Ctrl+]`で切断できます。Telnetは通信を暗号化せず、サーバーも認証しません。

## Terminal操作

起動中のsshcエンジンが管理するTerminalセッションを別のプロセスから確認、作成、操作できます。

```sh
sshc terminal list --json
sshc terminal create ssh bastion --json
sshc terminal create shell --json
sshc terminal create shell --workspace "sshc開発"
sshc terminal show <session-id> --json
sshc terminal read <session-id> --cursor 0 --limit 4096 --json
sshc terminal send <session-id> --text 'uptime' --json
sshc terminal send <session-id> --text 'partial input' --no-enter
sshc terminal press <session-id> Ctrl+C
sshc terminal press <session-id> ArrowDown ArrowDown Enter
sshc terminal wait <session-id> --for connected --timeout 30s --json
sshc terminal rename <session-id> deploy
sshc terminal rename <session-id> --auto
sshc terminal rename self deploy
sshc terminal close <session-id>
```

`<session-id>`は、ほかと重ならなければ先頭の8文字以上に省略できます。`self`は、コマンドを実行したセッションを指します。

- `self`を使えるのは、起動中のsshcエンジンが開いたローカルシェルの中です。シェルに渡す環境変数`SSHC_SESSION_ID`で見分けます。この変数を渡さない古いバージョンで開いたシェルでは、開き直すまで使用できません。
- tmuxとscreenの中では使用できません。別のセッションからつなぎ直すと、環境変数が前のセッションを指したままになるためです。
- どのセッションか分からないときは、何も変えずに`terminal_self_unknown`で終了します。

`create shell`はsshcエンジン側のローカルシェルを開きます。`send`は既定で末尾にEnter（CR）を付け、`--no-enter`で付けません。

`create`で開いたセッションは、既定で非表示の「エージェント」の[ワークスペース](/features/workspace)に入ります。LLMやスクリプトが開いた接続を、画面のサイドバーに表示しないためです。`--workspace`にワークスペースのIDか名前を指定すると、そのワークスペースに入れます。名前を変更していない「メイン」と「エージェント」は、画面に表示される名前（英語の画面ではMainとAgents）か、IDの`default`と`agents`で指定できます。`list`は、各セッションが入っているワークスペースのIDも表示します。

`read`では、保持しているスクロールバックと次回指定する読み取り位置を取得できます。指定した位置の出力がすでに破棄されている場合は、現在保持している先頭から返し、そのことを警告に含めます。`send`と`press`は、確認後にセッション内のプロセスが入れ替わっていた場合には何も送信しません。

`send --snippet`は、保存した[スニペット](/terminal/commands)を送信します。スニペットは、`sshc terminal snippets`で表示されるIDか名前で指定します。

```sh
sshc terminal snippets
sshc terminal send <session-id> --snippet deploy branch=main
```

- 変数の値は、`名前=値`の形で後ろに並べます。省略した変数には既定値を使用します。
- シークレットの変数があるスニペットは、値を省略できる場合を除いて送信できません。引数に書いた値は、同じマシンのほかのプロセスから見えるためです。画面から送信してください。
- 手順で構成されたスニペットは、接続の開始時だけに実行されるため、送信できません。

`press`は、キーを順番に押します。エディタやページャー、選択肢を表示しているプログラムのように、1行の入力ではなくキーを待つものに使います。

- 使用できるキーは、`Escape`、`Enter`、`Tab`、`Space`、`Backspace`、`Insert`、`Delete`、`Home`、`End`、`PageUp`、`PageDown`、`ArrowUp`、`ArrowDown`、`ArrowLeft`、`ArrowRight`、`F1`〜`F12`と、`y`や`1`のような1文字です。
- 前に`Ctrl+`、`Alt+`、`Shift+`を付けられます（`Ctrl+C`、`Shift+Tab`など）。
- 1回に64個まで指定できます。知らないキーが1つでもあれば、何も送信しません。

`rename`で設定した名前は固定され、プログラムが設定するタイトルでは変わりません。

- `--auto`を付けると固定を解除し、画面の［自動の名前に戻す］と同じく、プログラムが設定したタイトル、無ければ接続名またはシェル名を表示します。名前と`--auto`は同時に指定できません。
- `-`で始まる名前は、`sshc terminal rename <session-id> --json -- -dev`のように`--`の後ろに指定してください。`--`より後ろはオプションとして解釈しません。
- `--json`の結果では、`presentation.titlePinned`で名前が固定されているかを確認できます。

### セッションの移動、終了、再接続

画面でできる操作を、コマンドでも実行できます。

```sh
sshc terminal move self --workspace "sshc開発"
sshc terminal move <session-id> --before <session-id>
sshc terminal close <session-id> --allow-undo
sshc terminal undo-close <session-id>
sshc terminal reconnect <session-id>
sshc terminal stop-reconnect <session-id>
sshc terminal restore --list --json
sshc terminal restore
sshc terminal profiles
sshc terminal create shell --profile <id> --directory ~/src
sshc terminal create ssh user@host:2222
```

- `move`は、`--before`のセッションの前に、無ければワークスペースの末尾に入れます。`--workspace`を省略すると、`--before`のセッションがあるワークスペースに移します。
- `close`は、プロセスをすぐに終了します。`--allow-undo`を付けると、画面で閉じたときと同じく、設定の［元に戻せる時間］が経過するまで終了しません。その間は、`undo-close`で一覧に戻せます。
- `restore`は、前のsshcエンジンが停止したときに開いていたセッションを[復元](/features/terminal#停止後にセッションを復元する)します。`--list`は確認だけで、`--discard`は復元せずに記録を削除します。`--start-programs`を付けると、動作していたClaude Codeも同じ会話で起動します。
- `create`の`--directory`は、開始するフォルダです。SSHでは、接続先の絶対パスか、`~/src`のようなホームからのパスを指定します。`--profile`には、`profiles`が表示するシェルのIDを指定します。

### Claude Codeなどのプログラムを確認する

プログラムがsshcに報告した状態と、Claude Codeの会話を読み取ります。

```sh
sshc terminal waiting --json
sshc terminal programs <session-id>
sshc terminal directory <session-id>
sshc terminal conversation <session-id>
sshc terminal conversation <session-id> --id
sshc terminal attach-image <session-id> screenshot.png
```

- `waiting`は、許可や質問への答えを待っているプログラムを、セッションのIDと一緒に表示します。
- `programs`は、1つのセッションのプログラムの状態を、サブエージェントも含めて表示します。
- `directory`は、ローカルシェルで実行中のプログラムの作業フォルダを表示します。Linuxだけで使用できます。
- `conversation`は、セッションで動作しているClaude Codeの会話を、[チャット表示](/features/terminal)と同じ内容で表示します。前の部分は、表示された位置を`--before`に指定すると読み取れます。`--id`は、`claude --resume`に渡すIDだけを表示します。Claude Codeを起動した直後は、IDをまだ表示できないことがあります。
- `attach-image`は、画像をClaude Codeが動作しているマシンにコピーし、その場所を表示します。`send --no-enter`で場所を入力すると、Claude Codeが画像として読み取ります。

### ポートの転送

接続済みのSSHセッションに、ポートの転送を追加できます。セッションを閉じると、転送も終了します。

```sh
sshc terminal forward <session-id> local 8080 localhost:80
sshc terminal forward <session-id> remote 9000 localhost:3000
sshc terminal forward <session-id> dynamic 1080
sshc terminal show <session-id>
sshc terminal stop-forward <session-id> <forward-id>
sshc terminal retry-forward <session-id> <forward-id>
```

`local`と`dynamic`のポートに`0`を指定すると、sshcエンジンが空いているポートを選択します。転送のIDは`show`で確認できます。`retry-forward`は、接続したときに開けなかった転送をもう一度開きます。

### 接続先のsshcエンジンのセッション

`sshc terminal`と`sshc workspace`が操作するのは、コマンドを実行したマシンのsshcエンジンです。[リモートセッション](/features/remote-session)のように接続先で動作しているsshcエンジンを操作するには、同じコマンドを接続先で実行します。

```sh
sshc ssh bastion --non-interactive -- sshc terminal list
```

`sshc`が見つからないときは、接続先での`sshc`の絶対パスを指定してください。

## ワークスペース

ターミナルのセッションを分ける[ワークスペース](/features/workspace)を操作します。

```sh
sshc workspace list
sshc workspace create "sshc開発"
sshc workspace create "検証" --hidden
sshc workspace rename "検証" "動作確認"
sshc workspace rename default --auto
sshc workspace hide "動作確認"
sshc workspace unhide "動作確認"
sshc workspace move "動作確認" --before default
sshc workspace delete "動作確認"
```

- ワークスペースは、IDか名前で指定します。
- `create`と`rename`では、ほかのワークスペースと同じ名前は使用できません。何も変えずに`terminal_workspace_exists`で終了します。大文字と小文字の違いは区別しません。「メイン」「エージェント」と、英語の画面での名前（`Main`、`Agents`）も使用できません。
- 以前のバージョンで作成した同じ名前のワークスペースは、そのまま残ります。複数のワークスペースに当てはまる名前を指定すると、何も変えずに`terminal_workspace_ambiguous`で終了します。その場合はIDで指定してください。
- `rename --auto`は、「メイン」と「エージェント」を元の名前に戻します。
- `move`は、`--before`を省略すると末尾に移します。
- `delete`は、確認してから削除します。`--yes`で確認を省略できます。中のセッションは閉じずに「メイン」へ移動します。

画面の分割と、どのセッションを表示しているかは、ブラウザのタブごとの状態です。sshcエンジンは持たないため、コマンドでは変更できません。
