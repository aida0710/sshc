package sshclient

import (
	"fmt"
	"slices"
	"strings"

	"golang.org/x/crypto/ssh"

	"sshc/internal/effective"
	"sshc/internal/sshmatch"
)

// TransportAlgorithms は、設定の KexAlgorithms・Ciphers・MACs から決めた、交渉で提示する方式である。
// 空の並びは、書かれていないことを表し、x/crypto/ssh の既定の方式を提示する。
type TransportAlgorithms struct {
	KeyExchanges []string
	Ciphers      []string
	MACs         []string
	// Problem は、設定に従うと提示できる方式が残らない理由である。既定の方式で接続すると、ユーザーが
	// 外した方式を使うことになるので、nil でなければ接続する前に断る。
	Problem error
}

// config は、この方式を提示する x/crypto/ssh の設定を返す。
func (algorithms TransportAlgorithms) config() ssh.Config {
	return ssh.Config{
		KeyExchanges: algorithms.KeyExchanges, Ciphers: algorithms.Ciphers, MACs: algorithms.MACs,
	}
}

// NoUsableAlgorithmError は、設定に従うと、sshc が提示できる方式が1つも残らないことを表す。
type NoUsableAlgorithmError struct {
	// Setting は、ssh_config のキーワードである。
	Setting string
	// Written は、設定に書かれた値である。
	Written string
}

func (failure *NoUsableAlgorithmError) Error() string {
	return fmt.Sprintf("%s %q leaves no algorithm that sshc can use", failure.Setting, failure.Written)
}

func (failure *NoUsableAlgorithmError) sentence() string {
	return failure.Setting + "の設定「" + failure.Written + "」には、sshcで使用できる方式がありません。"
}

// transportAlgorithmsFrom は、KexAlgorithms・Ciphers・MACs を読む。sshc が実装していない方式は除き、その名前を
// notice にする。
func transportAlgorithmsFrom(values effective.Values) (TransportAlgorithms, []Notice) {
	var defaults ssh.Config
	defaults.SetDefaults()
	supported, insecure := ssh.SupportedAlgorithms(), ssh.InsecureAlgorithms()

	var algorithms TransportAlgorithms
	var notices []Notice
	for _, list := range []struct {
		setting  string
		offered  *[]string
		defaults []string
		// implemented は、既定では提示しない方式である。既定にあって、ここに無い名前もある
		// （curve25519-sha256@libssh.org）。
		implemented []string
	}{
		{"KexAlgorithms", &algorithms.KeyExchanges, defaults.KeyExchanges, slices.Concat(supported.KeyExchanges, insecure.KeyExchanges)},
		{"Ciphers", &algorithms.Ciphers, defaults.Ciphers, slices.Concat(supported.Ciphers, insecure.Ciphers)},
		{"MACs", &algorithms.MACs, defaults.MACs, slices.Concat(supported.MACs, insecure.MACs)},
	} {
		written := strings.TrimSpace(values.First(list.setting))
		if written == "" {
			continue
		}
		var missing []string
		for _, algorithm := range algorithmListFrom(written, list.defaults) {
			if slices.Contains(list.defaults, algorithm) || slices.Contains(list.implemented, algorithm) {
				*list.offered = append(*list.offered, algorithm)
			} else {
				missing = append(missing, algorithm)
			}
		}
		if len(missing) > 0 {
			notices = append(notices, Notice{
				Keyword: strings.ToLower(list.setting),
				Detail:  "sshc does not implement these algorithms, so it does not offer them: " + strings.Join(missing, ", "),
			})
		}
		if len(*list.offered) > 0 || (list.setting == "MACs" && algorithms.limitToAuthenticatedCiphers(defaults.Ciphers)) {
			continue
		}
		if algorithms.Problem == nil {
			algorithms.Problem = &NoUsableAlgorithmError{Setting: list.setting, Written: written}
		}
	}
	return algorithms, append(notices, algorithms.separateCBCFromETM(values, defaults.MACs)...)
}

// authenticatedCiphers は、暗号自身が改ざんを見つけるので、MAC を使わない暗号である。
var authenticatedCiphers = []string{ssh.CipherAES128GCM, ssh.CipherAES256GCM, ssh.CipherChaCha20Poly1305}

