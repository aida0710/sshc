package vpn

import (
	"bytes"
	"regexp"
	"slices"
	"strings"
)

// OpenVPN の設定ファイル（.ovpn）を、コンテナへ渡す前に確かめる。
//
// 設定ファイルは Vault に置くシークレットである。プロバイダや組織が配るものは、鍵を
// インラインのブロック（<key>…</key> など）で含むことが多い。ここでは中身を
// OpenVPN と同じ読み方で読み、クライアントの設定として確かめた指示
// （allowedOpenVPNDirectives）だけを受け付ける。OpenVPN のバージョンが上がって増えた
// 指示（2.7 の dns-updown など）は、確かめて表に足すまで断る。よく知られた危うい指示は、
// ユーザーに理由を示せるよう、別の表（refusedOpenVPNDirectives など）で理由を添えて断る。
//
//   - コマンドやプログラムを実行する指示（up、plugin など）。コンテナの中で任意の
//     コマンドが動き、fail closed の約束を破りうる。
//   - ルートや DNS を変える指示（route、redirect-gateway など）。ルートは sshc が接続先ごとに
//     /32 で足す。
//   - sshc が決める指示（dev、daemon、log、management など）。
//   - コンテナの中に無いファイルを指す指示（ca のファイル名など）。インラインのブロックは
//     受け付ける。
//   - VPN サーバー用の指示（server、mode など）。
//
// 読み方は OpenVPN 2.6 の src/openvpn/options.c（parse_line、read_config_file、
// check_inline_file、add_option の setenv opt）に合わせる。読み方がずれると、ここで
// 見えない指示が OpenVPN には見える。画面の web/src/vpn/openVPNConfig.ts は同じ規則の
// 写しで、testdata/openvpn-config-cases.json に対するテストで揃える。

// OpenVPN の設定ファイルだけに使う、受け取れない理由の語である。WireGuard と共有する語は
// config_refusal.go にある。画面と CLI が翻訳する。
const (
	// ReasonFileReference は、コンテナの中に無いファイルを指す指示であることを表す。
	ReasonFileReference Reason = "file_reference"
	// ReasonServerMode は、VPN サーバー用の指示であることを表す。
	ReasonServerMode Reason = "server_mode"
	// ReasonUnsupportedInline は、インラインにできない指示をブロックで書いたことを表す。
	ReasonUnsupportedInline Reason = "unsupported_inline"
	// ReasonUnclosedInline は、インラインのブロックに終わりの行が無いことを表す。
	ReasonUnclosedInline Reason = "unclosed_inline"
	// ReasonNotClient は、client も tls-client も無く、クライアントの設定ではないことを表す。
	ReasonNotClient Reason = "not_client"
	// ReasonNoRemote は、接続するサーバー（remote）が無いことを表す。
	ReasonNoRemote Reason = "no_remote"
	// ReasonRequiredByConfig は、設定ファイルがユーザー名とパスワードを求めているのに、
	// プロファイルにユーザー名が無いことを表す。
	ReasonRequiredByConfig Reason = "required_by_config"
	// ReasonUnlistedDirective は、sshc が使用できると確かめた指示（と setenv の変数）に
	// 含まれないことを表す。
	ReasonUnlistedDirective Reason = "unlisted_directive"
)

const (
	// maxOpenVPNLineLength は、1行の長さの上限（改行を除くバイト数）である。OpenVPN は
	// 256 バイトの領域（OPTION_LINE_SIZE、改行を含む）で1行を読み、それより長い行は
	// 途中で切って続きを次の行として読む。切れ目から始まる指示はここから見えないので、
	// 切れない長さだけを受け付ける。インラインのブロックの中も同じ読み方をする。
	maxOpenVPNLineLength = 254
	// maxOpenVPNParameters は、1行から読む語の数の上限である（MAX_PARMS）。
	maxOpenVPNParameters = 16
	// maxOpenVPNRemotes は、remote の数の上限である。OpenVPN が持てる接続先の数
	// （CONNECTION_LIST_SIZE）と同じにする。
	maxOpenVPNRemotes = 64
)

// openVPNConfigField は、設定ファイルの項目の JSON パスである。
const openVPNConfigField = "secrets." + SecretKeyOpenVPNConfig

