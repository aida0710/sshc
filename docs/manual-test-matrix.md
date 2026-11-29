# 対応状況と検証記録

表には実行結果だけを記録します。ビルド成功と実行成功は区別してください。
`unverified`は「動作しない」ではなく「未検証」を意味します。

最終更新: 2026-08-23

> 2026-08-23追記: デスクトップパッケージ（.dmg / AppImage / NSIS）は廃止しました。
> 現在はCLIのみを配布し、`sshc engine`がUIを提供します。以下のパッケージに関する
> 結果は廃止前の検証記録として残します。現在の対応状況を示すものではありません。
>
> パッケージのsmoke testを削除した直後は、リリース工程に実行検査がありませんでした。
> 現在は`scripts/ci/cli-smoke.{sh,ps1}`を使用し、各OSのリリースジョブが生成した
> バイナリを検査します。詳細は「現在のリリース検査」を参照してください。
> 記録の中に出てくる`scripts/{macos,linux,windows}/package-smoke.*`は、
> デスクトップパッケージとともに削除されています。

## 現在のリリース検査

各OSのリリースジョブは、アップロード対象のバイナリを実行します。
`verify-artifact-name`はファイル名だけを検査するため、バイナリの内容は保証しません。
`nativebuild/machine.go`自身が「`sshc-linux-arm64`という名前のamd64バイナリは
その検査を通る」と説明しています。

| 確かめるもの | なぜgo testで出ないか |
| --- | --- |
| `sshc version`がタグのバージョンを名乗る | `-X`が外れてもビルドは通る。`dev`のまま配られる |
| engineが動作していないときに起動方法を表示する | エラー文ではなく実際の利用手順を検査するため |
| `sshc engine`がhandoffを生成する | listenerと状態フォルダを実際に使用するため |
| `sshc status`が実行中のengineを報告する | CLIとengine間の通信が必要なため |
| アクセスURLがUIを返す | `go:embed`の内容が空でもビルドは成功するため |

実行できるのはホストと同じアーキテクチャのバイナリだけです。別アーキテクチャの成果物は、
ファイル名とバイナリ形式のみを検査します。そのため、実行確認済みと記録できるのはホスト側の成果物だけです。

| OS | アーキ | リリース時に実行 |
| --- | --- | --- |
| macOS | arm64 | する（macos-15ランナー） |
| macOS | amd64 | しない（名前と中身のアーキのみ） |
| Linux | amd64 | する（ubuntu-24.04ランナー） |
| Linux | arm64 | しない |
| Windows | amd64 | する（windows-2025ランナー） |
| Windows | arm64 | しない |

## 廃止前の対応表（記録）

| OS | アーキ | CLI / headless | デスクトップパッケージ | ネイティブsmoke | 備考 |
| --- | --- | --- | --- | --- | --- |
| macOS | arm64 | 確認済 | 確認済 | 通過 | CIと開発機 |
| macOS | amd64 | 確認済 | 確認済 | 翻訳越し | 実機なし。arm64のMacでRosetta 2経由 |
| Linux | amd64 | 確認済 | AppImage | リリースで実行 | 下記 |
| Linux | arm64 | 確認済 | tar.gz | 通過 | AppImageは起動しない。下記 |
| Windows | amd64 | 確認済 | 確認済 | 通過 | 実機（下記） |
| Windows | arm64 | 未検証 | ビルドのみ | 未実施 | 実機なし。対応表に載せない |
| Android | arm64 / amd64 | 該当なし | 署名済APK | 該当なし | CLIを積まない |

「ビルドのみ」は、パッケージを生成したがインストールおよび実行は未検証であることを示します。

## 根拠

### CI（全OS）

- 実行: https://github.com/aida0710/sshc/actions/runs/32083969991
- コミット: `7131497`
- 内容: `gofmt` / `go vet` / `go build` / `go test` / `go test -race`を
  macOS・Linux・Windowsで。加えてWebの単体、Linuxでのe2e、
  三OSのDesktop Node、AndroidのAPK。

`integration`パッケージは`go test ./...`に含まれるため、所有権とVaultの
プロセス検査は3 OSすべてで実行されています。

### macOS（開発機arm64、2026-08-18）

`scripts/macos/package-smoke.sh`を両方の .dmgに対して実行しました。

| 確かめたもの | arm64 | x64 |
| --- | --- | --- |
| パッケージ名と配置 | 通過 | 通過 |
| 同梱CLIのアーキ（`lipo -archs`） | `arm64` | `x86_64` |
| CLIが走り、headlessを案内する | 通過 | 通過（Rosetta 2） |
| engineが上がりhandoffを出す | 通過 | 通過 |
| handoff 0600 / state 0700 | 通過 | 通過 |
| 裸の`sshc`がheadlessを横取りしない | 通過 | 通過 |

