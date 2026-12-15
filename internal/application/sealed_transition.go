package application

import (
	"errors"
	"reflect"

	"sshc/internal/secret"
	"sshc/internal/snippets"
	"sshc/internal/storage"
)

// StartupSnippets は、起動スニペットの割り当てのうち、設定の保存が読み書きするものである。
type StartupSnippets interface {
	StartupBindings() (map[string]string, error)
	WithStartupTransition(transition snippets.StartupTransition, commit func(*storage.Change) (storage.Result, error)) (storage.Result, error)
}

// ErrStartupSnippetsMissing は、Vault を開いたままの改名で、起動スニペットを移す StartupSnippets が
// 渡されていないことを表す。nil を「起動スニペットが無い」と読むと、配線を忘れた構成が起動スニペットを
// 旧 alias に残したまま成功を返す。
var ErrStartupSnippetsMissing = errors.New("alias rename has no startup snippets to move")

// NoStartupSnippets は、起動スニペットを持たない構成（テストなど）が明示で渡す StartupSnippets である。
// 設定と Vault だけを書く。
type NoStartupSnippets struct{}

func (NoStartupSnippets) StartupBindings() (map[string]string, error) { return nil, nil }

func (NoStartupSnippets) WithStartupTransition(_ snippets.StartupTransition, commit func(*storage.Change) (storage.Result, error)) (storage.Result, error) {
	return commit(nil)
}

// SetStartupSnippets は、Vault を開いたままの改名に必須である。起動スニペットを持たない構成は
// NoStartupSnippets を渡す。
func (s *Service) SetStartupSnippets(startup StartupSnippets) {
	s.startupSnippets = startup
}

// sealedTransition は、設定の保存と同じトランザクションで、Vault と起動スニペットに加える変更である。
type sealedTransition struct {
	secrets secret.ConnectionSecretsMutation
	startup snippets.StartupTransition
}

func (transition sealedTransition) isEmpty() bool {
	return reflect.DeepEqual(transition, sealedTransition{})
}

// confirmRoutes は、使い続けると確認した割り当ての結び直しを足す。
func (transition *sealedTransition) confirmRoutes(confirmed []AuthenticationRouteChange) {
	transition.secrets.Rebinds = secretRebinds(confirmed)
	transition.startup.Rebinds = startupRebinds(confirmed)
}

// commitSealed は、transition を暗号化した Vault と起動スニペットの差し替えを commit へ渡す。変わらなかった
// 文書は渡さない。錠は Vault、起動スニペット、saveMutex の順に取るので、commit の中で saveMutex を取る。
func (s *Service) commitSealed(vault *secret.Service, transition sealedTransition, commit func([]storage.Change) (storage.Result, error)) (storage.Result, error) {
	return vault.WithConnectionSecretsTransaction(transition.secrets, func(vaultChange *storage.Change) (storage.Result, error) {
		withStartup := func(startupChange *storage.Change) (storage.Result, error) {
			var sealed []storage.Change
			for _, change := range []*storage.Change{vaultChange, startupChange} {
				if change != nil {
					sealed = append(sealed, *change)
				}
			}
			return commit(sealed)
		}
		if reflect.DeepEqual(transition.startup, snippets.StartupTransition{}) {
			return withStartup(nil)
		}
		return s.startupSnippets.WithStartupTransition(transition.startup, withStartup)
	})
}
