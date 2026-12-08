package claudecode

// Foreground は、ターミナルの前面で動いている Claude Code 1つの、会話の記録と、チャットから送る画像を置く
// フォルダと、同じ会話で起動し直すのに要るものである。記録とフォルダは、その Claude Code と同じマシンにある。
type Foreground struct {
	Transcript     Transcript
	AttachedImages AttachedImageFolder
	Resumption     Resumption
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
	return Foreground{
		Transcript:     transcript,
		AttachedImages: localAttachedImageFolder(),
		Resumption:     resumptionOf(transcript, arguments, argumentsErr),
	}, nil
}
