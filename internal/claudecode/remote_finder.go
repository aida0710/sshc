package claudecode

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"path"
	"strconv"
	"sync"
	"time"

	"sshc/internal/procstat"
)

// RemoteHost は、SSH の接続1つから、接続先の Claude Code を探すために借りる口である。sshclient が満たす。
type RemoteHost interface {
	// RunProbe は、同じ接続に exec のチャンネルを開いて command を動かし、標準入力に script を渡して、標準出力を
	// 返す。
	RunProbe(ctx context.Context, command string, script []byte) ([]byte, error)
	// Files は、同じ接続の SFTP で、接続先のファイルを読み書きする口を返す。SFTP のチャンネルは使い回す。
	Files(ctx context.Context) (WritableFiles, error)
}

// procDirectory は、接続先の Linux の、プロセスごとの情報を置くフォルダである。
const procDirectory = "/proc"

// maximumProcessStatBytes は、/proc/<pid>/stat として読む大きさの上限である。実物は 300 バイトほどで、名前（comm）
// も 64 バイトまでなので、これを超えるものは読まない。
const maximumProcessStatBytes = 4 << 10

var (
	// errNoCacheFolder は、接続先の Claude Code の環境変数から、ユーザーのキャッシュのフォルダを決められないことを
	// 表す。
	errNoCacheFolder = errors.New("claudecode: the cache folder of the remote user is unknown")
	errMalformedStat = errors.New("claudecode: the process stat is malformed")
)

// RemoteFinder は、SSH の接続1つの対話のシェルが、前面で動かしている Claude Code を探す。
//
// 特定は exec のチャンネルで1度だけ行う（remote_foreground_probe.sh）。そのあとは要求ごとに、シェルと Claude Code
// の /proc/<pid>/stat を SFTP で読み直して、特定したときと同じであることを確かめ、変わっていたら特定し直す。
//
// 接続先が Linux でない、exec や SFTP を断られた、対話のシェルを1つに決められない、スクリプトの出力が決めた形で
// ない、のどれかなら、その接続ではもう試さない。何度試しても変わらず、チャンネルを開くたびに接続先に記録が残る
// からである。
type RemoteFinder struct {
	host RemoteHost
	// mutex は、要求を1つずつ通す。特定のチャンネルを、同時に2つ開かないためでもある。
	mutex sync.Mutex
	// unavailable は、この接続では探せないと分かった理由である。
	unavailable error
	// identified は、特定した対話のシェルと、その前面のプロセスグループである。
	identified *remoteForeground
	// found は、identified の中に見つけた Claude Code である。まだ会話の記録が無いときは nil である。
	found *remoteClaudeCode
	tail  transcriptTail
}

// remoteClaudeCode は、接続先で見つけた Claude Code と、その会話の記録である。
type remoteClaudeCode struct {
	process    remoteProcess
	transcript string
	// record は、見つけたときの sessions/<pid>.json である。/clear や /resume で会話の番号が変わると、Claude Code
	// はこのファイルを書き直す。
	record fileStamp
	// resumption は、見つけたときに起動の引数から読んだ、同じ会話で起動し直すのに要るものである。引数は
	// プロセスが動いているあいだ変わらないので、見つけ直すまで読み直さない。
	resumption Resumption
}

// fileStamp は、ファイルが書き換わったかを、中身を読まずに見分けるための、大きさと時刻である。
type fileStamp struct {
	size     int64
	modified time.Time
}

func stampOf(info fs.FileInfo) fileStamp {
	return fileStamp{size: info.Size(), modified: info.ModTime()}
}

func (s fileStamp) same(other fileStamp) bool {
	return s.size == other.size && s.modified.Equal(other.modified)
}

// NewRemoteFinder は、接続 host の Claude Code を探すものを作る。接続ごとに1つ作り、接続と一緒に捨てる。
func NewRemoteFinder(host RemoteHost) *RemoteFinder {
	return &RemoteFinder{host: host}
}

