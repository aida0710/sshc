package application

import (
	"slices"

	"sshc/internal/config"
)

// グループの既定値は metadata.json に保存し、groups.sshc.conf は保存のたびにそこから作り直す。接続先の名前や鍵の
// パスを変えるときは、既定値に書かれた踏み台の名前と鍵のパスも、同じトランザクションで metadata.json に書く。
// groups.sshc.conf の行だけを書き換えると、次に作り直したときに古い値へ戻る。

// renameGroupJumpDefaults は、グループの既定の踏み台のうち、接続先 from を指すホップを to に書き換えた metadata を
// 返す。
func renameGroupJumpDefaults(metadata Metadata, from, to string) Metadata {
	renamed, _ := rewriteGroupDefaults(metadata, func(keyword, value string) (string, bool) {
		if !config.EqualKeyword(keyword, "ProxyJump") {
			return "", false
		}
		return renamedHops(value, from, to)
	})
	return renamed
}

// relocateGroupKeyDefaults は、グループの既定の鍵と証明書のうち、files で動くものを指すパスを新しいパスに
// 書き換えた metadata と、書き換えたかを返す。
func (s *Service) relocateGroupKeyDefaults(metadata Metadata, files []RelocatedKeyFile) (Metadata, bool) {
	destinations := keyRelocationMap(files)
	root := s.workspace.Root()
	return rewriteGroupDefaults(metadata, func(keyword, value string) (string, bool) {
		if !config.EqualKeyword(keyword, "IdentityFile") && !config.EqualKeyword(keyword, "CertificateFile") {
			return "", false
		}
		from, moved := relocationFor(destinations, root, s.workspace, value)
		if !moved {
			return "", false
		}
		return rewriteKeyValue(value, from, destinations[from], root), true
	})
}

// stageGroupKeyDefaults は、prepared で動く鍵をグループの既定値が指していれば、その書き換えを prepared に足す。
func (s *Service) stageGroupKeyDefaults(prepared *planned) error {
	stored, precondition, err := s.metadata.Load()
	if err != nil {
		return err
	}
	relocated, changed := s.relocateGroupKeyDefaults(stored, prepared.keyRelocations)
	if !changed {
		return nil
	}
	change, err := s.metadata.Change(relocated, precondition)
	if err != nil {
		return err
	}
	return s.addChange(prepared, change)
}

// rewriteGroupDefaults は、全グループの既定値の値ひとつずつに rewrite を呼び、true を返した値を置き換えた metadata と、
// 置き換えたかを返す。渡した metadata は変えない。
func rewriteGroupDefaults(metadata Metadata, rewrite func(keyword, value string) (string, bool)) (Metadata, bool) {
	metadata.Groups = slices.Clone(metadata.Groups)
	anyChanged := false
	for index, group := range metadata.Groups {
		settings, changed := rewriteSettings(group.Settings, rewrite)
		metadata.Groups[index].Settings = settings
		anyChanged = anyChanged || changed
	}
	return metadata, anyChanged
}

func rewriteSettings(settings []Setting, rewrite func(keyword, value string) (string, bool)) ([]Setting, bool) {
	rewritten := slices.Clone(settings)
	changed := false
	for index, setting := range rewritten {
		values := slices.Clone(setting.Values)
		for position, value := range values {
			if replacement, ok := rewrite(setting.Keyword, value); ok {
				values[position] = replacement
				changed = true
			}
		}
		rewritten[index].Values = values
	}
	return rewritten, changed
}
