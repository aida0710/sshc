package effective_test

import (
	"path/filepath"
	"strings"
	"testing"

	"sshc/internal/effective"
)

func codesOf(complexities []effective.Complexity) map[string]effective.Complexity {
	byCode := make(map[string]effective.Complexity, len(complexities))
	for _, complexity := range complexities {
		byCode[complexity.Code] = complexity
	}
	return byCode
}

func TestProjectAttributesTheFirstValueOfEachKeyword(t *testing.T) {
	defaults := filepath.Join(testRoot, "conf.d", "10-defaults.conf")
	graph := graphFor(t, map[string]string{
		testConfig: "Include conf.d/*.conf\n" +
			"Host bastion\n" +
			"\tHostName 203.0.113.10\n" +
			"\tPort 2222\n",
		defaults: "Host bastion\n" +
			"\tPort 9999\n" +
			"\tUser ops\n",
	})

	projection := effective.Project(graph, "bastion")

	hostName, ok := effective.WinningSource(projection, "hostname")
	if !ok || hostName.Value != "203.0.113.10" || hostName.Path != testConfig || hostName.Line != 3 {
		t.Fatalf("hostname source = %#v, ok = %v", hostName, ok)
	}
	if hostName.Condition != "Host bastion" || hostName.Kind != effective.SourceExact || !hostName.Winner {
		t.Errorf("hostname source = %#v", hostName)
	}

	// Include が 1 行目にあり、Host ブロックはその下にあるので、OpenSSH は Port 2222 に
	// たどり着く前に conf.d/10-defaults.conf の全体を読む。最初の値が勝つので 9999 が
	// 勝者である。ファイル順は読み込み順ではなく、この表明は以前これと逆のことを
	// 言っていた。
	port, _ := effective.WinningSource(projection, "port")
	if port.Value != "9999" || port.Path != defaults {
		t.Errorf("OpenSSH keeps the first value it read: %#v", port)
	}
	user, ok := effective.WinningSource(projection, "user")
	if !ok || user.Value != "ops" || user.Path != defaults {
		t.Errorf("user source = %#v", user)
	}

	losers := 0
	for _, source := range projection.Sources {
		if !source.Winner {
			losers++
		}
	}
	if losers != 1 {
		t.Errorf("the overridden Port must still be listed once: %#v", projection.Sources)
	}
	if len(projection.Complexities) == 0 {
		t.Error("two Host blocks claiming the same alias is not a simple projection")
	}
	if _, ok := codesOf(projection.Complexities)[effective.ComplexityDuplicateAlias]; !ok {
		t.Errorf("complexities = %#v", projection.Complexities)
	}
}

// 古い名前で書いた行も、今の名前の行と先勝ちを争う。両方を採用と示すと、効いていない行を直すことになる。
func TestProjectCountsARetiredKeywordAndItsCurrentNameAsOneSetting(t *testing.T) {
	graph := graphFor(t, map[string]string{
		testConfig: "Host dunlin\n" +
			"\tChallengeResponseAuthentication no\n" +
			"\tKbdInteractiveAuthentication yes\n",
	})

	projection := effective.Project(graph, "dunlin")

	if len(projection.Sources) != 2 {
		t.Fatalf("sources = %#v, want both lines", projection.Sources)
	}
	if !projection.Sources[0].Winner || projection.Sources[1].Winner {
		t.Errorf("sources = %#v, want only the first line to win", projection.Sources)
	}
}

func TestProjectFlagsWildcardNegationAndMatchAsComplexExternalRules(t *testing.T) {
	graph := graphFor(t, map[string]string{
		testConfig: "Host !legacy *.internal\n" +
			"\tUser ops\n" +
			"Match host db user ops\n" +
			"\tIdentityAgent none\n" +
			"Host *\n" +
			"\tServerAliveInterval 30\n",
	})

	projection := effective.Project(graph, "db.internal")
	codes := codesOf(projection.Complexities)
	for _, code := range []string{
		effective.ComplexityWildcardPattern,
		effective.ComplexityNegatedPattern,
		effective.ComplexityMatchBlock,
	} {
		if _, ok := codes[code]; !ok {
			t.Errorf("missing complexity %q in %#v", code, projection.Complexities)
		}
	}
	if user, ok := effective.WinningSource(projection, "user"); !ok || user.Kind != effective.SourceWildcard {
		t.Errorf("user source = %#v, ok = %v", user, ok)
	}
	if _, ok := effective.WinningSource(projection, "identityagent"); ok {
		t.Error("a Match block must not contribute a projected value")
	}
	if interval, ok := effective.WinningSource(projection, "serveraliveinterval"); !ok || interval.Value != "30" {
		t.Errorf("Host * still contributes a value: %#v", interval)
	}

	excluded := effective.Project(graph, "legacy")
	if _, ok := effective.WinningSource(excluded, "user"); ok {
		t.Error("a negated pattern must exclude the block")
	}
}

