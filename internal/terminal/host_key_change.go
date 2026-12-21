package terminal

// HostKeyChange は、known_hosts にある鍵と違う鍵を提示したので接続しなかったホストと、比べた鍵である。
// 接続はもう終わっている。続けるかを尋ねる問い（HostKeyQuestion）ではなく、画面と `sshc ssh` が2つの鍵を並べて
// 見せ、ユーザーが確かめたうえで古い鍵を known_hosts から削除するのに使う。
type HostKeyChange struct {
	// Alias と HostName は、鍵を提示したホストである。ProxyJump では踏み台のこともある。
	Alias    string
	HostName string
	Offered  OfferedHostKey
	// Saved は、このホストについて別の鍵を書いている known_hosts の行である。必ず1つ以上ある。
	Saved []SavedHostKey
}

// SavedKeysDeletable は、比べた古い鍵を sshc がすべて削除できるかを返す。1つでも残ると、再接続しても
// また断られるので、一部だけの削除は勧めない。
func (change HostKeyChange) SavedKeysDeletable() bool {
	for _, saved := range change.Saved {
		if !saved.Deletable {
			return false
		}
	}
	return len(change.Saved) > 0
}

// SavedHostKey は、known_hosts の行ひとつである。
type SavedHostKey struct {
	// Path は、行のあるファイルである。Deletable なら、削除の操作が名指すパスと同じ表記にする。
	Path string
	Line int
	// Digest は、比べたときの行の印である。削除するまでに行が変わっていたら、削除を断るのに使う。
	Digest string
	// Hosts は、行のホストの欄である。ほかの名前と一緒に書いた行を削除すると、その名前の鍵も消える。
	Hosts  []string
	Hashed bool
	// Key は、保存してある鍵の種類とフィンガープリントである。
	Key OfferedHostKey
	// Deletable は、sshc がこの行をファイルから削除できるかである。
	Deletable bool
}

// HostKeyRefusing は、鍵が変わったので接続しなかったことを、比べた鍵と一緒に伝えられる SSH の process が
// 実装する。
type HostKeyRefusing interface {
	// HostKeyChange は、接続しなかった理由がホスト鍵の変更なら、その中身を返す。
	HostKeyChange() (HostKeyChange, bool)
}
