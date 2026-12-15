package secret

import "errors"

// ErrAuthenticationBindingMoved は、結び直す割り当ての結び付けが、確認したときの値と違うことを表す。
// 何も書いていないので、読み直して確認し直せばよい。
var ErrAuthenticationBindingMoved = errors.New("the saved assignment is bound to another destination than the confirmed one")

// AuthenticationRebind は、Alias に割り当てたパスワードか TOTP の結び付けを、From から To へ移す変更である。
// 停止中の割り当てを確認の無いまま使えるようにしないため、今の結び付けが From と違えば断る。
type AuthenticationRebind struct {
	Kind  Kind
	Alias string
	From  string
	To    string
}

func applyAuthenticationRebinds(clone *Vault, rebinds []AuthenticationRebind) (bool, error) {
	for _, rebind := range rebinds {
		if clone.bindingsOf(rebind.Kind)[rebind.Alias] != rebind.From {
			return false, ErrAuthenticationBindingMoved
		}
		if err := clone.Bind(rebind.Kind, rebind.Alias, rebind.To); err != nil {
			return false, err
		}
	}
	return len(rebinds) > 0, nil
}

// AuthenticationBindings は、値を割り当ててある alias ごとの結び付けを、値を渡さずに返す。
// ロック中は空である。報告だけなので、アイドルの時計は進めない。
func (s *Service) AuthenticationBindings(kind Kind) map[string]string {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	vault := s.open()
	if vault == nil {
		return nil
	}
	bindings := map[string]string{}
	for alias, binding := range vault.bindingsOf(kind) {
		if _, assigned := vault.SecretFor(kind, alias); assigned {
			bindings[alias] = binding
		}
	}
	return bindings
}
