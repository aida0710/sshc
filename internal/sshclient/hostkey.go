package sshclient

import (
	"bytes"
	"encoding/base64"
	"errors"
	"fmt"
	"net"
	"os"
	"slices"
	"strings"
	"sync"

	"golang.org/x/crypto/ssh"

	"sshc/internal/connectionlog"
	"sshc/internal/knownhosts"
	"sshc/internal/terminal"
)

// ホスト鍵を受け入れなかった理由。
var (
	// ErrHostKeyChanged は、known_hosts にある鍵と違う鍵を提示したホストを断る。
	//
	// 接続の途中では尋ねない。known_hosts にあって鍵が違うのは中間者攻撃の形そのもので
	// あり、「続けますか」と尋ねること自体が攻撃の成立条件になる。サーバーを作り直した
	// ときなどのために、断って終わったあとで、画面と `sshc ssh` が2つの鍵を並べて見せ、
	// 古い鍵を known_hosts から削除できるようにする（HostKeyChangedError）。
	ErrHostKeyChanged = errors.New("the host key does not match the one in known_hosts")
	// ErrHostKeyUnknown は、未知のホストを受け入れなかったことを報告する。
	ErrHostKeyUnknown = errors.New("this host is not in known_hosts")
	// ErrHostKeyDeclined は、未知のホストの鍵を、ユーザーが問いに no と答えて受け入れなかったことを
	// 報告する。ErrHostKeyUnknown でもある（known_hosts に無いホストであることは変わらない）。画面は、
	// ユーザーが自分で断ったことを、確かめる手段の無い接続で断られたこと（対話で接続し直すよう勧める）と
	// 分けて伝える。
	ErrHostKeyDeclined = fmt.Errorf("%w; its host key was not trusted", ErrHostKeyUnknown)
	// ErrHostKeyRevoked は、失効させた鍵を断る。known_hosts で @revoked と印の付いた鍵と、
	// RevokedHostKeys のファイルが載せている鍵である。
	ErrHostKeyRevoked = errors.New("this host key is revoked")
	// ErrRevokedHostKeysUnreadable は、RevokedHostKeys のファイルを読めないことを報告する。
	ErrRevokedHostKeysUnreadable = errors.New("the RevokedHostKeys file cannot be read")
	// ErrHostKeyChangedDuringRekey は、接続中の鍵の再交換（rekey）で、最初の鍵交換と
	// 違うホスト鍵を提示したホストを断る。OpenSSH も rekey では最初のホスト鍵と
	// 同じ鍵であることを求める。
	ErrHostKeyChangedDuringRekey = errors.New("the server host key changed during rekey")
)

// KnownHostsSymlinkError は、受け入れたホスト鍵を保存する known_hosts のパスに
// シンボリックリンクがあり、保存できなかったことを報告する。
//
// sshc は ~/.ssh の中の実ファイルにだけ書き、リンクはたどらない。保存しないまま
// 接続を続けると、accept-new では未知のホストを毎回確認なしで受け入れることになる
// ので、接続は失敗にする。OpenSSH はリンク先へ書くので、ssh で一度接続すれば登録できる。
type KnownHostsSymlinkError struct {
	// Path は、保存しようとした UserKnownHostsFile の最初のファイルである。
	Path string
	Err  error
}

func (failure *KnownHostsSymlinkError) Error() string {
	return "cannot save the host key to " + failure.Path +
		": the path contains a symbolic link, and sshc does not write through links; " +
		"connect once with ssh to save the key, then connect with sshc again"
}

func (failure *KnownHostsSymlinkError) Unwrap() error { return failure.Err }

func (failure *KnownHostsSymlinkError) sentence() string {
	return "known_hostsがシンボリックリンクのため、ホスト鍵を保存できませんでした。sshで一度接続して鍵を登録してから、接続し直してください。"
}

