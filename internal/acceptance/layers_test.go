package acceptance_test

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"path"
	"slices"
	"strconv"
	"strings"
	"testing"
)

const (
	layerInfrastructure = "infrastructure"
	layerPureLogic      = "pure logic"
)

// lowerLayers は、下の2つの層に置いたパッケージを、その層へ対応付ける。
//
// インフラは、ディスク・ネットワーク・OS ロックの原始操作（トランザクション、
// ジャーナル、世代バックアップ、暗号化、条件付き PUT、セッション cookie、ファイルの
// ロック、乱数から作る識別子とトークン）を持つ。
// 純粋ロジックは、OS にもディスクにも依存しない値と規則（ssh_config の無損失パーサと
// 解決器、入力検証、通信契約の型）を持つ。どちらも internal/platform の OS 抽象と、
// 同じ層のパッケージだけを使う。
//
// この2つの層に新しいパッケージを置くときは、ここに足す。足さないと、同じ層の
// パッケージから import されたときに上の層のパッケージとして扱われる。
var lowerLayers = map[string]string{
	"sshc/internal/storage":     layerInfrastructure,
	"sshc/internal/envelope":    layerInfrastructure,
	"sshc/internal/objectstore": layerInfrastructure,
	"sshc/internal/filelock":    layerInfrastructure,
	"sshc/internal/randomid":    layerInfrastructure,
	"sshc/internal/handoff":     layerInfrastructure,
	"sshc/internal/session":     layerInfrastructure,
	"sshc/internal/config":      layerPureLogic,
	"sshc/internal/effective":   layerPureLogic,
	"sshc/internal/sshmatch":    layerPureLogic,
	"sshc/internal/validate":    layerPureLogic,
	"sshc/internal/api":         layerPureLogic,
	"sshc/internal/procstat":    layerPureLogic,
}

// osAbstraction は、どの層からも使ってよい OS 抽象のパッケージの接頭辞である。
const osAbstraction = "sshc/internal/platform"

// goImports は、Go ファイルひとつが import するパスを返す。build tag は見ないので、
// どの OS 向けのファイルも同じように数える。
func goImports(t *testing.T, relative, contents string) []string {
	t.Helper()
	file, err := parser.ParseFile(token.NewFileSet(), relative, contents, parser.ImportsOnly)
	if err != nil {
		t.Fatalf("parse %s: %v", relative, err)
	}
	imports := make([]string, 0, len(file.Imports))
	for _, spec := range file.Imports {
		imported, err := strconv.Unquote(spec.Path.Value)
		if err != nil {
			t.Fatalf("import path in %s: %v", relative, err)
		}
		imports = append(imports, imported)
	}
	return imports
}

func isOSAbstraction(imported string) bool {
	return imported == osAbstraction || strings.HasPrefix(imported, osAbstraction+"/")
}

// TestLowerLayersImportOnlyTheirOwnLayerAndTheOSAbstraction は、インフラと純粋ロジックが、
// 上の層のパッケージにも、互いにも依存しないようにする。
//
// storage が ssh_config の解決器を組み立てていた頃、ディスクの原始操作の層が
// config の型とローカルのアカウントを知っていた。層の分け方と実際の依存が
// 食い違っても、散文では気付けない。
func TestLowerLayersImportOnlyTheirOwnLayerAndTheOSAbstraction(t *testing.T) {
	t.Parallel()
	var found []string
	productionGoFiles(t, func(relative, contents string) {
		importer := "sshc/" + path.Dir(relative)
		layer, lower := lowerLayers[importer]
		if !lower {
			return
		}
		for _, imported := range goImports(t, relative, contents) {
			if !strings.HasPrefix(imported, "sshc/") || isOSAbstraction(imported) {
				continue
			}
			if lowerLayers[imported] != layer {
				found = append(found, relative+" ("+layer+") -> "+imported)
			}
		}
	})
	slices.Sort(found)
	if len(found) != 0 {
		t.Errorf("下の層が、自分の層と OS 抽象の外を import している:\n  %s", strings.Join(found, "\n  "))
	}
}

