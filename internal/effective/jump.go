package effective

import (
	"errors"
	"net/url"
	"strings"

	"sshc/internal/config"
)

const (
	// DefaultPort は、Port が書かれていない接続先と、ポート指定のない ProxyJump の
	// ホップに OpenSSH が使うポート。
	DefaultPort = "22"
	// MaxJumpDepth は、入れ子になった ProxyJump をどこまでたどるかを制限する。
	MaxJumpDepth = 8
	// MaxRouteStages は、展開されたルートひとつが含みうるホップ数を制限する。
	//
	// MaxJumpDepth だけでは走査は制限されない。カンマ区切りリストの
	// 長さには上限が無いからである。この上限で止められたルートは
	// ComplexityJumpDepth を報告する。
	MaxRouteStages = 256
	// jumpDisabled は、ProxyJump を無効にするリテラル。
	jumpDisabled = "none"
	// sshURIScheme は、行き先を URI で書くときの先頭である。OpenSSH は小文字だけを読む。
	sshURIScheme = "ssh://"
)

// ErrInvalidJump は、このエンジンが解釈を拒む ProxyJump の値を報告する。
var ErrInvalidJump = errors.New("ProxyJump value is not a valid destination list")

// Hop は ProxyJump リストの行き先ひとつ。UserExplicit と PortExplicit は、その値が
// リスト自体から来たのかを記録する。リストに書かれた値は、そのホップ自身の設定に
// 勝つからである。
type Hop struct {
	Raw          string
	User         string
	Host         string
	Port         string
	UserExplicit bool
	PortExplicit bool
}

// Chain は解析済みの ProxyJump の値。
type Chain struct {
	Raw      string
	Disabled bool
	Hops     []Hop
}

// proxyTokens は、OpenSSH が ProxyJump と ProxyCommand に許すトークンである。
//
// ssh_config(5) の TOKENS が「ProxyCommand and ProxyJump accept the tokens
// %%, %h, %n, %p, and %r」と言っている。いずれも最終的な行き先の値を指す
// 手前のホップではない。
//
// 二つで一つの規則である。同じ文が両方を指定しているので、別々の表を
// 持たない。
const proxyTokens = "hnpr"

// ExpandProxyTokens は、ProxyJump と ProxyCommand の値のトークンを展開する。
//
// 解決器はここを生のまま返す。`ssh -G` がそうするからであり、この製品が
// 設定について報告する値は ssh の報告と一致していなければならない。OpenSSH が
// これを展開するのは接続する瞬間なので、展開するのも接続する側である。
//
// 展開しないと、`ProxyJump %r@gateway` は「%r という名前のユーザー」として
// ゲートウェイに認証を試みることになる。publickey は当然通らず、残る方式も
// 無いので、ハンドシェイクはそこで終わる。実際そうなっていた。ProxyCommand なら、
// `%h` を持ったままの表記がそのままプログラムの引数になる。
//
// 許した 5 つ以外は拒む。展開できないまま残せば、その文字列がユーザー名や
// ホスト名やコマンドの引数としてそのまま使われる。
func ExpandProxyTokens(raw string, target TokenTarget) (string, error) {
	if !usesOnlyTokens(raw, proxyTokens) {
		return "", ErrUnknownToken
	}
	// どちらもローカルの事実（%u、%d、%i、%l）を受け取らない。空の
	// LocalFacts を渡すのは、上の検査がそれらを既に拒しているからである。
	return ExpandTokens(raw, LocalFacts{}, target)
}

// ParseChain は、単一またはカンマ区切りの ProxyJump 値を読む。
func ParseChain(raw string) (Chain, error) {
	chain := Chain{Raw: raw}
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return chain, nil
	}
	if strings.EqualFold(trimmed, jumpDisabled) {
		chain.Disabled = true
		return chain, nil
	}

	for _, element := range strings.Split(trimmed, ",") {
		hop, err := parseHop(strings.TrimSpace(element))
		if err != nil {
			return Chain{}, err
		}
		chain.Hops = append(chain.Hops, hop)
	}
	return chain, nil
}

