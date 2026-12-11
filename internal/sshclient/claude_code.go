package sshclient

import (
	"context"
	"errors"
	"time"

	"sshc/internal/claudecode"
	"sshc/internal/terminal"
)

// foregroundProbeLimit は、接続先で Claude Code を特定するスクリプトを待つ上限である。スクリプトは /proc を2回
// 見るだけで、プロセスが数千あっても1秒かからない。応答しない接続で、会話の要求を止め続けないために置く。
const foregroundProbeLimit = 10 * time.Second

var (
	errProbeOutputTruncated = errors.New("sshclient: the output of the foreground probe was too large")
	errMalformedRemoteStat  = errors.New("sshclient: the remote process stat is malformed")
)

// ForegroundClaudeCode は、対話のシェルが前面で動かしている Claude Code を、接続先で探す。terminal.ClaudeCodeFinder
// を満たす。
func (s *Session) ForegroundClaudeCode(ctx context.Context) (claudecode.Foreground, error) {
	return s.claudeCode.Find(ctx)
}

// ClaudeCodeAttachedImages は、対話のシェルが前面で動かしている Claude Code に渡す画像を置く、接続先のフォルダを返す。
// terminal.ClaudeCodeImageFolderFinder を満たす。
func (s *Session) ClaudeCodeAttachedImages(ctx context.Context) (claudecode.AttachedImageFolder, error) {
	return s.claudeCode.FindAttachedImages(ctx)
}

// claudeCodeHost は、セッションの接続を、claudecode.RemoteFinder に貸す。
type claudeCodeHost struct {
	session *Session
}

// RunProbe は、同じ接続に exec のチャンネルを1つ開いてスクリプトを動かす。止めるときは、チャンネルだけを閉じる。
// 接続はターミナルのものなので、閉じない。出力はバイトのまま受け取る。
func (h claudeCodeHost) RunProbe(ctx context.Context, command string, script []byte) ([]byte, error) {
	h.session.mutex.Lock()
	client, closed := h.session.client, h.session.closed
	h.session.mutex.Unlock()
	if client == nil || closed {
		return nil, terminal.ErrNotConnected
	}
	output, err := runCommand(ctx, commandRun{
		client:  client,
		command: Command{Line: command, Stdin: script, Limit: foregroundProbeLimit},
		started: time.Now(),
		abandon: func() {},
	})
	if err != nil {
		return nil, err
	}
	if output.Truncated {
		return nil, errProbeOutputTruncated
	}
	return output.Stdout, nil
}

func (h claudeCodeHost) Files(ctx context.Context) (claudecode.WritableFiles, error) {
	client, err := h.session.remoteSFTP()
	if err != nil {
		return nil, err
	}
	return remoteFiles{ctx: ctx, client: client}, nil
}
