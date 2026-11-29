package sshclient

import "errors"

// VPN 経由の接続は、このマシンから出る最初のホップにだけ効く。
//
// ルートはプロファイルごとのコンテナの中にあり、engine はそのコンテナが差し出す
// 中継へ接続する。ここにあるのは、その輸送を選ぶときに断る条件だけである。

// ErrVPNThroughJump は、踏み台の向こうのホップに VPN 指定がある設定を断る。
//
// 2 ホップ目以降は手前の SSH 接続の中を通るので、このマシンの VPN を通る余地が
// ない。黙って無視すると、ユーザーは VPN を通っていると思ったまま別のルートで接続する。
var ErrVPNThroughJump = errors.New("a jump hop cannot be reached through a VPN profile")

// ErrVPNWithProxyCommand は、VPN と ProxyCommand の両方が指定された設定を断る。
//
// ProxyCommand はこのマシンで走るので、VPN の中には居ない。どちらを使うかを
// 推測すると、ユーザーが思っているルートと違う方で接続しうる。
var ErrVPNWithProxyCommand = errors.New("a VPN profile and a ProxyCommand cannot both reach one host")

// ErrVPNUnavailable は、VPN を指定した接続を、そのルートを作れない engine が
// 受け取ったことを表す。
var ErrVPNUnavailable = errors.New("this engine cannot open VPN routes")
