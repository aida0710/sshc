package knownhosts

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1"
	"encoding/base64"
	"strconv"
)

// DefaultPort は、known_hosts がホスト名だけで書く SSH のポートである。
const DefaultPort = 22

// HostField は、known_hosts がそのホストを書く形である。
//
// 既定のポートでは名前だけ、それ以外は [host]:port になる（OpenSSH の
// put_host_port）。鍵を書く側と照合する側がこの関数を共有する。形がずれると、
// 受け入れて書いた鍵に次の接続が一致しない。
func HostField(host string, port int) string {
	if port == DefaultPort {
		return host
	}
	return "[" + host + "]:" + strconv.Itoa(port)
}

// ParsePort は、設定に書かれたポートを数にする。"0022" も 22 として読む。
// 読めない値は既定のポートとして扱う。
func ParsePort(port string) int {
	parsed, err := strconv.Atoi(port)
	if err != nil {
		return DefaultPort
	}
	return parsed
}

// hashSaltSize は、ハッシュにしたホストの欄の salt の長さである。OpenSSH の host_hash と同じく、
// HMAC-SHA1 の出力と同じ 20 バイトにする。
const hashSaltSize = sha1.Size

// hashHostField は、HostField の値を、OpenSSH の HashKnownHosts と同じ |1|base64(salt)|base64(HMAC-SHA1(salt, field))
// の形にする。salt は書くたびに新しく作るので、同じホストでも毎回違う欄になる。照合は MatchesHost が同じ計算で行う。
func hashHostField(field string) (string, error) {
	salt := make([]byte, hashSaltSize)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	mac := hmac.New(sha1.New, salt)
	mac.Write([]byte(field))
	return "|1|" + base64.StdEncoding.EncodeToString(salt) + "|" + base64.StdEncoding.EncodeToString(mac.Sum(nil)), nil
}
