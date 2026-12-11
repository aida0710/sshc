package claudecode

// Foreground は、ターミナルの前面で動いている Claude Code 1つの、会話の記録と、同じ会話で起動し直すのに要るもの
// である。記録は、その Claude Code と同じマシンにある。
type Foreground struct {
	Transcript Transcript
	Resumption Resumption
}

// Resumption は、Claude Code を同じ会話で起動し直すのに要るものである。
type Resumption struct {
	// Conversation は、会話の番号（UUID）である。分からなければ空。
	Conversation string
	// Flags は、起動に付いていたフラグのうち、付け直すものである（ResumeFlags）。
	Flags []string
}

// LocalForeground は、sshc エンジンのマシンのターミナルの、前面のプロセスグループ processes の中から、Claude Code を
// 探す。
func LocalForeground(processes []RunningProcess) (Foreground, error) {
	transcript, owner, err := groupTranscript(processes)
	if err != nil {
		return Foreground{}, err
	}
	arguments, argumentsErr := localProcessArguments(owner.ID)
	return Foreground{Transcript: transcript, Resumption: resumptionOf(transcript, arguments, argumentsErr)}, nil
}

// LocalAttachedImages は、sshc エンジンのマシンのターミナルの、前面のプロセスグループ processes の中に Claude Code が
// いれば、渡す画像を置くフォルダを返す。いなければ ErrNoClaudeCode を返す。
//
// 起動してまだ1度も発言していない Claude Code は会話の記録を持たないので、動いているあいだの記録
// （sessions/<プロセスの番号>.json）で見分ける。
func LocalAttachedImages(processes []RunningProcess) (AttachedImageFolder, error) {
	for _, process := range processes {
		directory, err := ProcessConfigDirectory(process.ID)
		if err != nil {
			continue
		}
		if _, err := readSessionRecord(LocalFiles{}, directory, process); err == nil {
			return localAttachedImageFolder(), nil
		}
	}
	return AttachedImageFolder{}, ErrNoClaudeCode
}
