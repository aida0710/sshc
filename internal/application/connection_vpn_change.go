package application

import "fmt"

// withConnectionVPN は、identity の接続が通る VPN プロファイルを name に変えた metadata と、変わったかを返す。
// name が nil なら変えない。空なら VPN を使わない。登録していない名前へは変えない。消えたプロファイルを
// 指したままの接続は、ほかの項目だけを直せるよう、同じ名前の指定を通す。
func withConnectionVPN(stored Metadata, identity HostIdentity, name *string) (Metadata, bool, error) {
	index := hostMetadataIndex(stored.Hosts, identity)
	entry := HostMetadata{Identity: identity}
	if index >= 0 {
		entry = stored.Hosts[index]
	}
	if name == nil || *name == entry.VPN {
		return stored, false, nil
	}
	if *name != "" && !hasVPNProfile(stored.VPNProfiles, *name) {
		return Metadata{}, false, fmt.Errorf("%w: %s", ErrUnknownVPNProfile, *name)
	}
	entry.VPN = *name
	changed := WithoutHosts(stored, func(other HostIdentity) bool { return other == identity })
	if !saysNothing(entry) {
		changed.Hosts = append(changed.Hosts, entry)
	}
	return changed, true, nil
}

func hasVPNProfile(profiles []VPNProfile, name string) bool {
	for _, profile := range profiles {
		if profile.Name == name {
			return true
		}
	}
	return false
}

// stageCreatedConnectionMetadata は、作る接続 identity が VPN プロファイル name だけを持つようにする変更を
// prepared に足し、変更後の metadata を返す。前に同じ場所にあった同じ名前の接続の設定が残っていれば捨てる。
// 残すと、選んでいない VPN を通る。作成と同じトランザクションに載せるので、一緒に保存するパスワードは、
// 最初からこの VPN を通る行き先に結び付く。
func (s *Service) stageCreatedConnectionMetadata(prepared *planned, identity HostIdentity, name string) (Metadata, error) {
	stored, precondition, err := s.metadata.Load()
	if err != nil {
		return Metadata{}, err
	}
	blank := WithoutHosts(stored, func(other HostIdentity) bool { return other == identity })
	metadata, attached, err := withConnectionVPN(blank, identity, &name)
	if err != nil || (!attached && len(blank.Hosts) == len(stored.Hosts)) {
		return metadata, err
	}
	if err := s.metadata.EnsureDirectory(); err != nil {
		return Metadata{}, err
	}
	change, err := s.metadata.Change(metadata, precondition)
	if err != nil {
		return Metadata{}, err
	}
	return metadata, s.addChange(prepared, change)
}
