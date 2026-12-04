package claudecode

import "errors"

// GroupTranscript は、ターミナルの前面のプロセスグループ processes の中の、Claude Code の会話の記録の場所を
// 返す。npx やラッパーのスクリプトから起動した Claude Code は、グループの先頭ではなく、その中の1つの
// プロセスになるので、グループのプロセスをすべて見る。
//
// 記録を持つプロセスがちょうど1つのときだけ答え、2つ以上なら、どれかを推測せず ErrNoTranscript を返す。
// チャットはこのターミナルにキーを送るので、別の会話を出すと、答えや許可が別の問いに届く。
func GroupTranscript(processes []RunningProcess) (string, error) {
	found := ""
	for _, process := range processes {
		directory, err := ProcessConfigDirectory(process.ID)
		if err != nil {
			continue
		}
		path, err := TranscriptPath(directory, process)
		if errors.Is(err, ErrNoTranscript) {
			continue
		}
		if err != nil {
			return "", err
		}
		if found != "" {
			return "", ErrNoTranscript
		}
		found = path
	}
	if found == "" {
		return "", ErrNoTranscript
	}
	return found, nil
}
