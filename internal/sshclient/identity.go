package sshclient

import (
	"bytes"

	"golang.org/x/crypto/ssh"
)

// identity は、公開鍵認証で試す鍵1本である。
type identity struct {
	// file は、設定の IdentityFile のファイルである。ssh-agent だけが持つ鍵では nil。
	file *identityFile
	// public は、サーバーに見せる公開鍵である。nil なら、復号するまで分からない。
	public ssh.PublicKey
	// signer は、署名に使う。nil なら、file を復号してから作る。
	signer ssh.Signer
	// fromAgent は、ssh-agent が署名する鍵であることを表す。
	fromAgent bool
	// failed は、復号か署名に失敗したことを表す。もう一度は試さない。
	failed bool
}

// name は、鍵を使えなかったときに、どの鍵かを言う名前である。
func (i *identity) name() string {
	if i.file != nil {
		return i.file.path
	}
	return ssh.FingerprintSHA256(i.public)
}

// orderIdentities は、試す鍵を並べる。設定の IdentityFile の鍵を設定の順で先に、ssh-agent のほかの鍵をあとに置く。
//
// OpenSSH（sshconnect2.c の pubkey_prepare）は、ファイルだけにある鍵を ssh-agent のほかの鍵よりあとに試す。サーバーは
// 断った鍵を数えて上限で接続を切るので、その順では、ssh-agent に鍵が多いと、設定に書いた鍵を試す前に切られる。
//
// ssh-agent も持つ鍵は、ssh-agent に署名させる。パスフレーズを尋ねずに済む。同じ公開鍵は、同じ理由で1回だけ並べる。
// 公開鍵が分からない鍵は、分かる鍵と比べられないので、設定の位置に残す。IdentitiesOnly なら、設定の鍵だけを並べる。
func orderIdentities(files []*identityFile, agentSigners []ssh.Signer, identitiesOnly bool) []*identity {
	var ordered []*identity
	seen := map[string]bool{}
	appendOnce := func(candidate *identity) {
		if candidate.public != nil {
			public := string(candidate.public.Marshal())
			if seen[public] {
				return
			}
			seen[public] = true
		}
		ordered = append(ordered, candidate)
	}
	for _, file := range files {
		for _, signer := range agentSigners {
			if file.matches(signer.PublicKey()) {
				appendOnce(&identity{file: file, public: signer.PublicKey(), signer: signer, fromAgent: true})
			}
		}
		if file.signable() {
			appendOnce(&identity{file: file, public: file.public, signer: file.signer})
		}
	}
	if identitiesOnly {
		return ordered
	}
	for _, signer := range agentSigners {
		appendOnce(&identity{public: signer.PublicKey(), signer: signer, fromAgent: true})
	}
	return ordered
}

func samePublicKey(first, second ssh.PublicKey) bool {
	return first != nil && second != nil && bytes.Equal(first.Marshal(), second.Marshal())
}
