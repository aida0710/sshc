package sshclient

import (
	"math"
	"strconv"
	"strings"
	"time"

	"sshc/internal/effective"
)

// configTimeUnits は、ssh_config の時間の値が使う単位である（ssh_config(5) が参照する sshd_config(5) の TIME FORMATS）。
var configTimeUnits = map[byte]time.Duration{
	's': time.Second, 'm': time.Minute, 'h': time.Hour, 'd': 24 * time.Hour, 'w': 7 * 24 * time.Hour,
}

// maxConfigTime は、OpenSSH が受け付ける時間の上限である。OpenSSH は秒を int で持ち、溢れる値を断る。
const maxConfigTime = math.MaxInt32 * time.Second

// parseConfigTime は、ssh_config の時間の値を読む。
//
// `90`、`90s`、`1m30s` のように、数と単位の組を続けて書ける。単位の無い数は秒である（OpenSSH の convtime）。
// none は 0 にする。OpenSSH が断る値では false を返す。
func parseConfigTime(value string) (time.Duration, bool) {
	if value == "none" {
		return 0, true
	}
	var total time.Duration
	rest := value
	for rest != "" {
		digits := len(rest) - len(strings.TrimLeft(rest, "0123456789"))
		count, err := strconv.ParseInt(rest[:digits], 10, 32)
		if err != nil {
			return 0, false
		}
		unit := time.Second
		rest = rest[digits:]
		if rest != "" {
			known := false
			if unit, known = configTimeUnits[strings.ToLower(rest[:1])[0]]; !known {
				return 0, false
			}
			rest = rest[1:]
		}
		if time.Duration(count) > (maxConfigTime-total)/unit {
			return 0, false
		}
		total += time.Duration(count) * unit
	}
	return total, value != ""
}

// configTime は、keyword の時間を返す。書かれていないか読めなければ fallback を返し、読めなかったことは notice に
// する。時間の書き方ひとつで接続できなくする理由は無いが、効いていないことは伝える。
func configTime(values effective.Values, keyword string, fallback time.Duration) (time.Duration, []Notice) {
	written := values.All(keyword)
	if len(written) == 0 {
		return fallback, nil
	}
	parsed, ok := parseConfigTime(written[0])
	if !ok {
		return fallback, []Notice{unreadableNumberNotice(keyword, written[0])}
	}
	return parsed, nil
}

// configCount は、keyword の回数を返す。書かれていないときと読めないときは configTime と同じに扱う。
func configCount(values effective.Values, keyword string, fallback int) (int, []Notice) {
	written := values.All(keyword)
	if len(written) == 0 {
		return fallback, nil
	}
	parsed, err := strconv.Atoi(written[0])
	if err != nil || parsed < 0 {
		return fallback, []Notice{unreadableNumberNotice(keyword, written[0])}
	}
	return parsed, nil
}

func unreadableNumberNotice(keyword, written string) Notice {
	return Notice{Keyword: keyword, Detail: "sshc cannot read this value, so it uses its default: " + written}
}
