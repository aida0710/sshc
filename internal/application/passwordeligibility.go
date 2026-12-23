package application

import (
	"errors"
	"path/filepath"
	"slices"
	"strconv"
	"strings"

	"sshc/internal/config"
	"sshc/internal/effective"
	"sshc/internal/keys"
	"sshc/internal/knownhosts"
	"sshc/internal/sshclient"
)

// ホストと保存されたパスワードとの間に立ちはだかるものを表す code である。
const (
	// BlockerPasswordAuthenticationOff は、このホストに PasswordAuthentication no が
	// 効いていることを報告する。クライアント側の設定なので、パスワードを保存しても
	// 認証に使われない。
	BlockerPasswordAuthenticationOff = "password_authentication_off"
	BlockerAliasNotSimple            = "alias_not_simple"
	BlockerIdentityFileConfigured    = "identity_file_configured"
	// WarnHostKeyUnknown は、ホスト鍵が known_hosts に無く、最初の接続で確認を求めることを示す。
	WarnHostKeyUnknown = "host_key_unknown"
	// WarnHostKeyRefused は、ホスト鍵が known_hosts に無く、StrictHostKeyChecking yes が確認を求めずに
	// 接続を断ることを示す。
	WarnHostKeyRefused     = "host_key_refused"
	WarnHostNameUnresolved = "hostname_unresolved"
)

type PasswordEligibility struct {
	Alias           string   `json:"alias"`
	Storable        bool     `json:"storable"`
	Blockers        []Notice `json:"blockers"`
	Warnings        []Notice `json:"warnings"`
	HostName        string   `json:"hostName,omitempty"`
	Port            string   `json:"port,omitempty"`
	PasswordBinding string   `json:"passwordBinding,omitempty"`
	TOTPBinding     string   `json:"totpBinding,omitempty"`
}

func (s *Service) PasswordEligibility(alias string) (PasswordEligibility, error) {
	report := PasswordEligibility{
		Alias:    alias,
		Blockers: []Notice{},
		Warnings: []Notice{},
	}
	if err := ValidateAlias(alias); err != nil {
		report.Blockers = append(report.Blockers, Notice{Code: BlockerAliasNotSimple, Detail: alias})
		return report, nil
	}

	graph, err := s.resolve()
	if err != nil {
		return PasswordEligibility{}, err
	}
	resolution := effective.Resolve(graph, alias, s.localFacts())

	if source, off := passwordAuthenticationDisabled(resolution); off {
		report.Blockers = append(report.Blockers, Notice{
			Code: BlockerPasswordAuthenticationOff,
			Path: s.displayPath(source.Path), Line: source.Line,
		})
	}
	if notice, ok := directIdentityFileForAlias(graph, alias); ok {
		notice.Path = s.displayPath(notice.Path)
		report.Blockers = append(report.Blockers, notice)
	}

	host := alias
	if source, ok := acceptedDirective(resolution, "HostName"); ok && strings.TrimSpace(firstValue(source)) != "" {
		host = strings.TrimSpace(firstValue(source))
	} else {
		report.Warnings = append(report.Warnings, Notice{Code: WarnHostNameUnresolved, Detail: alias})
	}
	report.HostName = host
	if source, ok := acceptedDirective(resolution, "Port"); ok {
		if _, err := strconv.Atoi(strings.TrimSpace(firstValue(source))); err == nil {
			report.Port = strings.TrimSpace(firstValue(source))
		}
	}

	hostKeyWarning, err := s.hostKeyWarning(graph, alias)
	if err != nil {
		return PasswordEligibility{}, err
	}
	if hostKeyWarning != "" {
		report.Warnings = append(report.Warnings, Notice{Code: hostKeyWarning, Detail: host})
	}

	report.Storable = len(report.Blockers) == 0
	return report, nil
}

// acceptedDirective は、解決が採用した keyword の指令を返す。
func acceptedDirective(resolution effective.Resolution, keyword string) (effective.Accepted, bool) {
	for _, entry := range resolution.Accepted {
		if config.EqualKeyword(entry.Keyword, keyword) {
			return entry, true
		}
	}
	return effective.Accepted{}, false
}