// configLineError は、OpenVPN の設定ファイルの中の、受け取れない行を表す。
func configLineError(reason Reason, line int, directive string) *ConfigLineError {
	return newConfigLineError(configLine{
		kind: ErrSecrets, field: openVPNConfigField, reason: reason, line: line, directive: directive,
	})
}

// refusedOpenVPNDirectives は、引数に関係なく断る指示と、その理由である。
//
// OpenVPN 2.6 の man（script-options、generic-options、client-options、
// vpn-network-options、log-options、management-options、tls-options、
// inline-files）で確かめた。
var refusedOpenVPNDirectives = map[string]Reason{
	// 外部のコマンドを実行する。
	"up": ReasonRunsCommand, "down": ReasonRunsCommand, "route-up": ReasonRunsCommand,
	"route-pre-down": ReasonRunsCommand, "ipchange": ReasonRunsCommand, "tls-verify": ReasonRunsCommand,
	"client-connect": ReasonRunsCommand, "client-disconnect": ReasonRunsCommand,
	"client-crresponse": ReasonRunsCommand, "learn-address": ReasonRunsCommand,
	"auth-user-pass-verify": ReasonRunsCommand, "tls-crypt-v2-verify": ReasonRunsCommand,
	// ip の代わりに動かすコマンドを指定する。
	"iproute": ReasonRunsCommand,
	// OpenVPN 2.7 で増えた、DNS の設定を変えるコマンドを指定する。
	"dns-updown": ReasonRunsCommand,
	// 共有ライブラリを読み込む。
	"plugin": ReasonRunsCommand, "engine": ReasonRunsCommand, "pkcs11-providers": ReasonRunsCommand,
	"providers": ReasonRunsCommand,
	// sshc が自分の up のためだけに 2 にする。
	"script-security": ReasonRunsCommand,

	"route": ReasonChangesRoutes, "route-ipv6": ReasonChangesRoutes,
	"redirect-gateway": ReasonChangesRoutes, "redirect-private": ReasonChangesRoutes,
	// 送る・受けるパケットのアドレスを書き換える。
	"client-nat": ReasonChangesRoutes,
	// DNS の設定を変える。OpenVPN 2.7 は、これがあると DNS を書き換えるスクリプトを動かす。
	"dns": ReasonChangesRoutes,

	// トンネルの interface は sshc が決める。dev と dev-type は、sshc と同じ tun なら
	// 受け付ける（下の openVPNDirectiveReason）。
	"dev-node": ReasonDecidedBySshc, "lladdr": ReasonDecidedBySshc,
	"mktun": ReasonDecidedBySshc, "rmtun": ReasonDecidedBySshc,
	// ログは agent が読んで接続できたかを判断する。別の場所へ出されると読めない。
	"daemon": ReasonDecidedBySshc, "log": ReasonDecidedBySshc, "log-append": ReasonDecidedBySshc,
	"syslog": ReasonDecidedBySshc,
	// コンテナの中にファイルを書く。
	"status": ReasonDecidedBySshc, "writepid": ReasonDecidedBySshc, "tmp-dir": ReasonDecidedBySshc,
	// 実行する環境を変える。
	"chroot": ReasonDecidedBySshc, "cd": ReasonDecidedBySshc, "user": ReasonDecidedBySshc,
	"group": ReasonDecidedBySshc, "setcon": ReasonDecidedBySshc,
	// パスワードやパスフレーズをコンソールから読む。コンテナにはコンソールが無い。
	"askpass": ReasonDecidedBySshc,

	// コンテナの中に無いファイルを読む、またはファイルを書く。
	"config": ReasonFileReference, "capath": ReasonFileReference, "tls-export-cert": ReasonFileReference,
	"replay-persist": ReasonFileReference, "genkey": ReasonFileReference,

	"mode": ReasonServerMode, "server": ReasonServerMode, "server-ipv6": ReasonServerMode,
	"server-bridge": ReasonServerMode, "tls-server": ReasonServerMode,
}

// openVPNInlineDirectives は、インラインのブロックで書ける指示である（man の
// INLINE FILE SUPPORT）。ファイル名で書いたものは断る。値が true のものは、ファイル名
// ではない引数（フィンガープリントやハッシュ）も受け付ける。
var openVPNInlineDirectives = map[string]bool{
	"ca": false, "cert": false, "dh": false, "extra-certs": false, "key": false, "pkcs12": false,
	"secret": false, "crl-verify": false, "http-proxy-user-pass": false, "tls-auth": false,
	"auth-gen-token-secret": false, "tls-crypt": false, "tls-crypt-v2": false,
	"peer-fingerprint": true, "verify-hash": true,
	// 引数の無い auth-user-pass は受け付ける（sshc がユーザー名とパスワードを渡す）。
	"auth-user-pass": false,
}