// KnownHostsOutsideWorkspaceError は、受け入れたホスト鍵を保存する known_hosts のパスが
// ~/.ssh の外にあり、保存できなかったことを報告する。
//
// sshc は ~/.ssh の中のファイルにだけ書く。外のファイルは照合には読むが、StrictHostKeyChecking が
// accept-new か no のときに保存しないまま接続を続けると、鍵はいつまでも未知のままで、次の接続で
// 別の鍵が来ても確認なしに受け入れることになるので、接続は失敗にする。ask は接続のたびに
// フィンガープリントを見せて尋ねるので、保存せずに続ける（HostKeys.accept）。OpenSSH はその
// ファイルへ書くので、ssh で一度接続すれば、sshc は次からその鍵と照合する。
type KnownHostsOutsideWorkspaceError struct {
	// Path は、保存しようとした UserKnownHostsFile の最初のファイルである。
	Path string
	Err  error
}

func (failure *KnownHostsOutsideWorkspaceError) Error() string {
	return "cannot save the host key to " + failure.Path +
		": sshc writes known_hosts files only inside ~/.ssh; set UserKnownHostsFile to a file inside ~/.ssh, " +
		"or connect once with ssh to save the key, then connect with sshc again"
}

func (failure *KnownHostsOutsideWorkspaceError) Unwrap() error { return failure.Err }

func (failure *KnownHostsOutsideWorkspaceError) sentence() string {
	return "UserKnownHostsFileの" + failure.Path + "は~/.sshの外にあるため、ホスト鍵を保存できませんでした。" +
		"UserKnownHostsFileに~/.sshの中のファイルを指定するか、sshで一度接続して鍵を登録してから、接続し直してください。"
}

// HostKeys は、known_hosts との突き合わせである。
//
// 読み書きを関数として受け取り、UI と接続処理が同じ known_hosts を使用できるようにする。
// どのファイルを読み、どこへ書くかは Target.KnownHosts が決める。
type HostKeys struct {
	// Read は known_hosts のファイルひとつの中身を返す。無いファイルは空として返す。
	// nil なら、既知のホストは一つも無い。
	Read func(path string) ([]byte, error)
	// Add は受け入れた鍵を path の known_hosts へ書く。nil なら覚えない。接続は
	// できるが、次も尋ねる。knownhosts.ErrNotWritable は、書かない場所（~/.ssh の外）を
	// 指していたことを表し、accept-new と no の接続を失敗にする（KnownHostsOutsideWorkspaceError）。
	// knownhosts.ErrSymlinkPath は接続を失敗にする（KnownHostsSymlinkError）。
	Add func(path string, candidate knownhosts.Candidate) error
	// DeletablePath は、path の known_hosts の行を sshc が削除できるなら、削除の操作が
	// 名指すパスを返す。鍵が変わったホストの古い鍵を、画面から削除できるかを伝えるのに使う。
	// nil なら、どの行も削除できない。
	DeletablePath func(path string) (string, bool)
	// DeleteSaved は、鍵が変わったホストを断ったあとに尋ね、ユーザーが認めたときに、比べた
	// 古い鍵の行を known_hosts から削除する。nil なら尋ねない。画面のあるエンジンは、終わった
	// 接続の隣で尋ねるので使わない。
	DeleteSaved func(saved []terminal.SavedHostKey) error
}

// hostKeyLookup は、ひとつの接続（ホップ）の known_hosts の照合である。
//
// 名乗るホスト鍵アルゴリズムの選択（algorithms）と鍵の照合（callback）は、同じ
// known_hosts の行を使う。ファイルは一度だけ読んで解析する。組織が配る
// GlobalKnownHostsFile は数十 MiB になり、接続のたびに二度読むと接続が遅くなる。
//
// x/crypto は、接続中の鍵の再交換（rekey）で、前に受け入れた鍵と違う鍵が来たときにも
// callback を呼ぶ。そのときは known_hosts と照合し直さずに断る。照合し直すと、セッションの
// 途中で問いを出し、ユーザーの打鍵を答えとして読む。
// 答えを待つ間に切られてつなぎ直すときも、同じ lookup を使う。読んだ行には、確認して
// 受け入れた鍵が入っていないので、覚えた鍵と比べて、同じ問いを出さない。
type hostKeyLookup struct {
	keys   HostKeys
	target Target

	load    sync.Once
	entries []hostEntry
	err     error

	// mutex は firstKey を守る。
	mutex sync.Mutex
	// firstKey は、最初の鍵交換で受け入れたホスト鍵（SSH の wire 形式）である。
	// まだ受け入れていなければ nil。
	firstKey []byte
	// confirmedByPerson は、firstKey をユーザーが問いに答えて受け入れたかである。答えを
	// 待つ間にサーバーが接続を切っていたら、つなぎ直す（Dialer.connectOne）。
	confirmedByPerson bool
}