// limitToAuthenticatedCiphers は、提示する暗号を MAC の要らないものだけにし、1つでも残ったかを返す。設定の MACs に
// sshc の使える方式が無くても、設定に無い MAC を使わずに接続できる。
func (algorithms *TransportAlgorithms) limitToAuthenticatedCiphers(defaultCiphers []string) bool {
	offered := algorithms.Ciphers
	if len(offered) == 0 {
		offered = defaultCiphers
	}
	algorithms.Ciphers = slices.DeleteFunc(slices.Clone(offered), func(cipher string) bool {
		return !slices.Contains(authenticatedCiphers, cipher)
	})
	return len(algorithms.Ciphers) > 0
}

// separateCBCFromETM は、CBC の暗号と -etm の MAC の両方を提示しないように、片方を外す。
//
// x/crypto/ssh の CBC の暗号（cipher.go の cbcCipher）は、-etm の MAC が決まっても、パケットの長さを暗号化して
// 送る。OpenSSH はその形を読めず、鍵交換のあとで切断する。CBC は書かれたときだけ提示するので、MAC の方を外す。
// 設定が -etm の MAC しか許さないときは、CBC の暗号を外す。
func (algorithms *TransportAlgorithms) separateCBCFromETM(values effective.Values, defaultMACs []string) []Notice {
	isCBC := func(cipher string) bool { return strings.HasSuffix(cipher, "-cbc") }
	isETM := func(mac string) bool { return strings.Contains(mac, "-etm@") }
	if !slices.ContainsFunc(algorithms.Ciphers, isCBC) {
		return nil
	}
	written := algorithms.MACs
	if len(written) == 0 {
		algorithms.MACs = slices.DeleteFunc(slices.Clone(defaultMACs), isETM)
		return nil
	}
	if !slices.ContainsFunc(written, isETM) {
		return nil
	}
	const reason = "sshc cannot use a CBC cipher together with an -etm MAC, so it does not offer these: "
	if usable := slices.DeleteFunc(slices.Clone(written), isETM); len(usable) > 0 {
		algorithms.MACs = usable
		return []Notice{{Keyword: "macs", Detail: reason + namesMatching(written, isETM)}}
	}
	notice := Notice{Keyword: "ciphers", Detail: reason + namesMatching(algorithms.Ciphers, isCBC)}
	algorithms.Ciphers = slices.DeleteFunc(slices.Clone(algorithms.Ciphers), isCBC)
	if len(algorithms.Ciphers) == 0 && algorithms.Problem == nil {
		algorithms.Problem = &NoUsableAlgorithmError{Setting: "Ciphers", Written: values.First("ciphers")}
	}
	return []Notice{notice}
}

func namesMatching(algorithms []string, matches func(string) bool) string {
	return strings.Join(slices.DeleteFunc(slices.Clone(algorithms), func(name string) bool { return !matches(name) }), ", ")
}

// algorithmListFrom は、方式の並びを書くキーワードの値を読む。
//
// 先頭の一文字は OpenSSH が決めている形である。+ は既定へ足し、- は既定から
// 外し、^ は既定の先頭へ移す。それ以外は既定を置き換える。外す側だけがパターンを
// 受け取る。`-ecdsa-sha2-*` のような書き方は、足す側には意味が無い。
func algorithmListFrom(written string, defaults []string) []string {
	switch written[0] {
	case '+':
		return dedupe(append(slices.Clone(defaults), splitList(written[1:])...))
	case '^':
		return dedupe(append(splitList(written[1:]), defaults...))
	case '-':
		removed := splitList(written[1:])
		return slices.DeleteFunc(slices.Clone(defaults), func(algorithm string) bool {
			return sshmatch.PatternList(removed, algorithm, sshmatch.CaseSensitive)
		})
	}
	return dedupe(splitList(written))
}

// splitList は、カンマ区切りの並びを読む。空の要素は落とす。
func splitList(raw string) []string {
	var listed []string
	for _, element := range strings.Split(raw, ",") {
		if element = strings.TrimSpace(element); element != "" {
			listed = append(listed, element)
		}
	}
	return listed
}

func dedupe(listed []string) []string {
	kept := make([]string, 0, len(listed))
	seen := map[string]bool{}
	for _, element := range listed {
		if seen[element] {
			continue
		}
		seen[element] = true
		kept = append(kept, element)
	}
	return kept
}
