# sshc

OpenSSHの設定ファイルをそのまま使う、ローカルファーストのSSHクライアントです。接続管理、Terminal、SFTP、Workspace、スニペット、接続ごとのVPN、エンドツーエンド暗号化（E2EE）の同期を1つのUIとCLIから扱えます。

[日本語ドキュメント](https://aida0710.github.io/sshc/) · [English documentation](https://aida0710.github.io/sshc/en/) · [Releases](https://github.com/aida0710/sshc/releases)

[![sshcのHome画面](docs/images/home.png)](https://aida0710.github.io/sshc/)

## インストール

macOS / Linux:

[Homebrew](https://brew.sh/)を未導入の場合は、公式サイトの手順でインストールします。

```sh
brew install aida0710/tap/sshc
```

Homebrewを使わない場合は、インストーラーとバイナリのバージョンを同じReleaseタグに固定してください。

```sh
SSHC_VERSION=v0.98.0 sh -c \
  'curl -fsSL https://raw.githubusercontent.com/aida0710/sshc/v0.98.0/install.sh | sh'
```

Windows PowerShell:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://github.com/aida0710/sshc/releases/latest/download/install.ps1 | iex"
```

Windowsではユーザーの`PATH`の先頭へ追加し、「インストール済みアプリ」へ登録します。`install.ps1`で導入した場合は、`sshc update`とWeb画面から更新できます。削除は「インストール済みアプリ」から行い、`%USERPROFILE%\.ssh\sshc`のデータとSSH設定・鍵は残します。

FreeBSDとOpenBSDでは、curlの代わりに`fetch -qo -`（FreeBSD）か`ftp -Vo -`（OpenBSD）でインストールスクリプトを取得します（v0.59.1から）。手順は[インストールガイド](https://aida0710.github.io/sshc/guide/install#freebsd-openbsd)にあります。

Android APKと各OS向けのバイナリは[GitHub Releases](https://github.com/aida0710/sshc/releases)から取得できます。詳しい検証方法と更新手順は[インストールガイド](https://aida0710.github.io/sshc/guide/install)を参照してください。

## 起動

```sh
sshc
```

引数なしの`sshc`と`sshc open`は、sshcエンジンが停止中ならバックグラウンドで起動し、準備ができてから一度限りのURLを表示してブラウザで開きます。ターミナルを閉じても動作し続けます。Linuxで`sshc service install`のサービスを登録している場合は、バックグラウンドのプロセスではなくサービスを起動します。画面のないマシンでは`sshc open --no-browser`でURLだけを表示できます。停止するには`sshc stop`を実行します。

ログは`~/.ssh/sshc/logs/engine.log`（Windowsは`%USERPROFILE%\.ssh\sshc\logs\engine.log`）へ追記し、`sshc logs`で表示できます。このログは暗号化同期の対象外です。

このターミナルで実行する場合は`sshc engine`を使用します。ログイン時に自動起動するには、Linux・macOS・Windowsで`sshc service install`を実行してください。

WindowsではPowerShellのインストーラーで導入した実行ファイルを使い、タスクスケジューラに`sshc Startup Task-<ユーザーのSID>`という名前で登録します。管理者権限は不要です。状態の確認は`sshc service status`、再起動は`sshc service restart`、登録の削除は`sshc service disable`で行います。

初回はWeb UIまたはCLIでVaultを作成し、ロックを解除します。

```sh
sshc vault create
sshc vault unlock
```

マスターパスワードはWeb UIまたは`sshc vault`で入力します。CLIでは対話ターミナルからの入力だけを受け付け、引数や環境変数からは受け取りません。

パスワードを設定したVaultは既定で、最後に画面を操作するかVault内のシークレットを読み書きしてから12時間後に自動でロックされます。Settingsで1〜999分／時間に変更するか、自動ロックを無効にできます。パスワードなしのVaultは自動ではロックされず、sshcエンジンの起動時に自動でロックを解除します。

## CLIコマンド
```sh
sshc ssh                     # 接続先を選択
sshc ssh <接続先>            # 対話SSH
sshc ssh <接続先> --non-interactive -- <コマンド>
sshc info <接続先> --json    # sshcエンジンなしで実際に使われる設定を表示
sshc open --no-browser       # 必要なら起動し、URLだけを表示
sshc stop                    # sshcエンジンを停止
sshc restart                 # sshcエンジンを再起動
sshc status --json           # sshcエンジンの状態
sshc sync                    # 同期状態
sshc sftp get <接続先> /remote/file ./local-file
sshc sftp put <接続先> ./local-file /remote/file
sshc help                    # すべてのコマンド
```

## 主な機能

- OpenSSHのコメント、順序、空白、`Include`を維持した設定管理
- 接続状態、検索、出力を引き継ぐ再接続、貼り付け前の確認、文字コード、クイックコマンドを備えたTerminal
- フォルダ転送、中断からの再開、バックグラウンドの転送キュー、エディタ、フォルダからのSSH・ローカルシェル起動を備えたSFTP
- SSHとローカルシェルのセッションをまとめ、表示・非表示を切り替えられるワークスペースと、複数のセッションを並べる分割表示
- sshcエンジンが停止する前に開いていたセッションの復元と、画面に表示されたファイルのパスのプレビュー
- SSHの接続先に常駐するsshcエンジンのターミナルを、クライアント（画面を表示している側のマシン）のブラウザから使うリモートセッション
- Claude Codeの作業中、許可待ち、回答待ち、完了を、設定なしでセッションの一覧に表示し、許可待ち・回答待ちになると通知する機能
- パスワード、鍵のパスフレーズ、TOTPのセットアップキーをVaultに保存し、Terminal、SFTP、CLIで再利用する認証情報の管理
- 選択したSSH接続だけを専用のVPN経由で接続する、接続ごとのVPN（WireGuard、L2TP/IPsec、OpenConnect、OpenVPN、IKEv2/IPsec、Tailscale。Dockerを使用）
- セッション、ホスト、ファイル、スニペット、設定を横断するコマンド検索（Search）
- S3互換ストレージを使った、エンドツーエンド暗号化（E2EE）のスナップショット同期。復号できるのは同じ暗号化キーを設定したマシンだけ
- SSH、SFTP、Serial、Telnet、同期、VPN、OTP、Terminal操作のCLI

機能とセキュリティ上の制限は[ユーザー向けドキュメント](https://aida0710.github.io/sshc/)にまとめています。内部設計は[docs/design.md](docs/design.md)を参照してください。

## 開発

Go 1.27とNode.js 26が必要です。コードの書き方、コミットとPRの形式、作らない機能は[AGENTS.md](AGENTS.md)にまとめています。

```sh
make build
make test
make verify-generated
make check-commits
make e2e
make integration-up
make integration
make integration-down
```

`make test`は、gofmt、go vet、Goのテスト（raceを含む）、Android向けのビルド、使われていない関数の検査、staticcheck（Linux・Windows・macOS・Androidのコードを解析）、追加したコメントの言語の検査、Oxlint、使われていないファイルとexportの検査（knip）、Webの単体テストと型検査を実行します。`make verify-generated`は、生成物がコミット済みの内容と一致するかを検査します。CIはこの2つの検査に加えて、Android APK、VPNのコンテナイメージ、統合テスト、ユーザー向けサイトのビルド、依存の脆弱性、主要画面のアクセシビリティを検査します。E2Eの全体はCIでは実行しないため、画面を変更したときは`make e2e`も実行してください。

コードのコメントは日本語で書きます。`make test`は、`origin/main`から分岐した時点から作業ツリーまでの変更で追加したコメントに、かなも漢字も含まず英単語が3つ以上並ぶ行があれば失敗します。比較の対象は`make test COMMITS_BASE=<コミット>`で変更できます。CIの「Web checks」も、同じスクリプトで変更の差分を検査します。英語の仕様の引用のように英語のまま残す行は、前の行に`comment-language-exempt: 理由`と日本語で理由を記載します。

`make check-commits`は、ブランチのコミットメッセージに、AIツールが追加する帰属の行（`Co-Authored-By`など）や社内のURLが無いかを検査します。コミットが1つのときは、squashでその件名がmainのコミットの件名になるので、件名の形も検査します。PRのタイトル（`<type>(<scope>): <日本語の要約>`）と本文は、PRのCIの「Pull request text」が同じスクリプトで検査します。本文を編集したときは、この検査だけを再実行します。

ビルドしたWeb UI（`internal/ui/dist/app`）はリポジトリに含めていません。`make build`がビルドしてからバイナリに埋め込みます（画面だけなら`npm run build --prefix web`）。画面をビルドせずに作成したバイナリ（`go install`など）は、画面の代わりにそのことを示す文を表示するだけなので、ユーザーにはリリースの成果物かHomebrewを案内してください。ユーザー向けサイトは`pages/`にあり、`npm run build`で検証できます。

## License

[Apache License 2.0](LICENSE)
