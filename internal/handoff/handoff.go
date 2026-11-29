// Package handoff は、動作中のアプリケーションが同じバイナリのコマンドライン
// 起動に自分の居場所を伝えるための仕組みである。
package handoff

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"sshc/internal/filelock"
	"sshc/internal/randomid"
	"sshc/internal/storage"
)

// FileName は、アプリケーションの状態ディレクトリ内のハンドオフファイル。
const FileName = "cli"

// EngineHost は、engine が待ち受ける唯一のアドレスである。engine は IPv4 の
// loopback にだけ listen し、HTTP の Security middleware は Host をこの値と
// ポートの組に固定する。listen する側、Host を確かめる側、handoff の URL を
// 検証する側が同じ値を使う。
const EngineHost = "127.0.0.1"

// MutationLockName は、公開ファイルと別 inode に固定して保持する。cli 自体を lock
// すると Rename のたびに lock の対象 inode が替わり、Write と Remove を直列化
// できなくなる。
const MutationLockName = ".cli.mutation.lock"

// mutationLockWait は、別プロセスの Write や Remove が終わるのを待つ上限である。
// どちらも小さいファイルを 1 つ書くか消すだけで、数ミリ秒で終わる。遅いディスクでも
// 待ちきれる長さにし、止まったプロセスが握り続けても engine の起動と停止を
// 止めたままにしない。
const mutationLockWait = 5 * time.Second

// handoffDocumentMaxSize は一般のストレージ上限と分ける。handoff は loopback endpoint
// 1 件と短い bearer secret だけを含むため、4 KiB で将来の schema field にも対応できる。
const handoffDocumentMaxSize = 4 << 10

// Owner は、engine の生存期間を引き受ける相手を表す。
//
// 現在の所有者は engine のみである。値は handoff 先の engine を識別し、別の engine
// へ接続していないことを検証するために保持する。
type Owner string

const (
	OwnerEngine Owner = "engine"

	SchemaVersion   = 1
	ProtocolVersion = 1
)

var (
	// ErrInvalid は、同じバージョンであっても接続先として安全でない文書を表す。
	ErrInvalid = errors.New("invalid handoff document")
	// ErrSchemaVersion は、文書の構造を CLI が理解できないことを表す。
	ErrSchemaVersion = errors.New("unsupported handoff schema version")
	// ErrProtocolVersion は、CLI と実行中 app の通信規約が一致しないことを表す。
	ErrProtocolVersion = errors.New("unsupported handoff protocol version")
	// ErrDocumentTooLarge は、ハンドオフ専用の小さい入力上限を超えた文書を表す。
	ErrDocumentTooLarge = errors.New("handoff document is too large")
)

// Handoff は、この実行がどこで待ち受けているか、誰が所有しているか、そして
// 呼び出し側がファイルを読んだことを何が証明するかを保持する。
type Handoff struct {
	SchemaVersion   int    `json:"schemaVersion"`
	URL             string `json:"url"`
	Secret          string `json:"secret"`
	Owner           Owner  `json:"owner"`
	PID             int    `json:"pid"`
	Version         string `json:"version"`
	ProtocolVersion int    `json:"protocolVersion"`
	// RunTargetCompatibility は、このエンジンを実行先として使えるかを決める番号
	// （remoteengine.Compatibility）である。検証しない。この番号を書かない古い sshc の
	// handoff も、0 として読めなければならない。
	RunTargetCompatibility int `json:"runTargetCompatibility"`
}

// HeaderName は、コマンドラインからのリクエストにシークレットを載せる。
const HeaderName = "X-SSHC-CLI"

// Mint は、一回の実行のためのシークレットを返す。
func Mint(random io.Reader) (string, error) {
	return randomid.Token(random)
}

// temporaryPrefix は、公開前の文書を同じディレクトリに隠す名前の先頭。
const temporaryPrefix = "." + FileName + ".tmp-"