func TestProjectReportsUnresolvedIncludesInsteadOfInventingValues(t *testing.T) {
	graph := graphFor(t, map[string]string{
		testConfig: "Include %h/from-hostname.conf\nHost bastion\n\tUser ops\n",
	})

	projection := effective.Project(graph, "bastion")
	if _, ok := codesOf(projection.Complexities)[effective.ComplexityUnresolvedInclude]; !ok {
		t.Fatalf("complexities = %#v", projection.Complexities)
	}
	if len(projection.Complexities) == 0 {
		t.Error("an unresolved Include is not a simple projection")
	}
}

// 綴りの誤りを Include の問題と説明すると、書いたユーザーは無関係の Include を調べることになる。
func TestAMisspelledKeywordIsReportedAsThatLineAndNotAsAnInclude(t *testing.T) {
	graph := graphFor(t, map[string]string{
		testConfig: "Host pelican\n\tHostNmae 192.0.2.7\n",
	})

	reported := map[string][]effective.Complexity{
		"Project": effective.Project(graph, "pelican").Complexities,
		"Resolve": effective.Resolve(graph, "pelican", effective.LocalFacts{}).Notes,
	}
	for reader, notes := range reported {
		codes := codesOf(notes)
		if include, ok := codes[effective.ComplexityUnresolvedInclude]; ok {
			t.Errorf("%s blamed an Include for a misspelled keyword: %#v", reader, include)
		}
		misspelled, ok := codes[effective.ComplexityUnknownDirective]
		if !ok || misspelled.Detail != "HostNmae" || misspelled.Path != testConfig || misspelled.Line != 2 {
			t.Errorf("%s notes = %#v, want the misspelled line itself", reader, notes)
		}
	}
}

// OpenSSH が読めない値は、設定ファイルの誤りとして知らせる。どの接続先の値の説明にも「読めない Include がある」と
// 付けると、書いたユーザーは無関係の Include を調べることになる。
func TestAValueOpenSSHCannotReadDoesNotMarkTheValuesOfAConnection(t *testing.T) {
	graph := graphFor(t, map[string]string{testConfig: "Host pelican\n\tHostName 192.0.2.7\n\tBatchMode on\n"})

	if notes := effective.Project(graph, "pelican").Complexities; len(notes) != 0 {
		t.Errorf("complexities = %#v, want none", notes)
	}
}

// OpenSSH は IdentityFile を積み上げる。最初の 1 つだけを勝たせると、2 行目を
// 書いたユーザーには「この行は効いていない」と表示されることになる。
//
// 累積キーワードの射影が解決処理と同じ規則を使用することを検証する。
func TestProjectKeepsEveryValueOfACumulativeKeyword(t *testing.T) {
	graph := graphFor(t, map[string]string{
		testConfig: "Host bastion\n" +
			"\tIdentityFile ~/.ssh/a\n" +
			"\tIdentityFile ~/.ssh/b\n" +
			"\tUser first\n" +
			"\tUser second\n",
	})

	projection := effective.Project(graph, "bastion")
	winners := map[string][]string{}
	for _, source := range projection.Sources {
		if source.Winner {
			winners[strings.ToLower(source.Keyword)] = append(
				winners[strings.ToLower(source.Keyword)], source.Value)
		}
	}
	if len(winners["identityfile"]) != 2 {
		t.Errorf("identityfile winners = %#v, want both lines", winners["identityfile"])
	}
	// 先勝ちのキーワードは 1 つだけが勝つ。こちらの規則は変わらない。
	if len(winners["user"]) != 1 || winners["user"][0] != "first" {
		t.Errorf("user winners = %#v, want only the first", winners["user"])
	}
}

