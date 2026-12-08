package browserauth

import (
	"context"
	"errors"
	"fmt"
)

// MasterPasswordVault は、マスターパスワードを変えられる Vault である（secret.Service）。
type MasterPasswordVault interface {
	ChangeMasterPassword(ctx context.Context, current, next string) error
}

// MasterPasswordChange は、マスターパスワードの変更の求めである。
type MasterPasswordChange struct {
	Current string
	Next    string
	// Caller は、変更を求めたブラウザ。サインインしたまま残す。
	Caller Caller
}

// ErrOtherBrowsersKeptRegistrations は、マスターパスワードは変わったが、ほかのブラウザの登録を消せなかった
// ことを表す。ほかのブラウザのセッションは失効させてある。呼び出し側は、変更を失敗として返さない。
// 失敗と返すと、ユーザーは前のパスワードでやり直して断られる。
var ErrOtherBrowsersKeptRegistrations = errors.New("the master password was changed, but the registrations of the other browsers were kept")

// ChangeMasterPassword は、マスターパスワードを変え、変更を求めたブラウザのほかをすべてサインアウトさせる。
//
// パスワードを変えるのは、前のパスワードを知っている人を締め出したいときである。変更の前から
// サインインしていたブラウザが残ると、変えたあとも Vault を使い続けられる。変更が断られたとき
// （現在のパスワードの誤りなど）は、誰もサインアウトさせない。
func (e Entrance) ChangeMasterPassword(ctx context.Context, vault MasterPasswordVault, change MasterPasswordChange) error {
	if err := vault.ChangeMasterPassword(ctx, change.Current, change.Next); err != nil {
		return err
	}
	if err := e.SignOutOthers(change.Caller); err != nil {
		return fmt.Errorf("%w: %w", ErrOtherBrowsersKeptRegistrations, err)
	}
	return nil
}