func (h HostKeys) lookup(target Target) *hostKeyLookup {
	return &hostKeyLookup{keys: h, target: target}
}

// hostEntries は、この接続先についての known_hosts の行を、最初の呼び出しで一度だけ集める。
func (lookup *hostKeyLookup) hostEntries() ([]hostEntry, error) {
	lookup.load.Do(func() { lookup.entries, lookup.err = lookup.keys.entriesFor(lookup.target) })
	return lookup.entries, lookup.err
}

// callback は、この接続のためのホスト鍵検証を返し、検証の経過を接続ログにも書く。
//
// 問いを出す先を引数で受け取るのは、それが接続ごとに違うからである。尋ねる
// のは、その接続を開いたターミナルでなければならない。別のターミナルに出た問いは、
// 誰も判定できないまま接続を止める。
//
// 鍵のフィンガープリントと照合の結果を言うのは、「一致しない鍵」と断られたユーザーが、
// どの鍵が来て known_hosts のどれと比べたのかを知る手段が他に無いからである。
func (lookup *hostKeyLookup) callback(prompt Prompter, trace *tracer) ssh.HostKeyCallback {
	target := lookup.target
	return func(_ string, _ net.Addr, key ssh.PublicKey) error {
		trace.say(connectionlog.Detailed, "サーバーのホスト鍵：%s", describeKey(key))
		verdict, err := lookup.verify(key, prompt)
		for _, conflicting := range verdict.conflicting {
			trace.say(connectionlog.Detailed, "%sの%d行目には別の鍵があります：%s %s",
				conflicting.at.path, conflicting.at.number, conflicting.entry.KeyType, conflicting.entry.Fingerprint)
		}
		if err != nil {
			trace.say(connectionlog.Detailed, "ホスト鍵を受け入れませんでした：%v", err)
			return err
		}
		switch verdict.outcome {
		case hostKeyKnown:
			trace.say(connectionlog.Detailed, "ホスト鍵は%sの%d行目と一致しました。", verdict.matched.path, verdict.matched.number)
		case hostKeyUnchanged:
			trace.say(connectionlog.Detailed, "ホスト鍵は、この接続で最初に受け入れた鍵と同じです。")
		case hostKeyTrusted:
			trace.say(connectionlog.Detailed, "known_hostsに無いホストを、StrictHostKeyChecking %sに従って受け入れました。", target.Strict)
			if verdict.rememberedIn != "" {
				trace.announceAtInfo(target, "%sはknown_hostsに無い接続先なので、ホスト鍵を%sに保存しました（StrictHostKeyChecking %s）：%s",
					connectionTarget(target), verdict.rememberedIn, target.Strict, describeKey(key))
			}
		case hostKeyConfirmed:
			trace.say(connectionlog.Detailed, "known_hostsに無いホストを、確認のうえ受け入れました。")
		}
		acceptedUnknownHost := verdict.outcome == hostKeyTrusted || verdict.outcome == hostKeyConfirmed
		if acceptedUnknownHost && verdict.rememberedIn == "" {
			trace.say(connectionlog.Detailed, "この鍵はknown_hostsに保存しません。次回の接続でも確認が必要です。")
		}
		return nil
	}
}

