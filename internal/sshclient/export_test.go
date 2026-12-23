package sshclient

import (
	"context"

	"golang.org/x/crypto/ssh"
)

// Callback は、テストが 1 つの接続のホスト鍵検証を直接呼ぶための入口である。本番の
// 接続は、ホップごとの hostKeyLookup から接続ログ付きの callback を組む。
func (h HostKeys) Callback(target Target, prompt Prompter) ssh.HostKeyCallback {
	return h.lookup(target).callback(prompt, nil)
}

// Algorithms は、テストが 1 つの接続で名乗るホスト鍵アルゴリズムの順を確かめるための
// 入口である。
func (h HostKeys) Algorithms(target Target) []string {
	return h.lookup(target).algorithms()
}

// Authenticate は、テストが接続の組み立て（Dialer）を通さずに、この認証だけでハンドシェイクをするための入口である。
// config にこの認証を使わせる。返す関数は、ハンドシェイクのあとに呼び、結果に認証で分かった理由を添える。
func (a Auth) Authenticate(target Target, prompt Prompter, config *ssh.ClientConfig) func(error) error {
	authentication := newHandshakeAuthentication(a, target, prompt)
	authentication.configure(context.Background(), config)
	return func(err error) error {
		authentication.close()
		if err == nil {
			return nil
		}
		return authentication.explain(err)
	}
}

// OpenSFTP は、接続先のファイルを読む SFTP のチャンネルを、前面のプログラムを読むときと同じ形で開く。前面を読む
// 処理は接続先の /proc に頼るので、Linux のほかでも確かめられるよう、テストはここから開く。
func (s *Session) OpenSFTP() error {
	_, err := s.remoteSFTP()
	return err
}