func TestCumulativeNamesOnlyTheKeywordsOpenSSHAccumulates(t *testing.T) {
	for _, keyword := range []string{"IdentityFile", "certificatefile", "LocalForward", "SendEnv"} {
		if !effective.IsCumulative(keyword) {
			t.Errorf("Cumulative(%q) = false", keyword)
		}
	}
	// SetEnv はここにある。実機の ssh -G は、二行書くと最初の行しか出力しない
	//複数の変数は `SetEnv ONE=1 TWO=2` と一行に並べる。
	for _, keyword := range []string{"User", "Port", "HostName", "ProxyJump", "SetEnv"} {
		if effective.IsCumulative(keyword) {
			t.Errorf("Cumulative(%q) = true", keyword)
		}
	}
}

// groups file の Host 行は、sshc がメンバーへグループの共通設定を足すために書いたもので、
// alias の 2 つ目の宣言ではない。Project と Resolve のどちらもそれを重複として数えず、
// 値の出所には並べる。ユーザーが書いた本当の重複は、今までどおり数える。
func TestTheGroupsFileDoesNotCountAsDeclaringTheAlias(t *testing.T) {
	groupsFile := filepath.Join(testRoot, "groups.sshc.conf")
	resolver := resolverFor(map[string]string{
		testConfig: "Include connections/production/*.conf\nInclude groups.sshc.conf\n" +
			"Host web-01\n\tUser someone-else\n",
		filepath.Join(testRoot, "connections", "production", "db.conf"):  "Host db-primary\n\tHostName 203.0.113.20\n",
		filepath.Join(testRoot, "connections", "production", "web.conf"): "Host web-01\n\tHostName 203.0.113.30\n",
		groupsFile: "Host db-primary web-01\n\tUser ops\n",
	})
	resolver.GroupsFile = func() string { return groupsFile }
	graph := resolveWith(t, resolver)

	member := effective.Project(graph, "db-primary")
	if duplicate, reported := codesOf(member.Complexities)[effective.ComplexityDuplicateAlias]; reported {
		t.Errorf("Project reported the groups file as a duplicate: %#v", duplicate)
	}
	if user, ok := effective.WinningSource(member, "user"); !ok || user.Value != "ops" || user.Path != groupsFile {
		t.Errorf("user source = %#v, want ops from the groups file", user)
	}
	if duplicate, reported := codesOf(effective.Resolve(graph, "db-primary", resolveFacts()).Notes)[effective.ComplexityDuplicateAlias]; reported {
		t.Errorf("Resolve reported the groups file as a duplicate: %#v", duplicate)
	}

	var duplicates []effective.Complexity
	for _, complexity := range effective.Project(graph, "web-01").Complexities {
		if complexity.Code == effective.ComplexityDuplicateAlias {
			duplicates = append(duplicates, complexity)
		}
	}
	if len(duplicates) != 1 || duplicates[0].Path != testConfig {
		t.Errorf("web-01 duplicates = %#v, want only the block the user wrote in config", duplicates)
	}
}

func TestProjectCountsOnlyBlocksThatNameTheAliasAsDuplicates(t *testing.T) {
	graph := graphFor(t, map[string]string{
		testConfig: "Host db\n\tUser ops\nHost *\n\tPort 2022\n",
	})
	// `Host *` also applies to db, but it does not claim the name. Resolve
	// already reports it this way; the diagnostics projection must agree.
	if _, duplicated := codesOf(effective.Project(graph, "db").Complexities)[effective.ComplexityDuplicateAlias]; duplicated {
		t.Fatal("a catch-all block was reported as a duplicate alias")
	}
	duplicated := graphFor(t, map[string]string{
		testConfig: "Host db\n\tUser ops\nHost db\n\tPort 2200\n",
	})
	if _, reported := codesOf(effective.Project(duplicated, "db").Complexities)[effective.ComplexityDuplicateAlias]; !reported {
		t.Fatal("two blocks naming the alias were not reported")
	}
}