// allowedOpenVPNDirectives は、クライアントの設定に書けると確かめた指示である。ここに
// 無い指示は断る（ReasonUnlistedDirective）。インラインのブロックで書ける指示
// （openVPNInlineDirectives）と、Windows だけの指示（windowsOnlyOpenVPNDirectives）も受け付ける。
//
// OpenVPN 2.6 の man（generic-options、client-options、link-options、
// protocol-options、tls-options、vpn-network-options、windows-options）と
// src/openvpn/options.c で、コマンドを実行せず、ファイルを読み書きせず、ルートと DNS を
// 変えないことを確かめたものだけを並べる。2.6 が読まなくなった指示（ncp-disable など）は
// 載せない。
// dev、dev-type、http-proxy、socks-proxy、setenv は、引数も確かめる
// （openVPNDirectiveReason）。
var allowedOpenVPNDirectives = map[string]bool{
	// クライアントであること、接続するサーバーと接続の仕方。
	"client": true, "tls-client": true, "pull": true, "dev": true, "dev-type": true, "topology": true,
	"proto": true, "proto-force": true, "remote": true, "remote-random": true,
	"remote-random-hostname": true, "resolv-retry": true, "nobind": true, "bind": true, "local": true,
	"port": true, "lport": true, "rport": true, "float": true, "http-proxy": true,
	"http-proxy-option": true, "socks-proxy": true, "allow-pull-fqdn": true,
	// 再接続と生存確認。
	"persist-key": true, "persist-tun": true, "persist-remote-ip": true, "persist-local-ip": true,
	"connect-retry": true, "connect-retry-max": true, "connect-timeout": true,
	"server-poll-timeout": true, "explicit-exit-notify": true, "keepalive": true, "ping": true,
	"ping-restart": true, "ping-exit": true, "ping-timer-rem": true, "inactive": true,
	"session-timeout": true, "hand-window": true, "tran-window": true, "disable-occ": true,
	"preresolve": true, "nice": true,
	// ログの量と、ログへ書く文。出力先は sshc が決める（log などは断る）。
	"verb": true, "mute": true, "mute-replay-warnings": true, "echo": true,
	// 認証と暗号。
	"auth-user-pass": true, "auth-nocache": true, "auth-retry": true, "static-challenge": true,
	"cipher": true, "data-ciphers": true, "data-ciphers-fallback": true, "ncp-ciphers": true,
	"auth": true, "tls-cipher": true, "tls-ciphersuites": true, "tls-groups": true,
	"tls-version-min": true, "tls-version-max": true, "tls-cert-profile": true, "ecdh-curve": true,
	"key-direction": true, "remote-cert-tls": true, "remote-cert-ku": true,
	"remote-cert-eku": true, "ns-cert-type": true, "verify-x509-name": true, "tls-timeout": true,
	"tls-exit": true, "single-session": true, "reneg-sec": true, "reneg-bytes": true,
	"reneg-pkts": true, "replay-window": true, "no-replay": true, "push-peer-info": true,
	// トンネルとパケットの大きさ。
	"tun-mtu": true, "tun-mtu-extra": true, "link-mtu": true, "mssfix": true, "fragment": true,
	"mtu-disc": true, "mtu-test": true, "sndbuf": true, "rcvbuf": true, "txqueuelen": true,
	"fast-io": true, "tcp-nodelay": true, "tun-ipv6": true, "shaper": true, "passtos": true,
	"tcp-queue-limit": true, "comp-lzo": true, "compress": true, "allow-compression": true,
	"comp-noadapt": true,
	// ルートを作らせない指示と、サーバーが配る指示の選び方。ルートは sshc が作る。sshc は
	// --ifconfig-noexec で起動するので、ifconfig の値は openvpn-up が /32 で付けるだけになる。
	"ifconfig": true, "ifconfig-ipv6": true, "route-nopull": true, "route-noexec": true,
	"ifconfig-noexec": true, "route-gateway": true, "route-metric": true,
	"route-delay": true, "pull-filter": true,
	// Linux の OpenVPN 2.6 は、スクリプトへ渡す環境変数に残すだけで DNS を変えない。
	// sshc の openvpn-up はその変数を読まない。
	"dhcp-option": true,
	// Windows の OpenVPN だけが使うが、Linux の OpenVPN も読めて、何も動かさない。
	"route-method": true,
	// Windows の証明書ストアのクライアント証明書を使う。Linux の OpenVPN は読めずに終わる。
	// 読み飛ばしても証明書が無いまま認証に失敗するので、windowsOnlyOpenVPNDirectives に入れず、
	// OpenVPN が書く理由をそのままログに残す。
	"cryptoapicert": true,
	// 知らない指示を読み飛ばさせる。読み飛ばす指示も、ここで表に無ければ断る。
	"ignore-unknown-option": true,
	// 環境変数を置く。setenv は変数の名前も確かめる（allowedOpenVPNVariable）。
	// setenv-safe の変数は名前の頭に OPENVPN_ が付くので、ほかのプログラムの動きを変えない。
	"setenv": true, "setenv-safe": true,
}

