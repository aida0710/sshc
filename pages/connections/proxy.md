---
title: 踏み台接続
description: ProxyJumpを使う多段SSH接続と認証の考え方。
---

# 踏み台接続

社内のサーバーなど、クライアントから直接接続できないホストには、踏み台（間にあるサーバー）を経由して接続します。

sshcは`ProxyJump`に指定された踏み台へ順番に接続します。各踏み台と最終接続先でホスト鍵を検証し、それぞれに対応する認証情報を使います。

```ssh-config
Host bastion
  HostName 203.0.113.10
  User ops

Host internal
  HostName 10.0.0.20
  User deploy
  ProxyJump bastion
```

最終接続先へのSSHは、踏み台へのSSH接続の中を通ります。ホスト鍵の確認と認証は、どちらもsshcエンジンが行います。

```mermaid
sequenceDiagram
  participant E as sshcエンジン
  participant B as bastion
  participant I as internal
  E->>B: SSH接続
  Note over E,B: ホスト鍵の確認<br/>と認証 · 1/2
  B->>I: internalへ転送
  E->>I: 転送の中でSSH接続
  Note over E,I: ホスト鍵の確認<br/>と認証 · 2/2
```

## 認証

踏み台と最終接続先は、別々の認証先です。使用する秘密鍵はそれぞれの接続設定へ指定し、鍵のパスフレーズとアカウントパスワードはVaultで各接続先へ割り当ててください。2FAなどの追加認証は、対話Terminalで入力できます。

接続中は「bastionへ接続中」「bastionのホスト鍵を確認中」「internalで認証中」のように、接続先の名前を付けて、接続・ホスト鍵の確認・認証の段階を表示しています。踏み台があるときは、続けて段数（`1/2`）も表示します。失敗した場合は、どの接続先で停止したのかを診断情報で確認できます。

## ProxyCommand

`ProxyCommand`を設定した接続先では、sshcを実行しているローカルマシン上でコマンドを起動し、その標準入出力をSSH接続に使います。Unix系OSでは`/bin/sh`、Windowsでは`cmd.exe`を介して起動します。接続ログには、実行するコマンドが表示されます。

次の場合は`ProxyCommand`を実行しません。

- 同じ接続先に`ProxyJump`と`ProxyCommand`の両方を指定している場合: OpenSSHと同じく先に読み込んだ方だけを使用し、後の行は無視します。無視した行は、接続先の［最終的な値］タブに表示されます。
- `ProxyJump`に踏み台を並べて書き、2つ目からの踏み台に`ProxyCommand`がある場合: OpenSSHと同じく、1つ手前の踏み台を通って接続し、その踏み台自身の`ProxyCommand`と`ProxyJump`は使いません。

`ProxyCommand`はローカルコマンドを実行できる設定です。内容を確認し、信頼できるSSH設定だけを使用してください。
