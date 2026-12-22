package application

import (
	"errors"
	"slices"

	"sshc/internal/storage"
)

// ErrKeyFilesChanged は、パスフレーズの割り当てを移す準備のあいだに、移す鍵ファイルの
// 組が変わったことを報告する。何も書いていないので、読み直してやり直せばよい。
var ErrKeyFilesChanged = errors.New("key files changed while the relocation was being prepared")

// ErrKeyPassphraseVaultMissing は、鍵のパスを変える操作で、パスフレーズの割り当てを移す
// Vault が SetVault で渡されていないことを表す。Vault のファイルが無い構成は
// secret.Service が扱うので、nil になるのは配線が外れたときだけである。nil を
// 「移す割り当てが無い」と読むと、割り当てを旧パスに残したまま成功を返す。
var ErrKeyPassphraseVaultMissing = errors.New("key relocation has no vault to move passphrase assignments")

// commitRelocatingKeyPassphrases は、鍵ファイルを動かす計画を、名前付きパスフレーズの
// 割り当てと専用パスフレーズを新しいパスへ移す Vault の変更と、1 つの storage
// トランザクションで確定する。鍵のパス変更（グループの改名・削除と鍵の移動）は、
// どれもここを通る。
//
// 2 回の計画で移す鍵がずれたら、そのあいだに鍵が動いたので、何も書かずに ErrKeyFilesChanged で断る。
func (s *Service) commitRelocatingKeyPassphrases(answer *AuthenticationRouteConfirmation, plan func() (planned, error)) (planned, storage.Result, error) {
	return s.commitReviewed(reviewedCommit{
		answer: answer,
		plan:   plan,
		sealed: func(prepared planned) sealedTransition {
			var transition sealedTransition
			if len(prepared.keyRelocations) > 0 {
				transition.secrets.KeyRelocations = keyRelocationMap(prepared.keyRelocations)
			}
			return transition
		},
		unchanged: func(first, replanned planned) error {
			if !slices.Equal(replanned.keyRelocations, first.keyRelocations) {
				return ErrKeyFilesChanged
			}
			return nil
		},
	})
}

func keyRelocationMap(files []RelocatedKeyFile) map[string]string {
	relocations := make(map[string]string, len(files))
	for _, file := range files {
		relocations[file.From] = file.To
	}
	return relocations
}