// windowsOnlyOpenVPNDirectives は、Windows の OpenVPN だけが知っていて、読み飛ばしても接続に
// 影響しない指示である（src/openvpn/options.c の _WIN32 の中）。Windows 用に配られた設定ファイルに
// 含まれることが多い。コンテナの Linux の OpenVPN は、知らない指示があると起動せずに終わるので、
// コンテナへ渡すときに読み飛ばさせる（skippingOpenVPNDirectives）。
var windowsOnlyOpenVPNDirectives = map[string]bool{
	"block-outside-dns": true, "ip-win32": true, "dhcp-renew": true, "dhcp-release": true,
	"register-dns": true, "tap-sleep": true, "windows-driver": true, "win-sys": true,
}

// isAllowedOpenVPNDirective は、クライアントの設定に書ける指示かを返す。
func isAllowedOpenVPNDirective(name string) bool {
	return allowedOpenVPNDirectives[name] || windowsOnlyOpenVPNDirectives[name]
}

// allowedOpenVPNVariables は、setenv で置いてよい環境変数である。OpenVPN 自身や
// OpenVPN Access Server が読む名前に限る。ほかの名前は、sshc が OpenVPN に動かさせる
// openvpn-up の環境にだけ届く。LD_PRELOAD のような名前で、そのシェルに共有ライブラリを
// 読み込ませられるので断る。
var allowedOpenVPNVariables = map[string]bool{
	"CLIENT_CERT": true, "FORWARD_COMPATIBLE": true, "PUSH_PEER_INFO": true,
}

// openVPNPeerInfoVariable は、push-peer-info でサーバーへ送る変数の名前である（UV_ は
// ユーザーが決める値、IV_ はクライアントの情報）。
var openVPNPeerInfoVariable = regexp.MustCompile(`^(UV|IV)_[A-Za-z0-9_]+$`)

// allowedOpenVPNVariable は、setenv の引数の変数を置いてよいかを返す。
func allowedOpenVPNVariable(arguments []string) bool {
	if len(arguments) == 0 {
		return true
	}
	name := arguments[0]
	return allowedOpenVPNVariables[name] || openVPNPeerInfoVariable.MatchString(name)
}

// openVPNManagementPrefix は、管理用の口（management とその仲間）の指示の頭である。
// 管理用の口は sshc が開かない。
const openVPNManagementPrefix = "management"

// tunDevice は、sshc と同じ tun を指す dev の値である（tun、または tun と番号）。
var tunDevice = regexp.MustCompile(`^tun[0-9]*$`)

// httpProxyAutoCredentials は、http-proxy の3つ目の引数のうち、ファイルを指さないものである。
var httpProxyAutoCredentials = map[string]bool{"auto": true, "auto-nct": true}

// OpenVPNConfigSummary は、設定ファイルから読み取った、シークレットでない事実である。
type OpenVPNConfigSummary struct {
	// Servers は、remote の行のサーバー（名前またはアドレス）を、書かれた順に、重複を
	// 除いて並べたものである。
	Servers []string
	// AsksCredentials は、引数の無い auth-user-pass が有効であることを表す。OpenVPN は
	// ユーザー名とパスワードをコンソールから読もうとするので、sshc が渡す必要がある。
	AsksCredentials bool
	// WindowsOnly は、書かれている Windows だけの指示（windowsOnlyOpenVPNDirectives）の名前を、
	// 書かれた順に、重複を除いて並べたものである。
	WindowsOnly []string
}

