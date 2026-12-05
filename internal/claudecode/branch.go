package claudecode

// branchLine は、記録の会話の行1つの、親子のつながりである。
type branchLine struct {
	id string
	// parent は、親の行の番号である。会話の最初の行（親が null）は rootParent。
	parent string
	// hasParent は、行が親を書いているかである。親を書かない行は、つながりが分からないので枝分かれを見ない。
	hasParent bool
	offset    int64
	// prompt は、ユーザーが打った発言の行かである。
	prompt bool
	// command は、ユーザーが打ったスラッシュコマンドを Claude Code が書き写した行かである。
	command bool
}

// rootParent は、会話の最初の行の親の代わりの値である。行の番号（UUID）とは重ならない。
const rootParent = ""

// pendingCommandFork は、戻った先から続いたスラッシュコマンドの行である。そのあとの発言がこのコマンドから続いたとき
// に、枝分かれと決める。作業の途中で打ったコマンドの行が、直前でない行から続くことがあるためである。
type pendingCommandFork struct {
	point   string
	command string
	// followers は、コマンドの行と、それから続いた行の番号である。
	followers map[string]bool
}

// conversationBranch は、記録の行の親子のつながりから、ユーザーが捨てた枝を見分ける。
//
// Claude Code は行ごとに親の行（parentUuid）を書き、記録を書き直さない。/rewind で戻ったときと、返事の前に発言を
// 取り消して打ち直したときは、戻る前の行が記録に残り、次の発言は戻った先の行から続く。Claude Code の画面には
// 戻った先からの会話だけが出るので、チャットでも、戻る前の発言と、それから続いた行を出さない。
//
// 捨てた枝と見なすのは、発言が直前の行でない行から続いたとき、その行から先に続いていた発言とスラッシュコマンドから
// 先だけである。タスクの知らせのターンのように、Claude Code が別のつながりに書いた行は、ユーザーが捨てたものでは
// ないので残す。読む範囲より前の行から続いた発言は、捨てた枝の根が見えないので、何も捨てない。
type conversationBranch struct {
	lines []branchLine
	known map[string]bool
	// starts は、親の行の番号から、それから続いた発言とスラッシュコマンドの行の番号を引く。
	starts map[string][]string
	// last は、直前の行の番号である。読めなかった行のあとは ""（分からない）。
	last      string
	abandoned map[string]bool
	command   *pendingCommandFork
}

func newConversationBranch() *conversationBranch {
	return &conversationBranch{known: map[string]bool{}, starts: map[string][]string{}, abandoned: map[string]bool{}}
}

// forgetLast は、読めなかった行があったことを伝える。それが直前の行だったかもしれないので、次の行まで枝分かれを見ない。
func (b *conversationBranch) forgetLast() { b.last = "" }

// add は、会話の行1つを、記録の順に受け取る。
func (b *conversationBranch) add(line branchLine) {
	fromLast := !line.hasParent || line.parent == b.last
	if b.command != nil && line.hasParent && b.command.followers[line.parent] {
		if line.prompt {
			b.fork(b.command.point, b.command.command)
			b.command = nil
		} else {
			b.command.followers[line.id] = true
		}
	} else if line.prompt {
		b.command = nil
	}
	if b.last != "" && !fromLast && (line.parent == rootParent || b.known[line.parent]) {
		switch {
		case line.prompt:
			b.fork(line.parent, line.id)
		case line.command:
			b.command = &pendingCommandFork{point: line.parent, command: line.id, followers: map[string]bool{line.id: true}}
		}
	}
	if line.hasParent && (line.prompt || line.command) {
		b.starts[line.parent] = append(b.starts[line.parent], line.id)
	}
	b.lines = append(b.lines, line)
	b.known[line.id] = true
	b.last = line.id
}

// fork は、行 point から続いていた発言とスラッシュコマンドのうち、kept でないものを、捨てた枝の根にする。
func (b *conversationBranch) fork(point string, kept string) {
	for _, start := range b.starts[point] {
		if start != kept {
			b.abandoned[start] = true
		}
	}
}

// abandonedOffsets は、捨てた枝の行の、記録の中の位置を返す。
func (b *conversationBranch) abandonedOffsets() map[int64]bool {
	// 記録の終わりがコマンドから続いているなら、戻ったあとコマンドを打っただけで、まだ発言していない。
	if b.command != nil && b.command.followers[b.last] {
		b.fork(b.command.point, b.command.command)
	}
	if len(b.abandoned) == 0 {
		return nil
	}
	// 行は親のあとに書かれるので、記録の順に1度見れば、捨てた根から続く行がすべて分かる。
	inAbandoned := map[string]bool{}
	offsets := map[int64]bool{}
	for _, line := range b.lines {
		if b.abandoned[line.id] || (line.hasParent && inAbandoned[line.parent]) {
			inAbandoned[line.id] = true
			offsets[line.offset] = true
		}
	}
	return offsets
}