// hostKeyVerdict は、提示された鍵をどう扱ったかである。接続ログが言うためにある。
//
// 断った場合にも conflicting は埋まる。「一致しない鍵」と言われたユーザーが
// 見たいのは、どのファイルのどの行のどの鍵と比べたかである。
type hostKeyVerdict struct {
	outcome hostKeyOutcome
	// matched は、一致した known_hosts の行である。outcome が hostKeyKnown の
	// ときだけ意味を持つ。
	matched knownHostsLocation
	// conflicting は、同じホストについて別の鍵を書いている known_hosts の行である。
	conflicting []hostEntry
	// rememberedIn は、受け入れた鍵を書いたファイルである。書かなかったら空。
	rememberedIn string
}

// knownHostsLocation は、known_hosts のファイルと、その中の行番号である。
type knownHostsLocation struct {
	path   string
	number int
}

// hostKeyOutcome は、提示された鍵をなぜ受け入れたかである。
type hostKeyOutcome int

const (
	// hostKeyKnown は、known_hosts の行と一致した。
	hostKeyKnown hostKeyOutcome = iota + 1
	// hostKeyTrusted は、StrictHostKeyChecking が尋ねずに受け入れる設定だった。
	hostKeyTrusted
	// hostKeyConfirmed は、ユーザーが問いに yes と答えた。
	hostKeyConfirmed
	// hostKeyUnchanged は、つなぎ直した接続で、最初の鍵交換で受け入れた鍵と
	// 同じ鍵が来た。
	hostKeyUnchanged
)

// defaultHostKeyAlgorithms は、他に手がかりが無いときに名乗る順である。
//
// 順番は OpenSSH の既定に合わせてある。x/crypto の既定表は ECDSA と RSA を
// Ed25519 より前に置くが、それに従うと、初めて接続するホストについて覚える鍵の種類が
// `ssh` の覚えるものと変わる。同じ known_hosts を二つのクライアントが書くのだから、
// 順番は揃っている方がよい。
//
// 証明書のアルゴリズムは入れない。このクライアントは証明書を読まないので、
// 名乗れば、受け取っても突き合わせられないものを相手に選ばせることになる。
var defaultHostKeyAlgorithms = []string{
	ssh.KeyAlgoED25519,
	ssh.KeyAlgoECDSA256, ssh.KeyAlgoECDSA384, ssh.KeyAlgoECDSA521,
	ssh.KeyAlgoRSASHA512, ssh.KeyAlgoRSASHA256,
}

// algorithms は、この接続で名乗るホスト鍵アルゴリズムを優先順に返す。
//
// known_hosts に持っている種類を先に置く。これが無いと順番を決めるのは
// x/crypto の既定表になり、そこでは RSA と ECDSA が Ed25519 より前にある。
// 三種類の鍵を持つ普通の Ubuntu が相手だと RSA が選ばれ、known_hosts にある
// のが ed25519 の 1 行だけなら、正しいホストの正しい鍵が「一致しない鍵」として
// 現れる。実際そうなっていた。変わったのは相手ではなく、こちらの選び方で
// ある。OpenSSH が同じ場面で ed25519 を選ぶのは、すでに持っている種類を
// 先に置いているからで、ここがしているのはそれと同じことである。
//
// 持っていない種類も、既定の順で後ろに続ける。作り直したサーバーは、known_hosts にある種類の鍵を持って
// いないことがある。持っている種類だけを名乗ると、鍵を受け取る前に「共通のアルゴリズムが無い」で終わり、
// 鍵が変わったことを伝えられない。違う種類の鍵が来ても、known_hosts にこのホストの行があれば変わった鍵として
// 断る（verifyAgainstKnownHosts）ので、確かめずに受け入れることはない。
//
// 設定に HostKeyAlgorithms が書かれていれば、それが順序である。OpenSSH は
// その指定があるとき known_hosts による並べ替えを行わない。ユーザーが決めた順を、
// こちらの都合で作り変えない。
//
// 知らないホストでは既定の順を返す。持っていない鍵について主張することは無いが、
// 何も渡さなければ x/crypto の順になり、それは `ssh` の順ではない。
//
// 実装していない方式は除く。x/crypto も除いて提示するので、残すと、接続ログの並びが実際の提示と違う。
func (lookup *hostKeyLookup) algorithms() []string {
	offered, _ := offerableHostKeyAlgorithms(lookup.preferredAlgorithms())
	return offered
}