// openVPNConfigReader は、設定ファイルを1回読むあいだの状態である。
type openVPNConfigReader struct {
	lines   [][]byte
	summary OpenVPNConfigSummary
	// isClient は、client か tls-client があったことを表す。
	isClient bool
	remotes  int
	seen     map[string]bool
}

// InspectOpenVPNConfig は、設定ファイルを OpenVPN と同じ読み方で読み、sshc で使えるかを
// 確かめる。使えれば、シークレットでない事実を返す。
//
// 断るときは *ConfigLineError を返す。最初に断る行を返すので、画面と同じ行を指す。
func InspectOpenVPNConfig(config []byte) (OpenVPNConfigSummary, error) {
	reader := openVPNConfigReader{lines: splitConfigLines(config), seen: map[string]bool{}}
	if err := reader.checkLines(); err != nil {
		return OpenVPNConfigSummary{}, err
	}
	if err := reader.readBlock(0, len(reader.lines)); err != nil {
		return OpenVPNConfigSummary{}, err
	}
	if !reader.isClient {
		return OpenVPNConfigSummary{}, configLineError(ReasonNotClient, 0, "")
	}
	if reader.remotes == 0 {
		return OpenVPNConfigSummary{}, configLineError(ReasonNoRemote, 0, "")
	}
	return reader.summary, nil
}

// utf8ByteOrderMark は、UTF-8 の BOM である。OpenVPN はストリームの先頭にあるものだけを
// 読み飛ばす。
const utf8ByteOrderMark = "\xEF\xBB\xBF"

// splitConfigLines は、先頭の BOM を除き、改行で行に分ける。
func splitConfigLines(config []byte) [][]byte {
	config = bytes.TrimPrefix(config, []byte(utf8ByteOrderMark))
	lines := bytes.Split(config, []byte("\n"))
	// 最後の改行のあとの空の行は、行として数えない。
	if len(lines) > 0 && len(lines[len(lines)-1]) == 0 {
		lines = lines[:len(lines)-1]
	}
	return lines
}

// checkLines は、OpenVPN と読み方がずれうる行を断る。
func (reader *openVPNConfigReader) checkLines() error {
	for index, line := range reader.lines {
		if len(line) > maxOpenVPNLineLength {
			failure := configLineError(ReasonTooLong, index+1, "")
			failure.Limit = maxOpenVPNLineLength
			return failure
		}
		// OpenVPN は C の文字列として読むので、NUL から先を読まない。
		if bytes.IndexByte(line, 0) >= 0 {
			return configLineError(ReasonFormat, index+1, "")
		}
	}
	return nil
}

// readBlock は、lines[start:end] を指示の並びとして読む。
func (reader *openVPNConfigReader) readBlock(start, end int) error {
	for index := start; index < end; index++ {
		lineNumber := index + 1
		words, ok := splitOpenVPNLine(reader.lines[index])
		if !ok {
			return configLineError(ReasonFormat, lineNumber, "")
		}
		if len(words) == 0 {
			continue
		}
		words[0] = withoutDoubleDash(words[0])
		tag, isInline := inlineTag(words)
		if !isInline {
			if err := reader.readDirective(words, lineNumber); err != nil {
				return err
			}
			continue
		}
		closing := reader.closingLine(tag, index+1, end)
		if closing < 0 {
			return configLineError(ReasonUnclosedInline, lineNumber, "")
		}
		if err := reader.readInline(inlineBlock{tag: tag, open: index, close: closing}); err != nil {
			return err
		}
		index = closing
	}
	return nil
}

// inlineBlock は、<tag> から </tag> までのブロックひとつである。open と close は行の
// 添字である。
type inlineBlock struct {
	tag         string
	open, close int
}

