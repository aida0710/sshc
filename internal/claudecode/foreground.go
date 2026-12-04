package claudecode

// Foreground は、ターミナルの前面で動いている Claude Code 1つの、会話の記録と、チャットから送る画像を置く
// フォルダである。どちらも、その Claude Code と同じマシンにある。
type Foreground struct {
	Transcript     Transcript
	AttachedImages AttachedImageFolder
}

// LocalForeground は、sshc エンジンのマシンのターミナルの、前面のプロセスグループ processes の中から、Claude Code を
// 探す。
func LocalForeground(processes []RunningProcess) (Foreground, error) {
	transcript, err := groupTranscript(processes)
	if err != nil {
		return Foreground{}, err
	}
	return Foreground{Transcript: transcript, AttachedImages: localAttachedImageFolder()}, nil
}