// preferredAlgorithms は、設定か known_hosts から決めた、除く前の順を返す。
func (lookup *hostKeyLookup) preferredAlgorithms() []string {
	if len(lookup.target.HostKeyAlgorithms) > 0 {
		return lookup.target.HostKeyAlgorithms
	}
	// 読めないことをここで報告する必要はない。同じ読み取りの誤りは検証でも
	// 返り、そこが接続を止める。
	entries, _ := lookup.hostEntries()
	var algorithms []string
	for _, found := range entries {
		// 印の付いた行は、この接続で受け入れる鍵ではない。@revoked は拒む鍵で
		// あり、@cert-authority は鍵ではなく署名者である。
		if found.entry.Marker != "" {
			continue
		}
		algorithms = appendMissing(algorithms, signatureAlgorithms(found.entry.KeyType))
	}
	return appendMissing(algorithms, defaultHostKeyAlgorithms)
}

// appendMissing は、algorithms に無いものだけを、additional の順で後ろに足す。
func appendMissing(algorithms, additional []string) []string {
	for _, algorithm := range additional {
		if !slices.Contains(algorithms, algorithm) {
			algorithms = append(algorithms, algorithm)
		}
	}
	return algorithms
}

// Knows は、照合に使う known_hosts のどれかが、このホストの鍵をすでに持っているかを
// 報告する。@revoked と @cert-authority の行は鍵として数えない。
//
// 保存したパスワードで接続する非対話の処理は、未知のホストの確認に答えられない。
// 画面は保存の前にこれを尋ね、接続と同じ照合で警告を出す。
func (h HostKeys) Knows(target Target) (bool, error) {
	entries, err := h.entriesFor(target)
	if err != nil {
		return false, err
	}
	for _, found := range entries {
		if found.entry.Marker == "" {
			return true, nil
		}
	}
	return false, nil
}

// hostEntry は、このホストについて known_hosts に書かれた行ひとつである。
type hostEntry struct {
	at    knownHostsLocation
	entry *knownhosts.Entry
	// digest は、読んだときの行の印である（knownhosts.ContentDigest）。
	digest string
}

// entriesFor は、照合に使うすべての known_hosts から、このホストについての行を
// OpenSSH が読む順（UserKnownHostsFile、GlobalKnownHostsFile）に集める。
func (h HostKeys) entriesFor(target Target) ([]hostEntry, error) {
	if target.KnownHosts.ExpansionError != nil {
		return nil, target.KnownHosts.ExpansionError
	}
	if h.Read == nil {
		return nil, nil
	}
	field := target.KnownHostsField()
	var found []hostEntry
	for _, path := range target.KnownHosts.all() {
		contents, err := h.Read(path)
		if err != nil {
			return nil, err
		}
		for _, line := range knownhosts.ParseFile(contents).Lines {
			if line.Entry != nil && line.Entry.MatchesHost(field) {
				found = append(found, hostEntry{
					at: knownHostsLocation{path: path, number: line.Number}, entry: line.Entry,
					digest: knownhosts.ContentDigest([]byte(line.Raw)),
				})
			}
		}
	}
	return found, nil
}

// signatureAlgorithms は、known_hosts が書く鍵の種類を、交渉で名乗る署名
// アルゴリズムへ広げる。
//
// RSA だけは、鍵の種類と署名アルゴリズムが一対一ではない。known_hosts は
// ssh-rsa としか書かないが、それをそのまま名乗ると SHA-1 の署名だけを求める
// ことになり、SHA-1 を断る今どきのサーバーとは接続できない。同じ鍵で名乗れる
// SHA-2の二つをOpenSSHと同じ順で返す。SHA-1のssh-rsaはユーザーが
// HostKeyAlgorithmsで明示した接続だけに限る。
func signatureAlgorithms(keyType string) []string {
	if keyType == ssh.KeyAlgoRSA {
		return []string{ssh.KeyAlgoRSASHA512, ssh.KeyAlgoRSASHA256}
	}
	return []string{keyType}
}

