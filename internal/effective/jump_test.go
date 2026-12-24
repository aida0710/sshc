package effective_test

import (
	"errors"
	"strconv"
	"strings"
	"testing"

	"sshc/internal/effective"
)

func TestParseChainReadsEveryDestinationForm(t *testing.T) {
	chain, err := effective.ParseChain("ops@edge:2201, inner ,[2001:db8::1]:2202,[2001:db8::2]")
	if err != nil {
		t.Fatalf("ParseChain = %v", err)
	}
	if len(chain.Hops) != 4 {
		t.Fatalf("hops = %#v", chain.Hops)
	}
	first := chain.Hops[0]
	if first.User != "ops" || first.Host != "edge" || first.Port != "2201" || !first.UserExplicit || !first.PortExplicit {
		t.Errorf("hop 0 = %#v", first)
	}
	second := chain.Hops[1]
	if second.Host != "inner" || second.Port != effective.DefaultPort || second.PortExplicit {
		t.Errorf("hop 1 = %#v", second)
	}
	if third := chain.Hops[2]; third.Host != "2001:db8::1" || third.Port != "2202" {
		t.Errorf("hop 2 = %#v", third)
	}
	if fourth := chain.Hops[3]; fourth.Host != "2001:db8::2" || fourth.Port != effective.DefaultPort {
		t.Errorf("hop 3 = %#v", fourth)
	}

	disabled, err := effective.ParseChain("none")
	if err != nil || !disabled.Disabled || len(disabled.Hops) != 0 {
		t.Errorf("ParseChain(none) = %#v, %v", disabled, err)
	}

	for _, invalid := range []string{"edge,,inner", "@edge", "ops@", "[2001:db8::1", "edge:"} {
		if _, err := effective.ParseChain(invalid); !errors.Is(err, effective.ErrInvalidJump) {
			t.Errorf("ParseChain(%q) = %v, want ErrInvalidJump", invalid, err)
		}
	}
}

// 期待する値は、`ssh -G`（OpenSSH 10.2p1）で確かめたもの。ただし IPv6 のアドレスの ssh:// は、OpenSSH が断る。
func TestParseChainReadsSSHURIs(t *testing.T) {
	for value, want := range map[string]effective.Hop{
		"ssh://gw":            {Host: "gw", Port: "22"},
		"ssh://gw:2222":       {Host: "gw", Port: "2222", PortExplicit: true},
		"ssh://gw:2222/":      {Host: "gw", Port: "2222", PortExplicit: true},
		"ssh://bob@gw":        {Host: "gw", Port: "22", User: "bob", UserExplicit: true},
		"ssh://bob@gw:2222":   {Host: "gw", Port: "2222", User: "bob", UserExplicit: true, PortExplicit: true},
		"ssh://bob%40x@gw":    {Host: "gw", Port: "22", User: "bob@x", UserExplicit: true},
		"ssh://bob;x=y@gw":    {Host: "gw", Port: "22", User: "bob", UserExplicit: true},
		"ssh://[2001:db8::1]": {Host: "2001:db8::1", Port: "22"},
	} {
		chain, err := effective.ParseChain(value + ",inner")
		if err != nil || len(chain.Hops) != 2 {
			t.Errorf("ParseChain(%q) = %#v, %v", value, chain, err)
			continue
		}
		want.Raw = value
		if chain.Hops[0] != want {
			t.Errorf("ParseChain(%q) = %#v, want %#v", value, chain.Hops[0], want)
		}
	}
	for _, invalid := range []string{"ssh://", "ssh://@gw", "ssh://gw/path", "ssh://bob@corp@gw", "ssh://a%zz@gw", "sftp://gw", "gw/path"} {
		if _, err := effective.ParseChain(invalid); !errors.Is(err, effective.ErrInvalidJump) {
			t.Errorf("ParseChain(%q) = %v, want ErrInvalidJump", invalid, err)
		}
	}
}

