package config

import (
	"regexp"
	"strconv"
	"strings"

	"sshc/internal/sshmatch"
)

// valueForm は、OpenSSH が値を読むときの形である。
type valueForm int

const (
	// portForm は、1〜65535 の数か、TCP のサービスの名前である（readconf.c の oPort、misc.c の a2port）。
	portForm valueForm = iota + 1
	// countForm は、0 以上の整数である（readconf.c の parse_int、misc.c の atoi_err）。
	countForm
	// timeForm は、none か、1h30m のように単位を付けて並べた数である（readconf.c の parse_time、misc.c の convtime）。
	timeForm
	// yesNoForm は、yes・no・true・false である（readconf.c の parse_flag）。
	yesNoForm
)

// checkedValueForms は、OpenSSH が値を読めずに設定全体を読まずに止まるかを、sshc が確かめるキーワードである。
//
// 値の誤りは知らないキーワードと違い、読める行を誤りと言うおそれがある。入れるのは、決まりが上の4つの形だけで、
// `ssh -G`（OpenSSH 9.6p1 と 10.2p1）で通る値と止まる値の両方を確かめたものに限る。次のものは入れない。
//   - 独自の語を持つもの（StrictHostKeyChecking、ControlPersist など）。語はバージョンで増える
//   - ビルドの選び方で読み飛ばされるもの（GSSAPIAuthentication など）
var checkedValueForms = map[string]valueForm{
	"port": portForm,

	"canonicalizemaxdots":     countForm,
	"connectionattempts":      countForm,
	"numberofpasswordprompts": countForm,
	"serveralivecountmax":     countForm,

	"connecttimeout":      timeForm,
	"forwardx11timeout":   timeForm,
	"serveraliveinterval": timeForm,

	"batchmode":                        yesNoForm,
	"canonicalizefallbacklocal":        yesNoForm,
	"challengeresponseauthentication":  yesNoForm,
	"checkhostip":                      yesNoForm,
	"clearallforwardings":              yesNoForm,
	"compression":                      yesNoForm,
	"enablesshkeysign":                 yesNoForm,
	"exitonforwardfailure":             yesNoForm,
	"forwardx11":                       yesNoForm,
	"forwardx11trusted":                yesNoForm,
	"gatewayports":                     yesNoForm,
	"hashknownhosts":                   yesNoForm,
	"hostbasedauthentication":          yesNoForm,
	"identitiesonly":                   yesNoForm,
	"kbdinteractiveauthentication":     yesNoForm,
	"keepalive":                        yesNoForm,
	"nohostauthenticationforlocalhost": yesNoForm,
	"passwordauthentication":           yesNoForm,
	"permitlocalcommand":               yesNoForm,
	"proxyusefdpass":                   yesNoForm,
	"streamlocalbindunlink":            yesNoForm,
	"tcpkeepalive":                     yesNoForm,
	"visualhostkey":                    yesNoForm,
}

// valueErrorOf は、OpenSSH が値を読めずに止まる行の診断コードを返す。読める行と、止まるかを言い切れない行では空である。
//
// 行がどこにあるかは見ない。OpenSSH は、一致しない Host や Match の中の行の値も読む。
func (r Resolver) valueErrorOf(line Line) string {
	form, checked := checkedValueForms[sshmatch.LowerASCII(line.Keyword)]
	if !checked {
		return ""
	}
	values := line.Values()
	if len(values) == 0 || values[0] == "" {
		return DiagnosticDirectiveWithoutArgument
	}
	if r.mayRead(form, values[0]) {
		return ""
	}
	return DiagnosticInvalidValue
}

// mayRead は、OpenSSH が value を form の値として読めるかを返す。言い切れないときも真である。
func (r Resolver) mayRead(form valueForm, value string) bool {
	switch form {
	case portForm:
		return r.mayReadPort(value)
	case countForm:
		count, ok := decimal(value)
		return ok && count >= 0
	case timeForm:
		return value == "none" || lenientTime.MatchString(value)
	default:
		switch sshmatch.LowerASCII(value) {
		case "yes", "no", "true", "false":
			return true
		}
		return false
	}
}

func (r Resolver) mayReadPort(value string) bool {
	const largestPort = 65535
	if port, ok := decimal(value); ok {
		return port >= 1 && port <= largestPort
	}
	return r.IsServiceName == nil || r.IsServiceName(value)
}

// decimal は、OpenSSH の strtonum と同じく、先頭の空白と符号を許す10進数を読む。int に入らない数は読めない。
func decimal(value string) (int64, bool) {
	const intBits = 32
	number, err := strconv.ParseInt(strings.TrimLeft(value, " \t\v\f"), 10, intBits)
	return number, err == nil
}

// lenientTime は、OpenSSH のどれかのバージョンが読む時間である。数の前の空白と + は、9.6p1 が読み、10.2p1 が断る。
var lenientTime = regexp.MustCompile(`^(?:\s*\+?[0-9]+[smhdwSMHDW]?)+$`)
