package application

import (
	"path"
	"sort"
	"sshc/internal/validate"
	"strings"
)

const (
	ConnectionsDirectory = "connections"
	KeysDirectory        = "keys"

	MaxGroupSegments = validate.MaxGroupSegments
)

var ErrInvalidGroupName = validate.ErrInvalidGroupName

// ValidateGroupName は、この表記をグループとして受け付けてよいかを報告する。
func ValidateGroupName(name string) error { return validate.GroupName(name) }

func GroupDirectory(name string) string { return ConnectionsDirectory + "/" + name }

// GroupKeyDirectory は、グループの鍵を保持するワークスペース相対のディレクトリである。
func GroupKeyDirectory(name string) string { return KeysDirectory + "/" + name }

// GroupIncludePattern は、1 つのグループのファイルを読む Include 引数である。
func GroupIncludePattern(name string) string { return GroupDirectory(name) + "/*.conf" }

// groupFileSuffix は GroupIncludePattern が一致させる拡張子である。
const groupFileSuffix = ".conf"

// isReadGroupFile は、グループのフォルダにあるファイルを GroupIncludePattern が読むかを報告する。
func isReadGroupFile(relative string) bool {
	base := path.Base(relative)
	return strings.HasSuffix(base, groupFileSuffix) && !strings.HasPrefix(base, ".")
}

// GroupFileName は、GroupIncludePattern が読むファイル名を、base から作る。Include のワイルドカードは、ドットで
// 始まる名前を読まない。
func GroupFileName(base string) string {
	if strings.HasPrefix(base, ".") {
		base = "_" + base
	}
	if strings.HasSuffix(base, groupFileSuffix) {
		return base
	}
	return base + groupFileSuffix
}

func GroupOfPath(relative string) (name string, inGroup bool) {
	return groupOfPath(relative, ConnectionsDirectory)
}

// GroupOfKeyPath は、鍵ファイルが属するグループを報告する。
func GroupOfKeyPath(relative string) (name string, inGroup bool) {
	return groupOfPath(relative, KeysDirectory)
}

func groupOfPath(relative, root string) (string, bool) {
	cleaned := strings.TrimPrefix(strings.ReplaceAll(relative, "\\", "/"), "./")
	segments := strings.Split(cleaned, "/")
	if len(segments) < 3 || segments[0] != root {
		return "", false
	}
	name := strings.Join(segments[1:len(segments)-1], "/")
	if ValidateGroupName(name) != nil {
		return "", false
	}
	return name, true
}

// isGroupOrDescendant は、group が ancestor そのものか、その中のどの深さのグループかを報告する。
// "work-eu" は "work" の中ではないので、"/" までを比べる。
func isGroupOrDescendant(group, ancestor string) bool {
	return group == ancestor || strings.HasPrefix(group, ancestor+"/")
}

// renamedGroup は、グループ from とその中のすべてを to へ名前を変えたときの、group の新しい名前である。
// group が from の外なら ok は false になる。
func renamedGroup(group, from, to string) (renamed string, ok bool) {
	if !isGroupOrDescendant(group, from) {
		return "", false
	}
	return to + strings.TrimPrefix(group, from), true
}

func ParentGroupName(name string) string {
	index := strings.LastIndex(name, "/")
	if index < 0 {
		return ""
	}
	return name[:index]
}

// GroupSegments は、グループ名をディレクトリ構成要素へ分割する。
func GroupSegments(name string) []string {
	if name == "" {
		return nil
	}
	return strings.Split(name, "/")
}

// GroupDepth は、グループ名中のディレクトリ数を数える。
func GroupDepth(name string) int { return len(GroupSegments(name)) }

func GroupNameOrder(names []string, order map[string]int) []string {
	ordered := append([]string(nil), names...)
	sort.SliceStable(ordered, func(first, second int) bool {
		firstDepth, secondDepth := GroupDepth(ordered[first]), GroupDepth(ordered[second])
		if firstDepth != secondDepth {
			return firstDepth > secondDepth
		}
		if order[ordered[first]] != order[ordered[second]] {
			return order[ordered[first]] < order[ordered[second]]
		}
		return ordered[first] < ordered[second]
	})
	return ordered
}