func TestExpandRouteFollowsCommaSeparatedAndNestedJumps(t *testing.T) {
	graph := graphFor(t, map[string]string{
		testConfig: "Host target\n" +
			"\tProxyJump inner,ops@edge:2201\n" +
			"Host edge\n" +
			"\tHostName 192.0.2.7\n" +
			"\tPort 22\n" +
			"Host inner\n" +
			"\tHostName 10.1.1.5\n" +
			"\tUser deploy\n" +
			"\tProxyJump edge\n",
	})

	stages, complexities := effective.ExpandRoute(graph, "target", effective.LocalFacts{})
	if len(complexities) != 0 {
		t.Fatalf("complexities = %#v", complexities)
	}
	if len(stages) != 3 {
		t.Fatalf("stages = %#v", stages)
	}

	first := stages[0]
	if first.Order != 1 || first.Depth != 0 || first.Parent != "target" {
		t.Errorf("stage 0 position = %#v", first)
	}
	if first.Hostname != "10.1.1.5" || first.User != "deploy" || first.Port != "22" {
		t.Errorf("stage 0 destination = %#v", first)
	}

	nested := stages[1]
	if nested.Depth != 1 || nested.Parent != "inner" || nested.Hostname != "192.0.2.7" {
		t.Errorf("nested stage = %#v", nested)
	}

	second := stages[2]
	if second.Depth != 0 || second.Hostname != "192.0.2.7" || second.User != "ops" || second.Port != "2201" {
		t.Errorf("stage 2 = %#v", second)
	}
}

// ssh は、2 つ目からの踏み台へ `ssh -J <手前の踏み台>` で接続する。コマンドラインの -J が、その踏み台自身の
// ProxyJump に勝つ。
func TestExpandRouteIgnoresTheProxyJumpOfAHopReachedThroughAnother(t *testing.T) {
	graph := graphFor(t, map[string]string{
		testConfig: "Host target\n\tProxyJump gw,inner\nHost inner\n\tHostName 192.0.2.5\n\tProxyJump gw\n",
	})
	stages, complexities := effective.ExpandRoute(graph, "target", effective.LocalFacts{})
	if len(complexities) != 0 || len(stages) != 2 || stages[0].Hop.Host != "gw" || stages[1].Hop.Host != "inner" {
		t.Fatalf("stages = %#v, complexities = %#v, want gw then inner", stages, complexities)
	}
}

// TestExpandRouteBoundsAWideRoute は、MaxJumpDepth が制限しない唯一の形を守る。
// カンマ区切りリストの長さには上限が無い。
func TestExpandRouteBoundsAWideRoute(t *testing.T) {
	hops := make([]string, effective.MaxRouteStages+1)
	for index := range hops {
		hops[index] = "h" + strconv.Itoa(index+2)
	}
	contents := "Host h1\n\tProxyJump " + strings.Join(hops, ",") + "\n"

	stages, complexities := effective.ExpandRoute(graphFor(t, map[string]string{testConfig: contents}), "h1", effective.LocalFacts{})
	if len(stages) > effective.MaxRouteStages {
		t.Fatalf("route expanded to %d stages, want at most %d", len(stages), effective.MaxRouteStages)
	}
	if _, ok := codesOf(complexities)[effective.ComplexityJumpDepth]; !ok {
		t.Fatalf("a route the engine stopped following must say so: %#v", complexities)
	}
}

func TestExpandRouteStopsAtACycleAndReportsInvalidValues(t *testing.T) {
	cyclic := graphFor(t, map[string]string{
		testConfig: "Host alpha\n\tProxyJump bravo\nHost bravo\n\tProxyJump alpha\n",
	})
	stages, complexities := effective.ExpandRoute(cyclic, "alpha", effective.LocalFacts{})
	if len(stages) == 0 {
		t.Fatal("a cycle must still show the hops it walked")
	}
	if _, ok := codesOf(complexities)[effective.ComplexityJumpCycle]; !ok {
		t.Fatalf("complexities = %#v", complexities)
	}

	broken := graphFor(t, map[string]string{
		testConfig: "Host alpha\n\tProxyJump ops@\n",
	})
	if _, complexities := effective.ExpandRoute(broken, "alpha", effective.LocalFacts{}); len(complexities) != 1 ||
		complexities[0].Code != effective.ComplexityJumpInvalid {
		t.Fatalf("complexities = %#v", complexities)
	}

	none := graphFor(t, map[string]string{
		testConfig: "Host alpha\n\tProxyJump none\n",
	})
	if stages, complexities := effective.ExpandRoute(none, "alpha", effective.LocalFacts{}); len(stages) != 0 || len(complexities) != 0 {
		t.Fatalf("ProxyJump none = %#v, %#v", stages, complexities)
	}
}

