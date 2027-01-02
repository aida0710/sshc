package effective

import (
	"slices"
	"strings"

	"sshc/internal/config"
)

// ScanForConnection は、alias へ接続するときに実行されうるディレクティブを集める。alias に適用されうるもの
// （ScanForAlias）に、途中の踏み台へ接続するために実行する ProxyCommand を加える。接続の前の確認は、この一覧を見せる。
//
// 自身の ProxyCommand で接続する踏み台は、このマシンから最初に接続するものだけである。ProxyJump に並べた 2 つ目からの
// 踏み台へは、手前の踏み台を通って接続する（sshclient の targetBuilder.build と同じ）。
func ScanForConnection(graph *config.Graph, alias string, facts LocalFacts) Report {
	report := ScanForAlias(graph, alias)
	connected, resolution := Hop{Host: alias}, Resolve(graph, alias, facts)
	// 踏み台が循環する設定では接続できない。たどる段数は、接続と同じ上限で止める。
	for range MaxJumpDepth {
		first, jumps := firstJumpHost(connected, resolution.Values)
		if !jumps {
			break
		}
		connected, resolution = first, Resolve(graph, first.Host, facts)
		// 行き先と踏み台の両方に効く `Host *` の行は、1 つだけ挙げる。
		if command, runs := usedProxyCommand(resolution); runs && !slices.Contains(report.Directives, command) {
			report.Directives = append(report.Directives, command)
		}
	}
	return report
}

// firstJumpHost は、connected へ接続するときに、その手前で最初に接続する踏み台を返す。values は connected の設定である。
// 読めない ProxyJump は接続が断るので、踏み台が無いものとして扱う。
func firstJumpHost(connected Hop, values Values) (Hop, bool) {
	chain, err := ParseChain(values.First("proxyjump"))
	if err != nil || len(chain.Hops) == 0 {
		return Hop{}, false
	}
	target := TokenTarget{
		Alias: connected.Host, HostName: values.First("hostname"), Port: values.First("port"), RemoteUser: values.First("user"),
	}
	if connected.UserExplicit {
		target.RemoteUser = connected.User
	}
	if connected.PortExplicit {
		target.Port = connected.Port
	}
	first, err := chain.Hops[0].ExpandTokens(target)
	return first, err == nil
}

// usedProxyCommand は、resolution の設定で接続するときに実行する ProxyCommand を返す。
func usedProxyCommand(resolution Resolution) (Executable, bool) {
	command := resolution.Values.First("proxycommand")
	if command == "" || strings.EqualFold(command, "none") {
		return Executable{}, false
	}
	accepted := whereAccepted(resolution, "proxycommand")
	used := executableDirectives["proxycommand"]
	used.Command = strings.Join(accepted.Values, " ")
	used.Path, used.Line, used.Condition = accepted.Path, accepted.Line, accepted.Condition
	return used, true
}
