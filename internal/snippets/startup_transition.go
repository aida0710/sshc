package snippets

import (
	"errors"
	"slices"

	"sshc/internal/storage"
	"sshc/internal/validate"
)

// ErrStartupBindingMoved は、結び直す起動スニペットの結び付けが、確認したときの値と違うことを表す。
var ErrStartupBindingMoved = errors.New("the startup snippet is bound to another destination than the confirmed one")

// StartupTransition は、設定の保存と同じトランザクションで、起動スニペットの割り当てに加える変更である。
type StartupTransition struct {
	Rename *StartupRename
	// Removed は、Host の宣言が消える alias である。あとから同じ alias で作った接続先は起動スニペットを
	// 選んでいないので、割り当てを残さない。
	Removed []string
	// Rebinds は、行き先が変わっても使い続けると確認した割り当てである。Rename のあとの alias で書く。
	Rebinds []StartupRebind
}

// StartupRename は、割り当てを From から To の alias へ移す変更である。
type StartupRename struct {
	From string
	To   string
}

// StartupRebind は、alias の割り当ての結び付けを From から To へ移す変更である。
type StartupRebind struct {
	Alias string
	From  string
	To    string
}

// StartupBindings は、起動スニペットを割り当ててある alias ごとの結び付けを返す。
func (s *Store) StartupBindings() (map[string]string, error) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	loaded, err := s.readDocument()
	if err != nil {
		return nil, err
	}
	bindings := make(map[string]string, len(loaded.library.Startup))
	for _, startup := range loaded.library.Startup {
		bindings[startup.Alias] = startup.Binding
	}
	return bindings, nil
}

// WithStartupTransition は、transition を加えて暗号化した文書を commit へ渡し、設定と Vault のトランザクションに載せる。
// 変わらなければ nil を渡す。呼び手は、TravelDocument と同じく Vault の書き手の錠を持っている。ここで WithMutation を
// 取ると錠の順が逆になる。読んだときの暗号文を事前条件にするので、ほかの変更を失わない。commit が返るまで錠を
// 持ち、別の割り当ての変更を間に挟ませない。
func (s *Store) WithStartupTransition(transition StartupTransition, commit func(*storage.Change) (storage.Result, error)) (storage.Result, error) {
	if transition.Rename != nil {
		if err := validate.Alias(transition.Rename.To); err != nil {
			return storage.Result{}, ErrInvalidTarget
		}
	}
	s.mutex.Lock()
	defer s.mutex.Unlock()
	loaded, err := s.readDocument()
	if err != nil {
		return storage.Result{}, err
	}
	changed, err := applyStartupTransition(&loaded.library, transition)
	if err != nil {
		return storage.Result{}, err
	}
	if !changed {
		return commit(nil)
	}
	contents, err := encodeDocument(loaded.library)
	if err != nil {
		return storage.Result{}, err
	}
	sealed, err := s.sealDocument(contents)
	if err != nil {
		return storage.Result{}, err
	}
	return commit(&storage.Change{
		Path: s.Path(), Contents: sealed,
		Precondition: storage.Precondition{Exists: true, Digest: storage.Digest(loaded.contents)},
	})
}

func applyStartupTransition(library *Library, transition StartupTransition) (bool, error) {
	changed := false
	if rename := transition.Rename; rename != nil && rename.From != rename.To {
		changed = renameStartup(library, rename.From, rename.To)
	}
	if len(transition.Removed) > 0 {
		changed = removeStartup(library, transition.Removed) || changed
	}
	for _, rebind := range transition.Rebinds {
		index := slices.IndexFunc(library.Startup, func(startup Startup) bool { return startup.Alias == rebind.Alias })
		if index < 0 || library.Startup[index].Binding != rebind.From {
			return false, ErrStartupBindingMoved
		}
		library.Startup[index].Binding = rebind.To
		changed = true
	}
	return changed, nil
}

// The source's opt-in follows it; a stale destination cannot attach automation
// to a host which never opted in. Other snippets and their inputs are retained.
func renameStartup(library *Library, from, to string) bool {
	kept := make([]Startup, 0, len(library.Startup))
	changed := false
	for _, startup := range library.Startup {
		switch startup.Alias {
		case from:
			startup.Alias = to
			kept = append(kept, startup)
			changed = true
		case to:
			changed = true
		default:
			kept = append(kept, startup)
		}
	}
	library.Startup = kept
	return changed
}

func removeStartup(library *Library, aliases []string) bool {
	kept := make([]Startup, 0, len(library.Startup))
	for _, startup := range library.Startup {
		if !slices.Contains(aliases, startup.Alias) {
			kept = append(kept, startup)
		}
	}
	changed := len(kept) != len(library.Startup)
	library.Startup = kept
	return changed
}