// readInline は、インラインのブロックを確かめる。<connection> の中は指示の並びとして読む。
//
// <connection> の中に <connection> を書いても、外側のブロックは最初の </connection> で
// 終わるので、内側のブロックは閉じないまま終わる（OpenVPN も同じく断る）。
func (reader *openVPNConfigReader) readInline(block inlineBlock) error {
	lineNumber := block.open + 1
	if reason, refused := refusedOpenVPNDirectives[block.tag]; refused {
		return configLineError(reason, lineNumber, block.tag)
	}
	if block.tag == "connection" {
		return reader.readBlock(block.open+1, block.close)
	}
	if _, inlineCapable := openVPNInlineDirectives[block.tag]; !inlineCapable {
		return configLineError(ReasonUnsupportedInline, lineNumber, "")
	}
	if block.tag == "auth-user-pass" {
		// ユーザー名とパスワードは設定ファイルが持っている。
		reader.summary.AsksCredentials = false
	}
	return nil
}

// closingLine は、</tag> の行の添字を返す。無ければ -1。
//
// OpenVPN は、行の頭の空白を飛ばしたあとが </tag> で始まる行を終わりとみなす
// （read_inline_file）。
func (reader *openVPNConfigReader) closingLine(tag string, from, end int) int {
	closing := []byte("</" + tag + ">")
	for index := from; index < end; index++ {
		if bytes.HasPrefix(bytes.TrimLeft(reader.lines[index], openVPNSpaces), closing) {
			return index
		}
	}
	return -1
}

// readDirective は、指示ひとつを確かめ、分かったことを summary に足す。
func (reader *openVPNConfigReader) readDirective(words []string, lineNumber int) error {
	words = withoutSetenvOpt(words)
	if len(words) == 0 {
		return nil
	}
	name, arguments := words[0], words[1:]
	if reason, refused := openVPNDirectiveReason(name, arguments); refused {
		return configLineError(reason, lineNumber, reportedOpenVPNDirective(name))
	}
	if windowsOnlyOpenVPNDirectives[name] && !slices.Contains(reader.summary.WindowsOnly, name) {
		reader.summary.WindowsOnly = append(reader.summary.WindowsOnly, name)
	}
	switch name {
	case "client", "tls-client":
		reader.isClient = true
	case "auth-user-pass":
		reader.summary.AsksCredentials = true
	case "remote":
		return reader.addRemote(arguments, lineNumber)
	}
	return nil
}

// addRemote は、remote の行のサーバーを覚える。
func (reader *openVPNConfigReader) addRemote(arguments []string, lineNumber int) error {
	if len(arguments) == 0 || validateServerName(openVPNConfigField, arguments[0]) != nil {
		return configLineError(ReasonFormat, lineNumber, "remote")
	}
	reader.remotes++
	if reader.remotes > maxOpenVPNRemotes {
		failure := configLineError(ReasonTooMany, lineNumber, "remote")
		failure.Limit = maxOpenVPNRemotes
		return failure
	}
	server := arguments[0]
	if !reader.seen[server] {
		reader.seen[server] = true
		reader.summary.Servers = append(reader.summary.Servers, server)
	}
	return nil
}

// openVPNDirectiveReason は、指示を断るなら、その理由を返す。
func openVPNDirectiveReason(name string, arguments []string) (Reason, bool) {
	if reason, refused := refusedOpenVPNDirectives[name]; refused {
		return reason, true
	}
	if strings.HasPrefix(name, openVPNManagementPrefix) {
		return ReasonDecidedBySshc, true
	}
	switch name {
	case "dev":
		return ReasonDecidedBySshc, len(arguments) > 0 && !tunDevice.MatchString(arguments[0])
	case "dev-type":
		return ReasonDecidedBySshc, len(arguments) > 0 && arguments[0] != "tun"
	case "http-proxy":
		// http-proxy <サーバー> <ポート> [<ファイル>|auto|auto-nct] [<認証方式>]
		return ReasonFileReference, len(arguments) >= 3 && !httpProxyAutoCredentials[arguments[2]]
	case "socks-proxy":
		// socks-proxy <サーバー> [<ポート>] [<ファイル>]
		return ReasonFileReference, len(arguments) >= 3
	}
	acceptsValue, inlineCapable := openVPNInlineDirectives[name]
	if inlineCapable {
		return ReasonFileReference, !acceptsValue && len(arguments) > 0
	}
	if name == "setenv" {
		return ReasonUnlistedDirective, !allowedOpenVPNVariable(arguments)
	}
	return ReasonUnlistedDirective, !isAllowedOpenVPNDirective(name)
}

