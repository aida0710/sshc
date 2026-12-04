package claudecode

import "errors"

// groupTranscript は、ターミナルの前面のプロセスグループ processes の中の、Claude Code の会話の記録を、このマシンの
// ファイルから探す。npx やラッパーのスクリプトから起動した Claude Code は、グループの先頭ではなく、その中の1つの
// プロセスになるので、グループのプロセスをすべて見る。
//
// 記録を持つプロセスがちょうど1つのときだけ答え、2つ以上なら、どれかを推測せず ErrNoTranscript を返す。
// チャットはこのターミナルにキーを送るので、別の会話を出すと、答えや許可が別の問いに届く。
func groupTranscript(processes []RunningProcess) (Transcript, error) {
	found, ok := Transcript{}, false
	for _, process := range processes {
		directory, err := ProcessConfigDirectory(process.ID)
		if err != nil {
			continue
		}
		transcript, err := FindTranscript(LocalFiles{}, directory, process)
		if errors.Is(err, ErrNoTranscript) {
			continue
		}
		if err != nil {
			return Transcript{}, err
		}
		if ok {
			return Transcript{}, ErrNoTranscript
		}
		found, ok = transcript, true
	}
	if !ok {
		return Transcript{}, ErrNoTranscript
	}
	return found, nil
}