// Find は、対話のシェルが前面で動かしている Claude Code の、会話の記録を返す。見つからなければ ErrNoTranscript を
// 返す。
func (f *RemoteFinder) Find(ctx context.Context) (Foreground, error) {
	f.mutex.Lock()
	defer f.mutex.Unlock()
	files, err := f.currentForeground(ctx)
	if err != nil {
		return Foreground{}, err
	}
	found, err := f.claudeCode(files)
	if err != nil {
		return Foreground{}, err
	}
	return Foreground{
		Transcript: Transcript{files: tailFiles{Files: files, tail: &f.tail}, path: found.transcript},
		Resumption: found.resumption,
	}, nil
}

// FindAttachedImages は、対話のシェルが前面で Claude Code を動かしていれば、渡す画像を置く接続先のフォルダを返す。
// 見つからなければ ErrNoClaudeCode を返す。
//
// 起動してまだ1度も発言していない Claude Code は会話の記録を持たないので、動いているあいだの記録
// （sessions/<プロセスの番号>.json）で見分ける。Claude Code は貼り付けた絶対パスで画像を読むので、前面に2つ
// あっても、先に見つけたほうのユーザーのキャッシュのフォルダでよい。
func (f *RemoteFinder) FindAttachedImages(ctx context.Context) (AttachedImageFolder, error) {
	f.mutex.Lock()
	defer f.mutex.Unlock()
	files, err := f.currentForeground(ctx)
	if err != nil {
		return AttachedImageFolder{}, errors.Join(ErrNoClaudeCode, err)
	}
	for _, process := range f.identified.processes {
		if process.configDirectory == "" {
			continue
		}
		if _, err := readSessionRecord(files, process.configDirectory, process.process); err == nil {
			return remoteAttachedImageFolder(files, process.cacheDirectory), nil
		}
	}
	return AttachedImageFolder{}, ErrNoClaudeCode
}

// currentForeground は、接続先のファイルを読み書きする口を返す。特定した前面のプロセスグループ（identified）が
// 古ければ、返す前に特定し直す。
func (f *RemoteFinder) currentForeground(ctx context.Context) (WritableFiles, error) {
	if f.unavailable != nil {
		return nil, errors.Join(ErrNoTranscript, f.unavailable)
	}
	files, err := f.host.Files(ctx)
	if err != nil {
		return nil, f.giveUp(ctx, err)
	}
	if f.identified == nil || !f.stillInFront(files) {
		if err := f.identify(ctx); err != nil {
			return nil, err
		}
	}
	return files, nil
}

// InteractiveShell は、接続の対話のシェルのプロセスの番号を返す。まだ特定していなければ、Find と同じく exec の
// チャンネルで1度だけ特定する。シェルの番号は接続のあいだ変わらないので、ペインの名前を決めるために接続先の前面を
// 読む側（sshclient）が、特定をここと分け合う。探せない接続では、Find と同じ理由のエラーを返す。
func (f *RemoteFinder) InteractiveShell(ctx context.Context) (int, error) {
	f.mutex.Lock()
	defer f.mutex.Unlock()
	if f.unavailable != nil {
		return 0, f.unavailable
	}
	if f.identified == nil {
		if err := f.identify(ctx); err != nil {
			return 0, err
		}
	}
	return f.identified.shell, nil
}

// giveUp は、この接続では探せないと決め、その理由を ErrNoTranscript として返す。要求が取り消されて止まったときと、
// 接続先が待つ上限までに答えなかったとき（混んでいた）は、次の要求で変わりうるので、決めずに返す。
func (f *RemoteFinder) giveUp(ctx context.Context, err error) error {
	if ctx.Err() != nil || errors.Is(err, context.DeadlineExceeded) {
		return errors.Join(ErrNoTranscript, err)
	}
	f.unavailable = err
	f.identified, f.found = nil, nil
	return errors.Join(ErrNoTranscript, err)
}

// identify は、exec のチャンネルでスクリプトを動かし、対話のシェルと、その前面のプロセスグループを特定する。
func (f *RemoteFinder) identify(ctx context.Context) error {
	f.identified, f.found = nil, nil
	output, err := f.host.RunProbe(ctx, foregroundProbeCommand, foregroundProbeScript)
	if err != nil {
		return f.giveUp(ctx, err)
	}
	foreground, err := parseForegroundProbe(output)
	if err != nil {
		return f.giveUp(ctx, err)
	}
	f.identified = &foreground
	return nil
}