// parseHop は、行き先ひとつを読む。[user@]host[:port] と、ssh://[user@]host[:port] の 2 つの書き方がある。
func parseHop(element string) (Hop, error) {
	hop := Hop{Raw: element, Port: DefaultPort}
	destination := element
	if uri, written := strings.CutPrefix(element, sshURIScheme); written {
		if user, rest, found := strings.Cut(uri, "@"); found {
			decoded, err := sshURIUser(user)
			if err != nil {
				return Hop{}, err
			}
			hop.User, hop.UserExplicit = decoded, true
			uri = rest
		}
		destination = strings.TrimSuffix(uri, "/")
		// ユーザー名の中の @ は %40 と書く。
		if strings.Contains(destination, "@") {
			return Hop{}, ErrInvalidJump
		}
	} else if at := strings.LastIndex(element, "@"); at >= 0 {
		hop.User, hop.UserExplicit = element[:at], true
		destination = element[at+1:]
	}
	if hop.UserExplicit && hop.User == "" {
		return Hop{}, ErrInvalidJump
	}
	// ホスト名もポートも / を含まない。残っていれば、パスの付いた URI か、ssh:// ではない URI である。
	if strings.Contains(destination, "/") {
		return Hop{}, ErrInvalidJump
	}
	return hop.at(destination)
}

// sshURIUser は、ssh:// の @ の手前からユーザー名を読む。; から後ろは接続のパラメーターで、OpenSSH は読み飛ばす。
func sshURIUser(userInfo string) (string, error) {
	encoded, _, _ := strings.Cut(userInfo, ";")
	user, err := url.QueryUnescape(encoded)
	if err != nil {
		return "", ErrInvalidJump
	}
	return user, nil
}

// at は、hop の行き先を destination（host[:port]。IPv6 のアドレスにポートを付けるときは [ ] で囲む）にして返す。
func (hop Hop) at(destination string) (Hop, error) {
	if bracketed, found := strings.CutPrefix(destination, "["); found {
		host, remainder, closed := strings.Cut(bracketed, "]")
		if !closed {
			return Hop{}, ErrInvalidJump
		}
		hop.Host = host
		if remainder != "" {
			port, found := strings.CutPrefix(remainder, ":")
			if !found {
				return Hop{}, ErrInvalidJump
			}
			hop.Port, hop.PortExplicit = port, true
		}
	} else if colon := strings.LastIndex(destination, ":"); colon >= 0 && !strings.Contains(destination[:colon], ":") {
		hop.Host = destination[:colon]
		hop.Port, hop.PortExplicit = destination[colon+1:], true
	} else {
		hop.Host = destination
	}
	if hop.Host == "" || hop.Port == "" {
		return Hop{}, ErrInvalidJump
	}
	return hop, nil
}

// ExpandTokens は、行き先に書かれたトークンを展開した Hop を返す。値を読んだあとに展開するので、ssh:// の
// %40 のような符号をトークンと読み違えない。
func (hop Hop) ExpandTokens(target TokenTarget) (Hop, error) {
	for _, field := range []*string{&hop.User, &hop.Host, &hop.Port} {
		expanded, err := ExpandProxyTokens(*field, target)
		if err != nil {
			return Hop{}, err
		}
		*field = expanded
	}
	return hop, nil
}

// Stage はルートのホップひとつ。API と UI が再帰型を必要としないよう平坦化してある。
// Depth は、対象自身の ProxyJump リストについては 0。自身の ProxyJump を持つ踏み台
// ホストは、次の深さに段を寄与する。
type Stage struct {
	Order    int
	Depth    int
	Parent   string
	Hop      Hop
	Hostname string
	User     string
	Port     string
	Complex  bool
}

// ExpandRoute は、alias とその中のすべての踏み台ホストの ProxyJump 連鎖を展開する。
// これにより、最初のホップだけでなくルートの全体を表示できる。
//
// 接続先の値は Match ブロックを評価する Resolve から取る。出所を示す Project は
// Match を適用しないため、実際に接続するルートの計算には使用しない。
func ExpandRoute(graph *config.Graph, alias string, facts LocalFacts) ([]Stage, []Complexity) {
	walk := routeWalk{
		graph:     graph,
		facts:     facts,
		ancestors: map[string]bool{strings.ToLower(alias): true},
	}
	return walk.expand(alias, 0)
}

// routeWalk は、ExpandRoute 一回分の状態を運ぶ。
//
// ancestors は、開始 alias から、いま展開しているホップまでのルート上にある alias を
// ちょうど保持し、走査が戻るときに巻き戻される。循環とは、自分自身のルート上に再び
// 現れるホップのことだ。永久に再帰しうるのはそれだけだからである。別の枝を通って
// 再び到達される踏み台ホストは普通の形であり、そこでも
// 展開される。
type routeWalk struct {
	graph     *config.Graph
	facts     LocalFacts
	ancestors map[string]bool
	order     int
}