// verify は、最初の鍵交換では提示された鍵を known_hosts と照合して受け入れた鍵を
// 覚え、そのあと（つなぎ直した接続と、鍵の再交換）では覚えた鍵と比べる。
func (lookup *hostKeyLookup) verify(key ssh.PublicKey, prompt Prompter) (hostKeyVerdict, error) {
	lookup.mutex.Lock()
	defer lookup.mutex.Unlock()
	if lookup.firstKey != nil {
		if !bytes.Equal(lookup.firstKey, key.Marshal()) {
			return hostKeyVerdict{}, ErrHostKeyChangedDuringRekey
		}
		return hostKeyVerdict{outcome: hostKeyUnchanged}, nil
	}
	verdict, err := lookup.verifyAgainstKnownHosts(key, prompt)
	if err == nil {
		lookup.firstKey = key.Marshal()
		lookup.confirmedByPerson = verdict.outcome == hostKeyConfirmed
	}
	return verdict, err
}

// tookConfirmation は、ユーザーが答えて受け入れた鍵があるかを返し、その印を消す。つなぎ直すのを
// 1回だけにするためである。
func (lookup *hostKeyLookup) tookConfirmation() bool {
	lookup.mutex.Lock()
	defer lookup.mutex.Unlock()
	confirmed := lookup.confirmedByPerson
	lookup.confirmedByPerson = false
	return confirmed
}

// verifyAgainstKnownHosts は、提示された鍵を known_hosts のすべてのファイルと照合する。
//
// OpenSSH と同じく、どのファイルのどの行でも @revoked の同じ鍵があれば断り、
// 印の無い同じ鍵があれば既知とし、同じホストに別の鍵しか無ければ変わった鍵として
// 断る。組織が GlobalKnownHostsFile で配った鍵は、ここで照合される。
func (lookup *hostKeyLookup) verifyAgainstKnownHosts(key ssh.PublicKey, prompt Prompter) (hostKeyVerdict, error) {
	offered := base64.StdEncoding.EncodeToString(key.Marshal())
	var verdict hostKeyVerdict
	if err := refuseRevokedHostKey(lookup.target.RevokedHostKeys, key); err != nil {
		return verdict, err
	}
	entries, err := lookup.hostEntries()
	if err != nil {
		return verdict, err
	}
	for _, found := range entries {
		if strings.EqualFold(found.entry.Marker, "@revoked") && found.entry.Key == offered {
			return verdict, fmt.Errorf("%w: it is marked @revoked in %s line %d", ErrHostKeyRevoked, found.at.path, found.at.number)
		}
	}
	for _, found := range entries {
		// @cert-authority は、その鍵で署名された証明書を認めるという意味であり、
		// ホスト鍵そのものではない。証明書はこのクライアントがまだ扱わないので、
		// 一致の判断からは外す。
		if found.entry.Marker != "" {
			continue
		}
		if found.entry.Key == offered {
			return hostKeyVerdict{outcome: hostKeyKnown, matched: found.at}, nil
		}
		verdict.conflicting = append(verdict.conflicting, found)
	}
	if len(verdict.conflicting) > 0 {
		return verdict, &HostKeyChangedError{Change: lookup.describeChange(key, verdict.conflicting)}
	}
	verdict.outcome, verdict.rememberedIn, err = lookup.keys.accept(lookup.target, key, offered, prompt)
	return verdict, err
}