// stillInFront は、特定したプロセスグループが、まだシェルの前面にいるか、見つけた Claude Code が同じプロセスの
// ままかを、/proc で確かめる。
func (f *RemoteFinder) stillInFront(files Files) bool {
	group := strconv.Itoa(f.identified.group)
	var waiting sync.WaitGroup
	shellFacesGroup, claudeCodeUnchanged := false, true
	waiting.Go(func() {
		stat, err := readProcessStat(files, f.identified.shell)
		shellFacesGroup = err == nil && stat.Field(procstat.TerminalForegroundGroup) == group
	})
	if f.found != nil {
		process := f.found.process.process
		waiting.Go(func() {
			stat, err := readProcessStat(files, process.ID)
			claudeCodeUnchanged = err == nil && stat.Field(procstat.ProcessGroup) == group &&
				stat.Field(procstat.StartTime) == process.StartMark
		})
	}
	waiting.Wait()
	return shellFacesGroup && claudeCodeUnchanged
}

// claudeCode は、特定したプロセスグループの中の Claude Code と、その会話の記録を返す。前に見つけたものは、会話の
// 番号を書いたファイルが変わっていなければ、そのまま使う。
func (f *RemoteFinder) claudeCode(files Files) (remoteClaudeCode, error) {
	if f.found != nil {
		info, err := files.Stat(sessionRecordPath(f.found.process.configDirectory, f.found.process.process.ID))
		if err == nil && stampOf(info).same(f.found.record) {
			return *f.found, nil
		}
		f.found = nil
	}
	processes := f.identified.processes
	candidates := make([]transcriptCandidate, 0, len(processes))
	owners := make([]remoteProcess, 0, len(processes))
	records := make([]fileStamp, 0, len(processes))
	for _, process := range processes {
		if process.configDirectory == "" {
			continue
		}
		// 記録を読む前に時刻を取る。読んだあとに書き換わっても、次の要求で気付ける。
		info, err := files.Stat(sessionRecordPath(process.configDirectory, process.process.ID))
		if err != nil {
			continue
		}
		candidates = append(candidates, transcriptCandidate{process: process.process, configDirectory: process.configDirectory})
		owners = append(owners, process)
		records = append(records, stampOf(info))
	}
	transcript, index, err := soleTranscript(files, candidates)
	if err != nil {
		return remoteClaudeCode{}, err
	}
	owner := owners[index]
	arguments, argumentsErr := readProcCommandLine(files, owner.process.ID)
	f.found = &remoteClaudeCode{
		process: owner, transcript: transcript.path, record: records[index],
		resumption: resumptionOf(transcript, arguments, argumentsErr),
	}
	return *f.found, nil
}

// readProcessStat は、接続先のプロセス id の /proc/<pid>/stat を読む。/proc のファイルは大きさが 0 と言うので、
// 大きさは見ずに、終わりまで読む。
func readProcessStat(files Files, id int) (procstat.Stat, error) {
	reader, err := files.OpenAt(path.Join(procDirectory, strconv.Itoa(id), "stat"), 0)
	if err != nil {
		return procstat.Stat{}, err
	}
	defer reader.Close()
	contents, err := io.ReadAll(io.LimitReader(reader, maximumProcessStatBytes))
	if err != nil {
		return procstat.Stat{}, err
	}
	stat, ok := procstat.Parse(string(contents))
	if !ok {
		return procstat.Stat{}, errMalformedStat
	}
	return stat, nil
}

// remoteAttachedImageFolder は、接続先の Claude Code のユーザーの、Claude Code に渡す画像を置くフォルダである。
// このマシンと同じく、キャッシュのフォルダの中に置く。
func remoteAttachedImageFolder(files WritableFiles, cacheDirectory string) AttachedImageFolder {
	if cacheDirectory == "" {
		return AttachedImageFolder{err: errNoCacheFolder}
	}
	return AttachedImageFolder{files: files, directory: path.Join(cacheDirectory, attachedImageFolderName)}
}