// 踏み台の値も Match の下から来る。
//
// ルートの展開は Project を使っていた。あれは Match ブロックを一切適用しない
// 条件が接続中の状態に依るからで、出所を並べる用途ではそれで正しい。
// だがここが応答しているのは出所ではなく、踏み台へ実際に接続する宛先である。
//
// 症状は静かである。間違った HostName と User と Port が、確定した値として
// 画面に出る。
func TestExpandRouteReadsHopValuesThroughMatchBlocks(t *testing.T) {
	graph := graphFor(t, map[string]string{
		testConfig: "Host target\n" +
			"\tProxyJump bastion\n" +
			"Match originalhost bastion\n" +
			"\tHostName 10.9.9.9\n" +
			"\tUser ops\n" +
			"\tPort 2222\n",
	})

	stages, _ := effective.ExpandRoute(graph, "target", effective.LocalFacts{})
	if len(stages) != 1 {
		t.Fatalf("stages = %#v", stages)
	}
	hop := stages[0]
	if hop.Hostname != "10.9.9.9" {
		t.Errorf("hostname = %q, want 10.9.9.9", hop.Hostname)
	}
	if hop.User != "ops" {
		t.Errorf("user = %q, want ops", hop.User)
	}
	if hop.Port != "2222" {
		t.Errorf("port = %q, want 2222", hop.Port)
	}
}

// ProxyJump そのものが Match の下に書かれていれば、ルートは存在する。
//
// Project から読んでいる間、この設定のルートは空だった。画面は
// 「踏み台を通らない」と言い、実際には通る。
func TestExpandRouteFindsAProxyJumpWrittenUnderMatch(t *testing.T) {
	graph := graphFor(t, map[string]string{
		testConfig: "Match originalhost target\n" +
			"\tProxyJump bastion\n" +
			"Host bastion\n" +
			"\tHostName 10.9.9.9\n",
	})

	stages, _ := effective.ExpandRoute(graph, "target", effective.LocalFacts{})
	if len(stages) != 1 {
		t.Fatalf("stages = %#v, want one hop through bastion", stages)
	}
	if stages[0].Hostname != "10.9.9.9" {
		t.Errorf("hostname = %q, want 10.9.9.9", stages[0].Hostname)
	}
}

// ほとんどの設定に Host * がある。それだけで行き先が分からないことにすると、分かっている踏み台まで
// 「特定できない」と出る。
func TestTheDestinationOfAHopIsKnownWhenAWildcardBlockAlsoApplies(t *testing.T) {
	stages, _ := effective.ExpandRoute(graphFor(t, map[string]string{
		testConfig: "Host pelican\n\tProxyJump bastion\nHost bastion\n\tHostName 203.0.113.10\n\tUser ops\nHost *\n\tServerAliveInterval 30\n",
	}), "pelican", effective.LocalFacts{})
	if len(stages) != 1 {
		t.Fatalf("stages = %+v, want the one hop", stages)
	}
	if stages[0].Complex || stages[0].Hostname != "203.0.113.10" || stages[0].User != "ops" {
		t.Errorf("stage = %+v, want ops@203.0.113.10 as a known destination", stages[0])
	}
}

func TestTheDestinationOfAHopIsNotKnownWhenAMatchExecCouldChangeIt(t *testing.T) {
	stages, _ := effective.ExpandRoute(graphFor(t, map[string]string{
		testConfig: "Host pelican\n\tProxyJump bastion\nMatch host bastion exec \"test -f /tmp/office\"\n\tHostName 198.51.100.7\nHost bastion\n\tHostName 203.0.113.10\n",
	}), "pelican", effective.LocalFacts{})
	if len(stages) != 1 || !stages[0].Complex {
		t.Errorf("stages = %+v, want the hop marked as not known", stages)
	}
}