// TestTheOSAbstractionImportsOnlyLeafPackages は、どの層からも使う OS 抽象（internal/platform）が、
// 上の層のパッケージを import しないようにする。
//
// OS 抽象が使ってよい sshc のパッケージは、OS 抽象自身と、sshc のほかのパッケージを import しない
// 葉のパッケージ（iowrite など）だけである。下の層の検査は、OS 抽象を import する側だけを見るので、
// OS 抽象が terminal を import していたことに気付けなかった。
func TestTheOSAbstractionImportsOnlyLeafPackages(t *testing.T) {
	t.Parallel()
	importsByPackage := map[string][]string{}
	productionGoFiles(t, func(relative, contents string) {
		importer := "sshc/" + path.Dir(relative)
		importsByPackage[importer] = append(importsByPackage[importer], goImports(t, relative, contents)...)
	})
	isLeaf := func(imported string) bool {
		return !slices.ContainsFunc(importsByPackage[imported], func(next string) bool { return strings.HasPrefix(next, "sshc/") })
	}
	var found []string
	for importer, imports := range importsByPackage {
		if !isOSAbstraction(importer) {
			continue
		}
		for _, imported := range imports {
			if strings.HasPrefix(imported, "sshc/") && !isOSAbstraction(imported) && !isLeaf(imported) {
				found = append(found, importer+" -> "+imported)
			}
		}
	}
	slices.Sort(found)
	found = slices.Compact(found)
	if len(found) != 0 {
		t.Errorf("OS 抽象が、葉でない sshc のパッケージを import している:\n  %s", strings.Join(found, "\n  "))
	}
}

// entryPointDirectories は、argv やアプリの外殻からの入口を持つディレクトリである。
var entryPointDirectories = []string{"cmd/sshc", "mobile"}

// configEngine は、入口が直接使ってはならない ssh_config のパーサと解決器である。
//
// storage は縛らない。cmd/sshc は service の unit ファイルを原子的に書くのに、mobile は
// ワークスペースを開けなかった理由を見分けるのに storage を使う。どちらも ssh_config を
// 解決しない。
var configEngine = []string{
	"sshc/internal/config",
	"sshc/internal/effective",
}

// TestEntryPointsDoNotResolveTheConfigThemselves は、入口が ssh_config のパーサと
// 解決器を直接使わないようにする。
//
// cmd/sshc が自分で設定を解決していた頃、一覧と TUI は engine とは別の解決器を
// 通っており、選んだ先と接続する先が食い違っていた。設定の上限のような定数ひとつの
// ために import しても、同じ通り道が開く。
func TestEntryPointsDoNotResolveTheConfigThemselves(t *testing.T) {
	t.Parallel()
	var found []string
	productionGoFiles(t, func(relative, contents string) {
		entryPoint := slices.ContainsFunc(entryPointDirectories, func(directory string) bool {
			return strings.HasPrefix(relative, directory+"/")
		})
		if !entryPoint {
			return
		}
		for _, imported := range goImports(t, relative, contents) {
			if slices.Contains(configEngine, imported) {
				found = append(found, relative+" -> "+imported)
			}
		}
	})
	slices.Sort(found)
	if len(found) != 0 {
		t.Errorf("入口が ssh_config のパーサか解決器を直接 import している:\n  %s", strings.Join(found, "\n  "))
	}
}

// handlerLayer は、HTTP のハンドラを置くパッケージである。
const handlerLayer = "internal/httpserver"

// leftToTheDomain は、ハンドラの層が import しないパッケージである。プロセスの起動と、ディスクへの保存の
// 原始操作（トランザクション、暗号化、条件付き PUT、ファイルのロック）は、ドメインの層を通して使う。
var leftToTheDomain = []string{
	"os/exec",
	"sshc/internal/storage",
	"sshc/internal/objectstore",
	"sshc/internal/envelope",
	"sshc/internal/filelock",
}

