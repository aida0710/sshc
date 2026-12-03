package acceptance_test

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"slices"
	"strings"
	"testing"
)

// globalLoggerFunctions は、パッケージの既定の logger へ書く関数と、既定の logger を取り出す関数である。
// 取り出した logger に書いても、既定の logger へ書くのと同じになる。
var globalLoggerFunctions = map[string][]string{
	"log/slog": {
		"Debug", "DebugContext", "Info", "InfoContext", "Warn", "WarnContext",
		"Error", "ErrorContext", "Log", "LogAttrs", "Default",
	},
	"log": {
		"Print", "Printf", "Println", "Fatal", "Fatalf", "Fatalln",
		"Panic", "Panicf", "Panicln", "Output", "Default",
	},
}

// allowedToReachTheGlobalLogger は、既定の logger に触ってよいファイルである。
var allowedToReachTheGlobalLogger = []string{
	// sshc engine --background は、既定の logger の出力先をエンジンのログのファイルへ差し替え、
	// 終わったら戻す。書くためではなく、戻す先として差し替える前の logger を取っておくために読む。
	"cmd/sshc/engine_background_output.go",
}

// globalLoggerUses は、Go のファイルひとつから、既定の logger に触る行を「行: パッケージ.関数」の形で返す。
// 呼び出しのほか、関数の値として渡す形も数える。
func globalLoggerUses(relative, contents string) ([]string, error) {
	fileSet := token.NewFileSet()
	file, err := parser.ParseFile(fileSet, relative, contents, 0)
	if err != nil {
		return nil, err
	}
	reaching := map[string][]string{}
	for importPath, functions := range globalLoggerFunctions {
		if name := importedPackageName(file, importPath); name != "" {
			reaching[name] = functions
		}
	}
	if len(reaching) == 0 {
		return nil, nil
	}
	var uses []string
	ast.Inspect(file, func(node ast.Node) bool {
		selector, isSelector := node.(*ast.SelectorExpr)
		if !isSelector {
			return true
		}
		receiver, isIdentifier := selector.X.(*ast.Ident)
		if !isIdentifier || !slices.Contains(reaching[receiver.Name], selector.Sel.Name) {
			return true
		}
		uses = append(uses, fmt.Sprintf("%d: %s.%s", fileSet.Position(selector.Pos()).Line, receiver.Name, selector.Sel.Name))
		return true
	})
	return uses, nil
}

// TestNewLogsGoToTheInjectedLogger は、製品のコードが slog と log の既定の logger に書かないようにする。
//
// ログにシークレットが混ざらないかの検査（TestNoLogLineCarriesASecret）は、app.Build に渡した logger の
// 出力だけを見る。既定の logger に書いた行はその検査を素通りする（docs/design.md「強化とリリースの境界」）。
func TestNewLogsGoToTheInjectedLogger(t *testing.T) {
	t.Parallel()
	var found []string
	reachedAllowed := map[string]bool{}
	productionGoFiles(t, func(relative, contents string) {
		uses, err := globalLoggerUses(relative, contents)
		if err != nil {
			t.Fatalf("parse %s: %v", relative, err)
		}
		if len(uses) == 0 {
			return
		}
		if slices.Contains(allowedToReachTheGlobalLogger, relative) {
			reachedAllowed[relative] = true
			return
		}
		for _, use := range uses {
			found = append(found, relative+":"+use)
		}
	})
	slices.Sort(found)
	if len(found) != 0 {
		t.Errorf("製品のコードが既定の logger に触っている。ログは注入された logger（app.Build に渡したもの）に書く。"+
			"既定の logger に書いた行は、ログのシークレットの検査を素通りする:\n  %s", strings.Join(found, "\n  "))
	}
	for _, allowed := range allowedToReachTheGlobalLogger {
		if !reachedAllowed[allowed] {
			t.Errorf("%s はもう既定の logger に触っていない。allowedToReachTheGlobalLogger から消す", allowed)
		}
	}
}

func TestTheGlobalLoggerCheckFlagsOnlyThePackageLevelLoggers(t *testing.T) {
	t.Parallel()
	for _, example := range []struct {
		name     string
		source   string
		wantUses []string
	}{
		{
			name:     "a call to slog.Info is flagged",
			source:   "import \"log/slog\"\n\nfunc start() {\n\tslog.Info(\"started\")\n}\n",
			wantUses: []string{"6: slog.Info"},
		},
		{
			name:     "writing through slog.Default is flagged",
			source:   "import \"log/slog\"\n\nfunc start() {\n\tslog.Default().Warn(\"started\")\n}\n",
			wantUses: []string{"6: slog.Default"},
		},
		{
			name:     "a call to log.Printf is flagged",
			source:   "import \"log\"\n\nfunc start(alias string) {\n\tlog.Printf(\"connecting to %s\", alias)\n}\n",
			wantUses: []string{"6: log.Printf"},
		},
		{
			name:     "slog.Error passed as a function value is flagged",
			source:   "import \"log/slog\"\n\nvar report = slog.Error\n",
			wantUses: []string{"5: slog.Error"},
		},
		{
			name:     "a call through a renamed import is flagged",
			source:   "import logging \"log/slog\"\n\nfunc start() {\n\tlogging.Error(\"failed\")\n}\n",
			wantUses: []string{"6: logging.Error"},
		},
		{
			name: "writing to an injected logger is not flagged",
			source: "import \"log/slog\"\n\ntype engine struct{ Logger *slog.Logger }\n\n" +
				"func (e engine) start() {\n\te.Logger.Info(\"started\", slog.String(\"alias\", \"r100\"))\n}\n",
		},
		{
			name: "building a logger for injection is not flagged",
			source: "import (\n\t\"io\"\n\t\"log\"\n\t\"log/slog\"\n)\n\n" +
				"func newLogger(output io.Writer) *slog.Logger {\n\treturn slog.New(slog.NewTextHandler(log.Writer(), nil))\n}\n",
		},
		{
			name:   "an Info of another package is not flagged",
			source: "import \"mirage/slog\"\n\nfunc start() {\n\tslog.Info(\"started\")\n}\n",
		},
	} {
		t.Run(example.name, func(t *testing.T) {
			t.Parallel()
			uses, err := globalLoggerUses("example.go", "package example\n\n"+example.source)
			if err != nil {
				t.Fatal(err)
			}
			if !slices.Equal(uses, example.wantUses) {
				t.Errorf("uses = %q, want %q", uses, example.wantUses)
			}
		})
	}
}