x64版はarm64 Mac上のRosetta 2で実行しました。この結果はx86_64バイナリの実行成功を示しますが、x64 Mac実機での動作は保証しません。スクリプトの結果にもその制約を記録しています。

### Linux（コンテナ、aarch64、2026-08-18）

arm64のAppImageは起動しないことを確認し、配布形式をtar.gzに変更しました。

electron-builderがarm64向けに同梱するAppImage runtimeは、バージョン番号のない
`libz.so`を要求します。これは`zlib1g-dev`が提供する開発用リンクで、通常の環境には
含まれません。標準的なDebian環境では展開もできません。

```
error while loading shared libraries: libz.so: cannot open shared object file
```

このruntimeはelectron-builderが配る`appimage-12.0.1`に入っており、
26.15.3（現時点の最新）でもpinは変わっていません。`runtimeFile`の
設定項目もありません。x64のruntimeは`libz.so.1`を参照するため、この問題は発生しません。

そのためarm64のみ`tar.gz`に変更しました。runtimeを同梱しない形式なので、
この依存問題は発生しません。その場でビルドしたtar.gzに対して
`scripts/linux/package-smoke.sh`を実行し、配置、同梱CLIのアーキ、
CLIの実行、engineの起動、handoff 0600 / state 0700、引数なし`sshc`の動作を検査し、
aarch64環境ですべて通過しました。

`ldd`は25個の未解決依存を報告しますが、すべてX11/GTK/NSS/音声関連です。コンテナに
デスクトップ環境がないためで、`libz`は含まれません。AppImageも同じ依存ライブラリを要求します。

x64のAppImageはこのaarch64環境では実行できないため、squashfsから内容だけを確認しました。
実行検査はx64ランナーを使うLinuxリリースジョブで行います。

### Windows amd64（実機）

DESKTOP-VJBBNNS / Windows 11 / 2026-08-18。すべて`sshc run`経由で実行しました。

| 確かめたもの | 結果 |
| --- | --- |
| `go test ./...` | 34パッケージ通過 |
| `go test -race ./...` | 34パッケージ通過、競合なし |
| `npm run e2e --prefix web` | 92通過 / 2 skip |
| `npm run dist:win` | x64とarm64のインストーラーを生成 |
| `scripts/windows/package-smoke.ps1 -Architecture x64` | passed |
| パッケージ内CLIのアーキテクチャ | x64 = `0x8664`、arm64 = `0xAA64` |

ConPTYの一連の動作を確認しました。実際のPowerShellが指定した作業フォルダで
起動し、コマンドを実行し、その出力がHTTPを通ってxterm.jsに届いた。
`0x03`をConPTYの入力へ書けば走っている子が止まることも、`cmd.exe`と
PowerShellの両方に対して確認しました。

smoke testでは、設置場所、CLIの同梱、ユーザーPATHに1件だけ追加されること、
入れ直しで増えないこと、近い名前（`…\cli-tools`）がinstallでもuninstallでも
影響しないこと、HKCUの起動登録がデスクトップラッパーを参照し、自身の登録だけを削除すること、
stateとhandoffがDACLでこのユーザーに閉じていること、headlessが上がり
裸の`sshc`がそれを横取りしないこと、既存のPATH 5件が残ること。

### Windows arm64

実機がないため、確認できたのはパッケージの内容までです。`VerifyBinaryArchitecture`は
ビルド時にPEのmachineを読み、対象アーキテクチャと一致しなければ失敗します。
Windows arm64実機での動作は未検証のため、対応表には含めません。

### 署名

署名は実施していません。macOSで初回起動する手順は`docs/release-install.md`にあります
（システム設定 → プライバシーとセキュリティ →「このまま開く」。右クリックからの「開く」は
macOS 15以降では機能しません）。パッケージにはad-hoc署名を付け、パッケージ内容の変更を検出します。Gatekeeperの通過を目的とした署名ではありません。
 Smart App Controlが有効なWindows 11では、署名の無い
実行ファイルは警告ではなく拒否されます。実機で確認しました（`go run`の
中間物まで拒まれ、ビルド自体ができない）。このマシンは所有者の判断でSACを
無効にして開発機として使用しました。

署名だけで実行許可が保証されるわけではありません。SACは署名の有無だけでなくreputationも使用します。
OVのreputationはゼロから始まり、EVの即時通過は2024年に
撤廃されています。証明書の購入は、Windowsをリリース対象に含める際に判断します。

## 手動で確認する項目

自動化していない項目は`manual-acceptance.md`にあります。この文書には結果だけを記録します。