func firstValue(entry effective.Accepted) string {
	if len(entry.Values) == 0 {
		return ""
	}
	return entry.Values[0]
}

// passwordAuthenticationDisabled は、この alias で password 方式が閉じているかを返す。
func passwordAuthenticationDisabled(resolution effective.Resolution) (effective.Accepted, bool) {
	entry, ok := acceptedDirective(resolution, "PasswordAuthentication")
	return entry, ok && strings.EqualFold(strings.TrimSpace(firstValue(entry)), "no")
}

// WorkspaceKeys は、この alias が使う、ワークスペースの中にある秘密鍵を返す。
func (s *Service) WorkspaceKeys(alias string) ([]string, error) {
	if err := ValidateAlias(alias); err != nil {
		return nil, err
	}
	graph, err := s.resolve()
	if err != nil {
		return nil, err
	}
	resolution := effective.Resolve(graph, alias, s.localFacts())
	found := make([]string, 0, 2)
	for _, entry := range resolution.Accepted {
		if !config.EqualKeyword(entry.Keyword, "IdentityFile") {
			continue
		}
		for _, value := range entry.Values {
			value = strings.TrimSpace(value)
			if value == "" || strings.EqualFold(value, "none") {
				continue
			}
			if relative, _, ok := keys.ResolveWorkspaceKeyPath(s.workspace, value); ok &&
				!slices.Contains(found, relative) {
				found = append(found, relative)
			}
		}
	}
	return found, nil
}

func (s *Service) UnlockableWorkspaceKeys(
	alias string,
	inventory func() (*keys.Inventory, error),
) ([]string, error) {
	candidates, err := s.WorkspaceKeys(alias)
	if err != nil || len(candidates) == 0 || inventory == nil {
		return nil, err
	}
	current, err := inventory()
	if err != nil {
		return nil, err
	}
	usable := make([]string, 0, len(candidates))
	for _, candidate := range candidates {
		for _, item := range current.Items {
			if filepath.Clean(item.RelativePath) != filepath.Clean(filepath.FromSlash(candidate)) {
				continue
			}
			if item.Kind == keys.KindPrivateKey && item.Encrypted && item.ContentDigest != "" {
				usable = append(usable, candidate)
			}
			break
		}
	}
	return usable, nil
}

// hostKeyWarning は、最初の接続がホスト鍵の確認で止まるなら、その止まり方の code を返す。接続が照合する
// known_hosts のどれかがすでにこのホストの鍵を保持しているときと、StrictHostKeyChecking が尋ねずに受け入れるときは
// 空を返す。
//
// 接続と同じ Target と照合で調べる。ホスト欄の形（[host]:port、HostKeyAlias）や
// 読むファイル（UserKnownHostsFile、GlobalKnownHostsFile）がずれると、警告すべき
// ホストで警告が出ず、最初の接続が思いがけず止まる。
func (s *Service) hostKeyWarning(graph *config.Graph, alias string) (string, error) {
	target, err := s.targetForGraph(graph, alias)
	if err != nil {
		// 接続先を決められない alias について、鍵を知っているとは言えない。
		return WarnHostKeyUnknown, nil
	}
	read := func(path string) ([]byte, error) { return knownhosts.ReadFile(s.workspace, path) }
	known, err := sshclient.HostKeys{Read: read}.Knows(target)
	if errors.Is(err, sshclient.ErrKnownHostsFile) {
		// 照合するファイルを決められない alias も、鍵を知っているとは言えない。
		// 接続はホスト鍵の照合でこの理由を示して断る。
		return WarnHostKeyUnknown, nil
	}
	if err != nil || known {
		return "", err
	}
	switch target.Strict {
	case "yes":
		return WarnHostKeyRefused, nil
	case "no", "accept-new":
		return "", nil
	default:
		return WarnHostKeyUnknown, nil
	}
}
