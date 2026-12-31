// Package validate は、このアプリケーションが受け付ける名前と番号の規則を持つ。
//
// OS を知らない。ディスクも触らない。ネットワークも引かない。ここにあるのは
// 文字集合と長さの判断だけである。internal/platform は「OS ごとに実装が変わるもの」の
// 置き場であり、regexp と長さの比較はそれにあたらない。
//
// 同じ規則が二箇所にあってはならない。受理する集合が同じでも、返すエラーだけが
// 層ごとに違うことになる。規則はここにひとつ置き、エラーは各層が自分の用語で包む。
package validate

import (
	"errors"
	"net"
	"regexp"
	"strings"
)

const (
	// MaxAliasLength は、このアプリケーションが受け付ける Host alias の長さの上限。
	MaxAliasLength = 64
	// MaxHostnameLength は、ssh の HostName と ssh-keyscan の対象として受け付ける長さの
	// 上限である。DNS の名前の上限（wire 形式で 255 オクテット）に合わせている。
	// VPN の中で名前解決するホスト名は、テキスト形式の上限 253 で別に確かめる（internal/vpn の
	// maxHostNameLength）。そちらはコンテナの中でそのまま名前解決に渡す名前だからである。
	MaxHostnameLength = 255
)

var (
	ErrUnsafeAlias    = errors.New("alias contains characters this application refuses to accept")
	ErrUnsafeHostname = errors.New("hostname contains characters this application refuses to accept")
	ErrUnsafePort     = errors.New("port is outside the TCP range")
	// ErrInvalidGroupName は、connections ディレクトリ配下の安全な相対ディレクトリ
	// パスになっていないグループ名を報告する。
	ErrInvalidGroupName = errors.New("group name is not a safe relative directory path")
	// ErrInvalidKeyFileName は、鍵のファイルに付けられない名前を報告する。
	ErrInvalidKeyFileName = errors.New("key file name is not a safe single path segment")
)

// safeAliasPattern は、OpenSSH が受け付ける範囲より意図的に狭くしてある。
//
// OpenSSH は、空白・引用符・'%' トークン・先頭の '-' を含む Host alias も平気で
// 読む。そうした alias はオプション（"-oProxyCommand=..."）になりうるし、コピー
// されたコマンドラインの意味を変えうるし、ターミナルの自動化のペイロード内で文字列から
// 抜け出しうる。この集合の外にある alias が起動されたり評価されたりすることは
// 決してない。UI は代わりに、コピー可能なテキストとしてそのコマンドを提示する。
var safeAliasPattern = regexp.MustCompile(AliasPattern)

// safeHostnamePattern は DNS 名と IPv4 リテラルに使う。IPv6 は圧縮表記の先頭や
// 末尾が ':' になりうるため、文字集合の正規表現ではなく net.ParseIP へ渡す。
var safeHostnamePattern = regexp.MustCompile(HostnamePattern)

// Alias は、この alias を受け付けてよいかを報告する。
func Alias(alias string) error {
	if len(alias) == 0 || len(alias) > MaxAliasLength || !safeAliasPattern.MatchString(alias) {
		return ErrUnsafeAlias
	}
	return nil
}

// Hostname は、この host を受け付けてよいかを報告する。
func Hostname(host string) error {
	if len(host) == 0 || len(host) > MaxHostnameLength {
		return ErrUnsafeHostname
	}
	if strings.Contains(host, ":") {
		// 角括弧と zone identifier は意図して拒む。OpenSSH の host:port 記法が
		// 括弧を要求する場所では、呼び出し側が自分で付ける。
		if net.ParseIP(host) == nil {
			return ErrUnsafeHostname
		}
		return nil
	}
	if !safeHostnamePattern.MatchString(host) {
		return ErrUnsafeHostname
	}
	return nil
}

// Port は、この番号が使用可能な TCP ポートかを報告する。
func Port(port int) error {
	if port < 1 || port > 65535 {
		return ErrUnsafePort
	}
	return nil
}