// Write は検証済みの文書を同じディレクトリ内で原子的に置き換える。
//
// 一時ファイルを別の場所に置くと Rename が copy になり、読み手が途中の JSON を
// 見られる。したがって公開直前まで同じディレクトリに隠し、同期してから名前だけを
// 差し替える。置き換えそのものはワークスペースの他のファイルと同じ
// storage.WriteAtomicFile で行う。
func Write(directory string, document Handoff) error {
	return write(directory, document, defaultWriteOperations())
}

type writeOperations struct {
	marshal func(any) ([]byte, error)
	// ensureDirectory の OS の実装は、handoffFileOperations と同じく symlink を
	// たどらない。
	ensureDirectory func(string) error
	// fileSystem は原子的な置き換えを担う。nil なら OS の実装で、親ディレクトリを
	// symlink をたどらずに開き、Windows では ACL を絞る。
	fileSystem storage.FileSystem
}

// handoffFileOperations の OS の実装（と lockMutation）は、どれもパスの途中も
// 最後も symlink をたどらない。Windows はさらに所有者と DACL を確かめる。
// handoff の secret を別の場所から読まされたり、symlink の先に lock file を
// 作らされたりしないためで、ワークスペースのほかの非公開ファイルと同じ扱いである。
type handoffFileOperations struct {
	open   func(string) (*os.File, error)
	read   func(io.Reader) ([]byte, error)
	remove func(*os.File, string) error
}

// write は operations を値で受け取り、失敗テストが変更可能なグローバル状態を介さずに
// 1 つの操作だけを差し替えられるようにする。
func write(directory string, document Handoff, operations writeOperations) error {
	if err := validate(document); err != nil {
		return err
	}
	marshal := operations.marshal
	if marshal == nil {
		marshal = json.Marshal
	}
	body, err := marshal(document)
	defer clear(body)
	if err != nil {
		return err
	}
	if len(body) > handoffDocumentMaxSize {
		return ErrDocumentTooLarge
	}
	if err := operations.ensureDirectory(directory); err != nil {
		return err
	}
	release, err := lockMutation(directory)
	if err != nil {
		return err
	}
	defer release()
	fileSystem := operations.fileSystem
	if fileSystem == nil {
		fileSystem = storage.OSFileSystem{}
	}
	return storage.WriteAtomicFile(fileSystem, filepath.Join(directory, FileName), temporaryPrefix, storage.FilePermission, body)
}

// Read は、動作中のアプリケーションが残した検証済みの文書を返す。
//
// mutation lock は取らない。Rename により、見えるのは常に完全な旧文書か新文書
// だけである。Remove の側は違う。あちらは lock を保持したまま
// readValidatedHandleWith を呼び、比較と削除の間に Write が割り込めないように
// する。
func Read(directory string) (Handoff, error) {
	return readValidatedWith(directory, defaultHandoffFileOperations().open)
}

func readValidatedWith(directory string, open func(string) (*os.File, error)) (Handoff, error) {
	document, file, err := readValidatedHandle(filepath.Join(directory, FileName), open)
	if err != nil {
		return Handoff{}, err
	}
	if err := file.Close(); err != nil {
		return Handoff{}, err
	}
	return document, nil
}

func readValidatedHandle(path string, open func(string) (*os.File, error)) (Handoff, *os.File, error) {
	operations := defaultHandoffFileOperations()
	operations.open = open
	return readValidatedHandleWith(path, operations)
}

func readValidatedHandleWith(path string, operations handoffFileOperations) (Handoff, *os.File, error) {
	file, err := operations.open(path)
	if err != nil {
		return Handoff{}, nil, err
	}
	read := operations.read
	if read == nil {
		read = readHandoffBody
	}
	body, err := read(file)
	defer clear(body)
	if err != nil {
		_ = file.Close()
		return Handoff{}, nil, err
	}
	document, err := decode(body)
	if err != nil {
		_ = file.Close()
		return Handoff{}, nil, err
	}
	return document, file, nil
}

// Parse は、ファイルではなく受け取った中身から handoff を読む。SSH の接続先の engine の
// handoff を、接続先で読んだ中身から確かめるために使う。ファイルの持ち主と権限は、
// 読んだ側（接続先の同じユーザー）が確かめたことになる。
func Parse(body []byte) (Handoff, error) {
	if len(body) > handoffDocumentMaxSize {
		return Handoff{}, ErrDocumentTooLarge
	}
	return decode(body)
}

