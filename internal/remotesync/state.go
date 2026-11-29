package remotesync

import (
	"encoding/json"
	"errors"
	"io/fs"
	"path/filepath"
	"slices"

	"sshc/internal/storage"
	"sshc/internal/strictjson"
)

// StatePath は、このマシンが最後に何を同期したかを記録する場所。ワークスペース
// ルートからの相対である。他のすべてのファイルと同じくトランザクションマネージャを
// 通して書かれるので、同期の記録が書きかけで残ることはない。
const StatePath = "sshc/sync-state.json"

const stateSchemaVersion = 1

// state は、最後に成功した同期についての、このマシンの記録。
type state struct {
	SchemaVersion int `json:"schemaVersion"`
	// ETag は、このマシンが最後に push または pull したスナップショットを識別する。
	// 次の条件付き書き込みが比較される世代である。
	ETag string `json:"etag"`
	// Key は、その ETag が属するオブジェクト。世代はひとつのオブジェクトについての
	// 事実なので、設定を別のオブジェクトへ向けること、新しいパスや、オブジェクトに
	// 正直な名前を与えた改名、は、保存された世代を無意味にする。これがないと、次の
	// push は存在しないオブジェクトの世代を要求し、「別のマシンが push した」として
	// 拒否され、そこで勧められた pull は、pull すべきものを何ひとつ見つけられな
	// かった。
	Key string `json:"key"`
	// Target は Endpoint、Bucket、Region、Key から作る同期先の識別子。同じ Key を
	// 使う別バケットへ設定を変えたとき、以前の ETag と Base を流用しないために持つ。
	// 認証情報と direction は同期先そのものではないため含めない。
	Target string `json:"target,omitempty"`
	// Base は、そのスナップショットのマニフェスト。あとの pull に「別のマシンで削除
	// された」と「前回の同期以降ここで作られた」の違いを教えるのが、これで
	// ある。
	Base *Manifest `json:"base"`
	// Origin は、このインストールの不透明な ID。一度だけ生成され、マシンに関する何から
	// も導出されない。
	Origin string `json:"origin"`
	// LastOperation は、最後に成功した push か apply。設定のときに置いたファイルを含まない
	// スナップショット（placeSetupSnapshot）だけを記録しているあいだは nil で、このマシンは
	// まだ同期していないと表示する。
	LastOperation *SyncOperation `json:"lastOperation"`
}

func (s *Service) statePath() string {
	return filepath.Join(s.workspace.Root(), filepath.FromSlash(StatePath))
}

func (s *Service) readState() (state, error) {
	body, err := s.readStateFile()
	if err != nil || body == nil {
		return state{}, err
	}
	var parsed state
	if err := strictjson.Decode(body, &parsed); err != nil || parsed.SchemaVersion != stateSchemaVersion ||
		parsed.ETag == "" || parsed.Key == "" || parsed.Base == nil ||
		parsed.Base.SchemaVersion != SchemaVersion || !hasOnlySafeModes(*parsed.Base) {
		// 壊れた state ファイルや、別の版のマニフェスト、checkModeを通らないModeを基準に
		// 持つ state は回復可能である。次の pull はこのマシンを、一度も同期していない
		// マシンとして扱う。それは保守的な扱いだ、何も削除せず、推測する代わりに衝突として
		// 報告する。
		return state{}, nil
	}
	return parsed, nil
}

// readStateFile は、state のファイルの中身をそのまま返す。無ければ nil を返す。
func (s *Service) readStateFile() ([]byte, error) {
	body, err := s.workspace.FileSystem().ReadFile(s.statePath())
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	return body, err
}

// restoreStateFile は、state のファイルを readStateFile が返した中身へ戻す。previous が nil なら
// ファイルを消す。readState を通さずにバイト列のまま戻すのは、読めなかった state も読めないまま
// （一度も同期していないマシンとして）残すためである。
func (s *Service) restoreStateFile(previous []byte) error {
	precondition, err := s.localPrecondition(s.statePath())
	if err != nil {
		return err
	}
	request := storage.Request{Operation: "sync.state"}
	switch {
	case previous != nil:
		request.Changes = []storage.Change{{
			Path: s.statePath(), Contents: previous, Precondition: precondition, SkipBackup: true,
		}}
	case precondition.Exists:
		request.Removals = []storage.Removal{{Path: s.statePath(), Precondition: precondition}}
	default:
		return nil
	}
	_, err = s.transactions.Commit(request)
	return err
}

// hasOnlySafeModesは、manifestのすべてのentryのModeがcheckModeを通るかを返す。
func hasOnlySafeModes(manifest Manifest) bool {
	return !slices.ContainsFunc(manifest.Files, func(entry Entry) bool { return checkMode(entry.Mode) != nil })
}

func (s *Service) writeState(next state) error {
	change, err := s.stateChange(next)
	if err != nil {
		return err
	}
	_, err = s.transactions.Commit(storage.Request{
		Operation:   "sync.state",
		Directories: changeDirectories(s.workspace.Root(), []storage.Change{change}),
		Changes:     []storage.Change{change},
	})
	return err
}

func (s *Service) stateChange(next state) (storage.Change, error) {
	next.SchemaVersion = stateSchemaVersion
	base, err := s.withKeyedDigests(next.Base)
	if err != nil {
		return storage.Change{}, err
	}
	next.Base = base
	body, err := json.MarshalIndent(next, "", "  ")
	if err != nil {
		return storage.Change{}, err
	}
	body = append(body, '\n')
	precondition, err := s.localPrecondition(s.statePath())
	if err != nil {
		return storage.Change{}, err
	}
	return storage.Change{
		Path:         s.statePath(),
		Contents:     body,
		Precondition: precondition,
		// state はシークレットを含む文書の digest を鍵付きでしか持たず、シークレットを照合
		// できる値を含まない。このアプリケーション自身のファイルであり、同期のたびにその
		// 世代が増えるのは、バックアップディレクトリの中の雑音でしかない。
		SkipBackup: true,
	}, nil
}