// handlerReachesPastTheDomain は、ハンドラの層の Go のファイルひとつから、ドメインを通さずにファイルや
// プロセスに触る所を返す。leftToTheDomain の import と、os の関数の呼び出しを数える。os の型
// （*os.LinkError など）を見るだけなら数えない。
func handlerReachesPastTheDomain(relative, contents string) ([]string, error) {
	fileSet := token.NewFileSet()
	file, err := parser.ParseFile(fileSet, relative, contents, 0)
	if err != nil {
		return nil, err
	}
	var reaches []string
	for _, spec := range file.Imports {
		if imported, err := strconv.Unquote(spec.Path.Value); err == nil && slices.Contains(leftToTheDomain, imported) {
			reaches = append(reaches, fmt.Sprintf("%d: import %s", fileSet.Position(spec.Pos()).Line, imported))
		}
	}
	osPackage := importedPackageName(file, "os")
	if osPackage == "" {
		return reaches, nil
	}
	ast.Inspect(file, func(node ast.Node) bool {
		call, isCall := node.(*ast.CallExpr)
		if !isCall {
			return true
		}
		selector, isSelector := call.Fun.(*ast.SelectorExpr)
		if !isSelector {
			return true
		}
		if receiver, isIdentifier := selector.X.(*ast.Ident); isIdentifier && receiver.Name == osPackage {
			reaches = append(reaches, fmt.Sprintf("%d: %s.%s", fileSet.Position(call.Pos()).Line, osPackage, selector.Sel.Name))
		}
		return true
	})
	return reaches, nil
}

// TestHTTPHandlersLeaveFilesAndProgramsToTheDomain は、HTTP のハンドラが、ファイルの読み書きと
// プロセスの起動と保存の原始操作を自分で行わないようにする。
//
// ハンドラは、入力の検証、ドメインの呼び出し、結果の変換だけを行う（AGENTS.md「コードの書き方」）。
// ハンドラが直接ファイルに書くと、待ち合わせや整合性の決まりがドメインの外に漏れ、ほかの入口（CLI、
// リモートセッション）から同じ操作をしたときと振る舞いが分かれる。
func TestHTTPHandlersLeaveFilesAndProgramsToTheDomain(t *testing.T) {
	t.Parallel()
	var found []string
	productionGoFiles(t, func(relative, contents string) {
		if !strings.HasPrefix(relative, handlerLayer+"/") {
			return
		}
		reaches, err := handlerReachesPastTheDomain(relative, contents)
		if err != nil {
			t.Fatalf("parse %s: %v", relative, err)
		}
		for _, reach := range reaches {
			found = append(found, relative+":"+reach)
		}
	})
	slices.Sort(found)
	if len(found) != 0 {
		t.Errorf("HTTP のハンドラが、ドメインを通さずにファイルやプロセスに触っている。その処理はドメインの層に置き、"+
			"ハンドラはそれを呼ぶ:\n  %s", strings.Join(found, "\n  "))
	}
}

func TestTheHandlerLayerCheckFlagsFileAndProcessAccess(t *testing.T) {
	t.Parallel()
	for _, example := range []struct {
		name        string
		source      string
		wantReaches []string
	}{
		{
			name:        "reading a file with os is flagged",
			source:      "import \"os\"\n\nfunc load(path string) ([]byte, error) {\n\treturn os.ReadFile(path)\n}\n",
			wantReaches: []string{"6: os.ReadFile"},
		},
		{
			name:        "removing a file through a renamed os is flagged",
			source:      "import system \"os\"\n\nfunc drop(path string) error {\n\treturn system.Remove(path)\n}\n",
			wantReaches: []string{"6: system.Remove"},
		},
		{
			name:        "importing os/exec is flagged",
			source:      "import \"os/exec\"\n\nvar _ = exec.ErrNotFound\n",
			wantReaches: []string{"3: import os/exec"},
		},
		{
			name:        "importing storage is flagged",
			source:      "import \"sshc/internal/storage\"\n\nvar _ storage.Store\n",
			wantReaches: []string{"3: import sshc/internal/storage"},
		},
		{
			name: "looking at the type of an os error is not flagged",
			source: "import (\n\t\"errors\"\n\t\"os\"\n)\n\n" +
				"func linkFailed(err error) bool {\n\tvar link *os.LinkError\n\treturn errors.As(err, &link)\n}\n",
		},
	} {
		t.Run(example.name, func(t *testing.T) {
			t.Parallel()
			reaches, err := handlerReachesPastTheDomain("example.go", "package example\n\n"+example.source)
			if err != nil {
				t.Fatal(err)
			}
			if !slices.Equal(reaches, example.wantReaches) {
				t.Errorf("reaches = %q, want %q", reaches, example.wantReaches)
			}
		})
	}
}