func decode(body []byte) (Handoff, error) {
	var document Handoff
	if err := json.Unmarshal(body, &document); err != nil {
		return Handoff{}, fmt.Errorf("%w: cannot decode document", ErrInvalid)
	}
	if err := validate(document); err != nil {
		return Handoff{}, err
	}
	return document, nil
}

func readHandoffBody(reader io.Reader) ([]byte, error) {
	body, err := io.ReadAll(io.LimitReader(reader, handoffDocumentMaxSize+1))
	if err != nil {
		return body, err
	}
	if len(body) > handoffDocumentMaxSize {
		return body, ErrDocumentTooLarge
	}
	return body, nil
}

// Remove は、そこに残っているのがこの実行のシークレットを持つ文書だけを取り除く。
//
// URL や PID は次の実行で偶然再利用され得るが、実行ごとに発行するシークレットは再利用
// されない。そのため secret だけが、後から来た別 engine を消さない所有権になる。
func Remove(directory, secret string) error {
	return removeWith(directory, secret, defaultHandoffFileOperations())
}

func removeWith(directory, secret string, operations handoffFileOperations) error {
	// 一度も書かれていない state directory には、消すものも無い。ロックを取ると
	// ディレクトリを作ってしまうので、先に確かめる。
	if _, err := os.Lstat(directory); errors.Is(err, os.ErrNotExist) {
		return nil
	}
	release, err := lockMutation(directory)
	if err != nil {
		return err
	}
	defer release()

	path := filepath.Join(directory, FileName)
	found, file, err := readValidatedHandleWith(path, operations)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if found.Secret != secret {
		return file.Close()
	}
	err = operations.remove(file, path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}

// lockMutation は Write 全体と Remove の比較・削除を一つの臨界区間にする。
// 別プロセスの Write と Remove も同じロックで待ち合わせる。
func lockMutation(directory string) (func() error, error) {
	return filelock.AcquireWithin(filepath.Join(directory, MutationLockName), mutationLockWait)
}

func validate(document Handoff) error {
	if document.SchemaVersion != SchemaVersion {
		return fmt.Errorf("%w: got %d, want %d", ErrSchemaVersion, document.SchemaVersion, SchemaVersion)
	}
	if document.ProtocolVersion != ProtocolVersion {
		return fmt.Errorf("%w: got %d, want %d", ErrProtocolVersion, document.ProtocolVersion, ProtocolVersion)
	}
	if document.Owner != OwnerEngine {
		return fmt.Errorf("%w: unknown owner", ErrInvalid)
	}
	if document.Secret == "" {
		return fmt.Errorf("%w: empty secret", ErrInvalid)
	}
	if document.PID <= 0 {
		return fmt.Errorf("%w: pid must be positive", ErrInvalid)
	}
	if document.Version == "" {
		return fmt.Errorf("%w: empty version", ErrInvalid)
	}
	if err := validateEngineURL(document.URL); err != nil {
		return err
	}
	return nil
}

// validateEngineURL は、engine が書く形 `http://127.0.0.1:<port>` だけを受け付ける。
// port は engine が待ち受けられる EnginePort の範囲に限る。
// engine は Host が違う要求を 403 で断り、::1 では待ち受けていない。localhost や
// ほかの loopback、ポートなしの URL を通すと、CLI は文書の誤りではなく「engine を
// 確かめられない」「動いていない」と取り違えて報告する。
func validateEngineURL(raw string) error {
	portText, found := strings.CutPrefix(raw, "http://"+EngineHost+":")
	port, err := strconv.ParseUint(portText, 10, 16)
	if !found || err != nil || strconv.FormatUint(port, 10) != portText || EnginePort(int(port)) != nil {
		return fmt.Errorf("%w: URL must be http://%s:<port> with a port from %d to %d",
			ErrInvalid, EngineHost, MinEnginePort, MaxEnginePort)
	}
	return nil
}