func (w *routeWalk) expand(alias string, depth int) ([]Stage, []Complexity) {
	resolution := Resolve(w.graph, alias, w.facts)
	// 解決を諦めたことを、ルートが無いことにしない。Match exec を含む設定は
	// 値を出さない。暗黙に空のルートを返せば、画面は「踏み台を通らない」と言う。
	if len(resolution.Refusals) > 0 {
		return nil, []Complexity{{
			Code:   ComplexityJumpUnresolved,
			Path:   resolution.Refusals[0].Path,
			Line:   resolution.Refusals[0].Line,
			Detail: resolution.Refusals[0].Detail,
		}}
	}
	raw := resolution.Values.First("proxyjump")
	if raw == "" {
		return nil, nil
	}
	where := whereAccepted(resolution, "proxyjump")
	chain, err := ParseChain(raw)
	if err != nil {
		return nil, []Complexity{{
			Code:   ComplexityJumpInvalid,
			Path:   where.Path,
			Line:   where.Line,
			Detail: raw,
		}}
	}
	if chain.Disabled {
		return nil, nil
	}
	if depth >= MaxJumpDepth {
		return nil, []Complexity{{
			Code:   ComplexityJumpDepth,
			Path:   where.Path,
			Line:   where.Line,
			Detail: "the jump route is deeper than this engine follows",
		}}
	}

	var stages []Stage
	var complexities []Complexity
	for index, hop := range chain.Hops {
		if w.order >= MaxRouteStages {
			complexities = append(complexities, Complexity{
				Code:   ComplexityJumpDepth,
				Path:   where.Path,
				Line:   where.Line,
				Detail: "the jump route has more hops than this engine follows",
			})
			break
		}

		hopResolution := Resolve(w.graph, hop.Host, w.facts)
		w.order++
		stage := Stage{
			Order:  w.order,
			Depth:  depth,
			Parent: alias,
			Hop:    hop,
			// リストに書かれた値は、そのホップ自身の設定に勝つ。OpenSSH が
			// そうする。書かれていなければ、解決した値が結果である。
			Hostname: hop.Host,
			User:     hop.User,
			Port:     hop.Port,
			// 印は残す。値は確定していても、同じ alias を二つのブロックが
			// 主張しているようなことは、書いたユーザー本人には見えていない。
			Complex: len(hopResolution.Notes) > 0 || len(hopResolution.Refusals) > 0,
		}
		if len(hopResolution.Refusals) == 0 {
			stage.Hostname = valueOr(hopResolution.Values, "hostname", hop.Host)
			if !hop.UserExplicit {
				stage.User = valueOr(hopResolution.Values, "user", hop.User)
			}
			if !hop.PortExplicit {
				stage.Port = valueOr(hopResolution.Values, "port", hop.Port)
			}
		}
		stages = append(stages, stage)
		// 手前の踏み台を通って着くホップでは、そのホップ自身の ProxyJump を使わない（sshclient の
		// targetBuilder.build と同じ）。
		if index > 0 {
			continue
		}

		lowered := strings.ToLower(hop.Host)
		if w.ancestors[lowered] {
			complexities = append(complexities, Complexity{
				Code:   ComplexityJumpCycle,
				Path:   where.Path,
				Line:   where.Line,
				Detail: hop.Host + " already appears earlier in this route",
			})
			continue
		}
		w.ancestors[lowered] = true
		nestedStages, nestedComplexities := w.expand(hop.Host, depth+1)
		delete(w.ancestors, lowered)
		stages = append(stages, nestedStages...)
		complexities = append(complexities, nestedComplexities...)
	}
	return stages, complexities
}

// whereAccepted は、そのキーワードを採用した行の場所を返す。
//
// 値と場所を別々に歩かない。Resolve は採用した行をそのまま持っているので、
// 印に添える表記と行番号はそこから取る。
func whereAccepted(resolution Resolution, keyword string) Accepted {
	for _, accepted := range resolution.Accepted {
		if strings.EqualFold(accepted.Keyword, keyword) {
			return accepted
		}
	}
	return Accepted{}
}