// reportedOpenVPNDirective は、断った行について応答に載せる指示の名前を返す。表に無い
// 語は、設定ファイルのシークレット（行に紛れた鍵など）でありうるので載せない。
func reportedOpenVPNDirective(name string) string {
	if _, refused := refusedOpenVPNDirectives[name]; refused {
		return name
	}
	if _, inlineCapable := openVPNInlineDirectives[name]; inlineCapable {
		return name
	}
	if isAllowedOpenVPNDirective(name) || strings.HasPrefix(name, openVPNManagementPrefix) {
		return name
	}
	return ""
}

// withoutSetenvOpt は、`setenv opt` の頭を外す。OpenVPN は、この頭の付いた指示を、
// 知らない指示でも断らずに、ふつうの指示として使う（add_option）。頭を外して確かめ
// ないと、`setenv opt up …` が素通りする。
func withoutSetenvOpt(words []string) []string {
	for len(words) >= 2 && words[0] == "setenv" && words[1] == "opt" {
		words = words[2:]
		if len(words) > 0 {
			words[0] = withoutDoubleDash(words[0])
		}
	}
	return words
}

// withoutDoubleDash は、指示の頭の `--` を外す（bypass_doubledash）。設定ファイルでは
// `--up` も `up` と同じ指示である。
func withoutDoubleDash(word string) string {
	if len(word) >= 3 && strings.HasPrefix(word, "--") {
		return word[2:]
	}
	return word
}

// inlineTag は、行が <tag> だけなら、その tag を返す（check_inline_file）。
func inlineTag(words []string) (string, bool) {
	if len(words) != 1 {
		return "", false
	}
	word := words[0]
	if len(word) < 2 || word[0] != '<' || word[len(word)-1] != '>' {
		return "", false
	}
	return word[1 : len(word)-1], true
}

// openVPNSpaces は、OpenVPN が空白とみなす字である（C の isspace）。
const openVPNSpaces = " \t\n\v\f\r"

func isOpenVPNSpace(character byte) bool {
	return character == 0 || strings.IndexByte(openVPNSpaces, character) >= 0
}

// openVPNWordState は、1行を語に分けるあいだの状態である（parse_line の STATE_*）。
type openVPNWordState int

const (
	betweenWords openVPNWordState = iota
	inUnquotedWord
	inDoubleQuotedWord
	inSingleQuotedWord
)

// splitOpenVPNLine は、1行を語に分ける。OpenVPN の parse_line と同じ規則で読む。
//
//   - 語は空白で区切る。二重引用符と一重引用符で空白を含められる。
//   - バックスラッシュは、一重引用符の外で、次の字（\、"、空白）をそのまま使わせる。
//     それ以外の字の前のバックスラッシュは誤りである。
//   - 語の始まりの位置にある # と ; から先は注釈である。
//
// 読めない行（閉じていない引用符など）は false を返す。OpenVPN もその行を使わない。
func splitOpenVPNLine(line []byte) ([]string, bool) {
	var words []string
	var word []byte
	state := betweenWords
	backslash := false
	// 行の終わりは NUL として扱い、読みかけの語を閉じる（C の文字列の終わり）。
	for index := 0; index <= len(line); index++ {
		var in byte
		if index < len(line) {
			in = line[index]
		}
		if !backslash && in == '\\' && state != inSingleQuotedWord {
			backslash = true
			continue
		}
		var out byte
		done := false
		switch state {
		case betweenWords:
			if !isOpenVPNSpace(in) {
				if in == ';' || in == '#' {
					return words, true
				}
				switch {
				case !backslash && in == '"':
					state = inDoubleQuotedWord
				case !backslash && in == '\'':
					state = inSingleQuotedWord
				default:
					out, state = in, inUnquotedWord
				}
			}
		case inUnquotedWord:
			if !backslash && isOpenVPNSpace(in) {
				done = true
			} else {
				out = in
			}
		case inDoubleQuotedWord:
			if !backslash && in == '"' {
				done = true
			} else {
				out = in
			}
		case inSingleQuotedWord:
			if in == '\'' {
				done = true
			} else {
				out = in
			}
		}
		if done {
			words = append(words, string(word))
			word, state = word[:0], betweenWords
		}
		if backslash && out != 0 && out != '\\' && out != '"' && !isOpenVPNSpace(out) {
			return nil, false
		}
		backslash = false
		if out != 0 {
			word = append(word, out)
		}
		if len(words) >= maxOpenVPNParameters {
			return words, true
		}
	}
	return words, state == betweenWords
}
