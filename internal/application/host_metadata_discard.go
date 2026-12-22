package application

import "sshc/internal/config"

// discardHostMetadata は、discarded が真を返す接続先の sshc 固有の設定を、操作と同じトランザクションで消す。
//
// ユーザーが消した接続先の設定を残すと、「接続先が存在しない設定」として出続ける。History からファイルを
// 戻すと、その設定も戻る（hostMetadataRestoredWith）。
func (s *Service) discardHostMetadata(prepared *planned, discarded func(HostIdentity) bool) error {
	stored, precondition, err := s.metadata.Load()
	if err != nil {
		return err
	}
	remaining := WithoutHosts(stored, discarded)
	if len(remaining.Hosts) == len(stored.Hosts) {
		return nil
	}
	change, err := s.metadata.Change(remaining, precondition)
	if err != nil {
		return err
	}
	return s.addChange(prepared, change)
}

// declaresConnection は、sshc 固有の設定を alias で持つ Host ブロックが file にあるかを返す。設定はブロックの
// 最初の名前で持つので、alias が別名として並ぶだけのブロックは数えない。
func declaresConnection(file *config.File, alias string) bool {
	for _, block := range file.Blocks() {
		if block.Kind == config.BlockHost && PrimaryAlias(block.Patterns) == alias {
			return true
		}
	}
	return false
}

// connectionsIn は、path の file が宣言する接続先かを答える関数を返す。
func connectionsIn(path string, file *config.File) func(HostIdentity) bool {
	return func(identity HostIdentity) bool {
		return identity.Path == path && declaresConnection(file, identity.Alias)
	}
}