// accept は、未知のホストをどう扱うかを StrictHostKeyChecking で決める。受け入れた
// 鍵を書いたファイルも返す。target.Strict は NewTarget が yes・no・accept-new・ask に
// 揃えてある。
func (h HostKeys) accept(target Target, key ssh.PublicKey, offered string, prompt Prompter) (hostKeyOutcome, string, error) {
	switch target.Strict {
	case "yes":
		return 0, "", ErrHostKeyUnknown
	case "no", "accept-new":
		rememberedIn, err := h.remember(target, key, offered)
		return hostKeyTrusted, rememberedIn, err
	}

	if prompt == nil {
		return 0, "", ErrHostKeyUnknown
	}
	accepted, err := prompt.Confirm(UnknownHostPrompt(target, key))
	if err != nil {
		return 0, "", err
	}
	if !accepted {
		return 0, "", ErrHostKeyDeclined
	}
	rememberedIn, err := h.remember(target, key, offered)
	var outside *KnownHostsOutsideWorkspaceError
	if errors.As(err, &outside) {
		// ユーザーがフィンガープリントを見て受け入れた。保存できなくても次の接続でまた尋ねるので、
		// 別の鍵を確認なしに受け入れることにはならない。
		return hostKeyConfirmed, "", nil
	}
	return hostKeyConfirmed, rememberedIn, err
}

// remember は、受け入れた鍵を UserKnownHostsFile の最初のファイルへ書き、書いた
// ファイルを返す。UserKnownHostsFile が none か /dev/null のときは書かずに空を返す。
// ~/.ssh の外のファイルには書けず KnownHostsOutsideWorkspaceError を、~/.ssh の中でも
// リンクを経由するファイルには KnownHostsSymlinkError を返す。
func (h HostKeys) remember(target Target, key ssh.PublicKey, offered string) (string, error) {
	if h.Add == nil || len(target.KnownHosts.User) == 0 {
		return "", nil
	}
	path := target.KnownHosts.User[0]
	// /dev/null は、鍵を覚えないというユーザーの指定である。OpenSSH も書いた鍵を捨てる。
	if path == os.DevNull {
		return "", nil
	}
	fingerprint, err := knownhosts.Fingerprint(offered)
	if err != nil {
		return "", err
	}
	host, port := target.HostName, knownhosts.ParsePort(target.Port)
	if target.HostKeyAlias != "" {
		// OpenSSH は HostKeyAlias をポートなしの名前として書く。
		host, port = target.HostKeyAlias, knownhosts.DefaultPort
	}
	err = h.Add(path, knownhosts.Candidate{
		Host: host, Port: port, KeyType: key.Type(), Key: offered, Fingerprint: fingerprint,
		HashHost: target.HashKnownHosts,
	})
	switch {
	case errors.Is(err, knownhosts.ErrNotWritable):
		return "", &KnownHostsOutsideWorkspaceError{Path: path, Err: err}
	case errors.Is(err, knownhosts.ErrSymlinkPath):
		return "", &KnownHostsSymlinkError{Path: path, Err: err}
	case err != nil:
		return "", err
	}
	return path, nil
}

// UnknownHostPrompt は、OpenSSH が同じ場面で出す問いに寄せた文言である。
//
// フィンガープリントを見せるのは、そのユーザーが別の手段で確かめられるようにするため
// である。見せずに「続けますか」とだけ尋ねるのは、確かめる手段を持たない問いである。
func UnknownHostPrompt(target Target, key ssh.PublicKey) string {
	fingerprint := ssh.FingerprintSHA256(key)
	return fmt.Sprintf(
		"The authenticity of host '%s' cannot be established.\r\n"+
			"%s key fingerprint is %s.\r\n"+
			"Are you sure you want to continue connecting (yes/no)? ",
		hostDisplayName(target.Alias, target.HostName), strings.ToUpper(key.Type()), fingerprint)
}

// hostDisplayName は、問いの文でホストを指す名前である。接続名がホスト名と違えば両方を書く。
func hostDisplayName(alias, hostName string) string {
	if alias != "" && alias != hostName {
		return alias + " (" + hostName + ")"
	}
	return hostName
}

// KnownHostsField は、known_hosts でこのホストを探す名前である。
//
// HostKeyAlias があればそれをそのまま使う。無ければ HostName と Port から
// internal/knownhosts の HostField が作る。鍵を書く Service も同じ関数を使うので、
// 受け入れて書いた鍵に次の接続が一致する。
func (t Target) KnownHostsField() string {
	if t.HostKeyAlias != "" {
		return t.HostKeyAlias
	}
	return knownhosts.HostField(t.HostName, knownhosts.ParsePort(t.Port))
}
