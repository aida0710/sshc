package application

// discardHostMetadata は、ユーザーが消した接続先（discarded が真を返すもの）の sshc 固有の設定を、
// 消す操作と同じトランザクションで消す。残すと、自分で消した接続先の設定が「接続先が存在しない設定」
// として出続ける。History からファイルを戻すと、その設定も戻る（hostMetadataRestoredWith）。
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
