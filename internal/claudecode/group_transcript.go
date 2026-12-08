package claudecode

import "errors"

// transcriptCandidate は、Claude Code かもしれないプロセスと、それが Claude Code なら使う設定のフォルダである。
type transcriptCandidate struct {
	process         RunningProcess
	configDirectory string
}

// groupTranscript は、ターミナルの前面のプロセスグループ processes の中の、Claude Code の会話の記録を、このマシンの
// ファイルから探し、その記録と、それを書いているプロセスを返す。
func groupTranscript(processes []RunningProcess) (Transcript, RunningProcess, error) {
	candidates := make([]transcriptCandidate, 0, len(processes))
	for _, process := range processes {
		directory, err := ProcessConfigDirectory(process.ID)
		if err != nil {
			continue
		}
		candidates = append(candidates, transcriptCandidate{process: process, configDirectory: directory})
	}
	transcript, index, err := soleTranscript(LocalFiles{}, candidates)
	if err != nil {
		return Transcript{}, RunningProcess{}, err
	}
	return transcript, candidates[index].process, nil
}

// soleTranscript は、前面のプロセスグループのプロセス candidates の中の、Claude Code の会話の記録を files で探し、
// その記録と、それを書いている候補の番号を返す。npx やラッパーのスクリプトから起動した Claude Code は、グループの
// 先頭ではなく、その中の1つのプロセスになるので、グループのプロセスをすべて見る。
//
// 記録を持つプロセスがちょうど1つのときだけ答え、2つ以上なら、どれかを推測せず ErrNoTranscript を返す。
// チャットはこのターミナルにキーを送るので、別の会話を出すと、答えや許可が別の問いに届く。
func soleTranscript(files Files, candidates []transcriptCandidate) (Transcript, int, error) {
	found, foundIndex := Transcript{}, -1
	for index, candidate := range candidates {
		transcript, err := FindTranscript(files, candidate.configDirectory, candidate.process)
		if errors.Is(err, ErrNoTranscript) {
			continue
		}
		if err != nil {
			return Transcript{}, -1, err
		}
		if foundIndex >= 0 {
			return Transcript{}, -1, ErrNoTranscript
		}
		found, foundIndex = transcript, index
	}
	if foundIndex < 0 {
		return Transcript{}, -1, ErrNoTranscript
	}
	return found, foundIndex, nil
}
