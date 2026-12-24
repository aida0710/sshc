package config

import (
	"fmt"
	"io/fs"
	"path/filepath"
	"slices"
	"testing"
)

// どのキーワードでも OpenSSH が止まる書き方の誤りと、似ているが止まらない書き方である。止まるかは `ssh -G`
// （OpenSSH 9.6p1 と 10.2p1）で確かめた。
func TestResolveReportsTheSyntaxOpenSSHStopsAt(t *testing.T) {
	for _, test := range []struct {
		name, line string
		want       []string
	}{
		{"an unclosed double quote", `User "ops`, []string{"unclosed_quote:User"}},
		{"an apostrophe that opens a quote", `RemoteCommand echo it's up`, []string{"unclosed_quote:RemoteCommand"}},
		{"an unclosed quote in a host line", `Host "dunlin`, []string{"unclosed_quote:Host"}},
		{"quotes closed inside a word", `User o"p"s`, nil},
		{"a keyword alone", `HostName`, []string{"directive_without_argument:HostName"}},
		{"an equals sign with no value", `Port = `, []string{"directive_without_argument:Port"}},
		{"an ignored keyword alone", `Foo`, []string{"directive_without_argument:Foo"}},
		{"a host line without a pattern", `Host`, []string{"directive_without_argument:Host"}},
		{"an include without a path", `Include`, []string{"include_without_argument:"}},
		{"an include with an empty path", `Include ""`, []string{"include_without_argument:"}},
		{"an include with only a comment", `Include # later`, nil},
	} {
		t.Run(test.name, func(t *testing.T) {
			graph, err := resolverFor(map[string]string{testConfig: "IgnoreUnknown Foo\n" + test.line + "\n"}).Resolve(testConfig)
			if err != nil {
				t.Fatal(err)
			}
			var got []string
			for _, diagnostic := range graph.Diagnostics {
				if diagnostic.Line != 2 || diagnostic.Severity != SeverityWarning {
					t.Errorf("diagnostic = %#v, want a warning on line 2", diagnostic)
				}
				got = append(got, fmt.Sprintf("%s:%s", diagnostic.Code, diagnostic.Detail))
			}
			if !slices.Equal(got, test.want) {
				t.Errorf("diagnostics = %q, want %q", got, test.want)
			}
		})
	}
}

// キーワードに続けて書いた閉じない '"' では、OpenSSH はその行を読み飛ばすだけで止まらない。
func TestResolveDoesNotCallALineOpenSSHSkipsAnError(t *testing.T) {
	graph, err := resolverFor(map[string]string{testConfig: "Host dunlin\n  User\"ops\n"}).Resolve(testConfig)
	if err != nil {
		t.Fatal(err)
	}
	if len(graph.Diagnostics) != 1 || graph.Diagnostics[0].Code != DiagnosticUnstructuredLine {
		t.Errorf("diagnostics = %#v, want only a note that the line is kept as it is", graph.Diagnostics)
	}
}

// 権限が無くて開けない Include は、OpenSSH も止まる。フォルダを指した Include など、ほかの理由で読めないものでは止まらない。
func TestResolveTellsAnIncludeWithoutPermissionApart(t *testing.T) {
	included := filepath.Join(testRoot, "work.conf")
	for _, test := range []struct {
		name string
		err  error
		want string
	}{
		{"no permission", &fs.PathError{Op: "open", Path: included, Err: fs.ErrPermission}, "include_permission_denied"},
		{"another reason", &fs.PathError{Op: "read", Path: included, Err: fs.ErrInvalid}, "include_unreadable"},
	} {
		t.Run(test.name, func(t *testing.T) {
			resolver := newTestResolver()
			resolver.Loader = fakeLoader{files: map[string]string{testConfig: "Include work.conf\n"}, fail: map[string]error{included: test.err}}
			graph, err := resolver.Resolve(testConfig)
			if err != nil {
				t.Fatal(err)
			}
			if diagnostic := requireDiagnostic(t, graph, test.want); diagnostic.Severity != SeverityError || diagnostic.Path != included {
				t.Errorf("diagnostic = %#v, want an error about %s", diagnostic, included)
			}
			if _, err := Snapshot(graph); err == nil {
				t.Error("a snapshot was made without the file that could not be read")
			}
		})
	}
}
