package terminal

import (
	"maps"
	"sort"
	"strings"
	"time"
)

// programStatusRecords は、1つのセッションの OSC 7501 の記録を、id ごとに持つ。"" は根である。記録は画面では
// なくセッションのものなので、代替画面は記録に触れない。done と error の記録は、報告が置き換えるか消すまで
// 残る。出したと決めるのはブラウザである（Version を参照）。
type programStatusRecords struct {
	byID map[string]ProgramStatus
	// updates は、報告に番号を振る。消したあとも増え続けるので、記録の Version がセッションの中で繰り返すことは
	// 無い。
	updates uint64
}

// apply は、報告1つを at に受け取る。報告は記録を丸ごと置き換えるので、報告に無いキーは無くなる。前の記録と
// 同じ状態の報告は、状態が変わった時刻（ChangedAt）を前の記録から引き継ぐ。
func (r *programStatusRecords) apply(report programStatusReport, at time.Time) {
	if report.clear {
		r.clear(report.id)
		return
	}
	if r.byID == nil {
		r.byID = make(map[string]ProgramStatus)
	}
	r.updates++
	status := report.status
	status.Version = r.updates
	status.ChangedAt = at
	if previous, found := r.byID[report.id]; found && previous.State == status.State {
		status.ChangedAt = previous.ChangedAt
	}
	r.byID[report.id] = status
	if len(r.byID) > maxProgramStatusRecords {
		r.dropLeastRecentlyUpdated()
	}
}

// copied は、次のエンジンへ伝える記録の写しと、報告に振った最後の番号を返す。
func (r *programStatusRecords) copied() (map[string]ProgramStatus, uint64) {
	return maps.Clone(r.byID), r.updates
}

func (r *programStatusRecords) clear(id string) {
	if id == "" {
		r.byID = nil
		return
	}
	for recordID := range r.byID {
		if recordID == id || strings.HasPrefix(recordID, id+"/") {
			delete(r.byID, recordID)
		}
	}
}

func (r *programStatusRecords) dropLeastRecentlyUpdated() {
	oldestID, oldest := "", uint64(0)
	for id, record := range r.byID {
		if oldest == 0 || record.Version < oldest {
			oldestID, oldest = id, record.Version
		}
	}
	delete(r.byID, oldestID)
}

// drop は、states のどれかにある記録を消す。
func (r *programStatusRecords) drop(states ...ProgramStatusState) {
	for id, record := range r.byID {
		for _, state := range states {
			if record.State == state {
				delete(r.byID, id)
				break
			}
		}
	}
}

// hasLiveReport は、プログラムが、今していることを OSC 7501 で伝えているかを返す。done と failed の記録は
// 数えない。プログラムが去ったあとも残るためである。エンジンが画面やタイトルから読んだ記録も数えない。
func (r *programStatusRecords) hasLiveReport() bool {
	for id, record := range r.byID {
		if id == screenPromptRecordID || id == geminiCLITitleRecordID {
			continue
		}
		switch record.State {
		case ProgramStatusIdle, ProgramStatusWorking, ProgramStatusBlocked:
			return true
		}
	}
	return false
}

// programStatusUrgency は、状態を、ユーザーをどれだけ必要としているかで並べる。まだ何かに取り組んでいる
// プログラムは、その一部が終わっていても、働いているものとして出す。
var programStatusUrgency = map[ProgramStatusState]int{
	ProgramStatusIdle:    0,
	ProgramStatusDone:    1,
	ProgramStatusWorking: 2,
	ProgramStatusError:   3,
	ProgramStatusBlocked: 4,
}

// summary は、セッションの一覧に出す記録である。子の記録（サブエージェントなど）も含めて選ぶ。
func (r *programStatusRecords) summary() *ProgramStatus {
	return r.summaryOf(func(string) bool { return true })
}

// mainSummary は、通知と音が従う記録である。親の記録と、待っている（blocked）子の記録から選ぶ。サブエージェントの
// ような子の記録が待てば、親が作業中でもユーザーを呼ぶ。対応が要ることを見落とさないためである。子の記録が作業し、
// 終わり、失敗しても、親のプログラムが同じことを言うまでは呼ばない。Esc で止めたときやサブエージェントだけが
// 終わったときに鳴らさないためである。
func (r *programStatusRecords) mainSummary() *ProgramStatus {
	return r.summaryOf(func(id string) bool { return r.isMainRecord(id) || r.byID[id].State == ProgramStatusBlocked })
}

// isMainRecord は、記録が親の記録かを返す。祖先の記録（根の記録 "" を含む）が1つも無い記録を親とする。仕様では
// どの記録も根の子だが、根を報告しないプログラムが id だけで並べた記録（build、deploy）は、それぞれを親として扱う。
// エンジンが画面やタイトルから読んだ記録は、根を報告できないプログラムの代わりなので、いつも親である。
func (r *programStatusRecords) isMainRecord(id string) bool {
	if id == "" || id == screenPromptRecordID || id == geminiCLITitleRecordID {
		return true
	}
	for ancestor := id; ancestor != ""; {
		ancestor = parentProgramStatusID(ancestor)
		if _, recorded := r.byID[ancestor]; recorded {
			return false
		}
	}
	return true
}

// summaryOf は、included が受け入れる記録のうち、いちばん急ぎのもの、同じならその中でいちばん新しいものを
// 選び、それが属するプログラムの名前を付ける。無ければ nil。
func (r *programStatusRecords) summaryOf(included func(id string) bool) *ProgramStatus {
	chosenID, found := "", false
	for id, record := range r.byID {
		if !included(id) {
			continue
		}
		if !found {
			chosenID, found = id, true
			continue
		}
		chosen := r.byID[chosenID]
		urgency, chosenUrgency := programStatusUrgency[record.State], programStatusUrgency[chosen.State]
		if urgency > chosenUrgency || urgency == chosenUrgency && record.Version > chosen.Version {
			chosenID = id
		}
	}
	if !found {
		return nil
	}
	status := r.byID[chosenID]
	if status.Progress != nil {
		percent := *status.Progress
		status.Progress = &percent
	}
	status.App = r.appOf(chosenID)
	return &status
}

// ProgramStatusRecord は、OSC 7501 の記録1つと、それを見分ける id である。id にスラッシュのある記録は、
// プログラムの中の子（サブエージェントなど）である。
type ProgramStatusRecord struct {
	ID     string
	Status ProgramStatus
}

// all は、記録のすべてを id の順に返す。どの記録にも、summary と同じく、それが属するプログラムの名前を付ける。
func (r *programStatusRecords) all() []ProgramStatusRecord {
	records := make([]ProgramStatusRecord, 0, len(r.byID))
	for id, record := range r.byID {
		if record.Progress != nil {
			percent := *record.Progress
			record.Progress = &percent
		}
		record.App = r.appOf(id)
		records = append(records, ProgramStatusRecord{ID: id, Status: record})
	}
	sort.Slice(records, func(i, j int) bool { return records[i].ID < records[j].ID })
	return records
}

// appOf は、記録 id の名前か、名前を持ついちばん近い親の名前である。あいだに記録が無くても、親として数える。
func (r *programStatusRecords) appOf(id string) string {
	for {
		if app := r.byID[id].App; app != "" {
			return app
		}
		if id == "" {
			return ""
		}
		id = parentProgramStatusID(id)
	}
}

// parentProgramStatusID は、区切り1つ上のパスである。根の記録 "" は、すべての記録の親である。id の無い clear が
// すべてを消すのと同じ扱いである。
func parentProgramStatusID(id string) string {
	index := strings.LastIndexByte(id, '/')
	if index < 0 {
		return ""
	}
	return id[:index]
}

// ProgramStatusRecords は、セッションが持つ OSC 7501 の記録のすべてを id の順に返す。セッションの一覧は、いちばん
// 急ぎの1つ（View の ProgramStatus）しか持たない。
func (s *Session) ProgramStatusRecords() []ProgramStatusRecord {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	return s.programStatus.all()
}

// acceptProgramStatus は、報告か問い合わせを、送った世代から at に受け取る。
func (s *Session) acceptProgramStatus(generation uint64, report programStatusReport, at time.Time) {
	// 前面を聞く前に時刻を取る。届いたあとに読んだ前面の状態だけで、送り主を決める。
	received := time.Now()
	program, known := s.foregroundProgram()
	s.mutex.Lock()
	if generation != s.generation || s.exited != nil {
		s.mutex.Unlock()
		return
	}
	if !report.query {
		s.programStatus.apply(report, at)
		s.shell.programStatusSender.receive(program, known, received)
		s.reportBlockedProgramLocked()
		s.requestProgramLaunchLocked()
	}
	s.mutex.Unlock()
	if report.query {
		s.queueReply([]byte(programStatusAnswer))
	}
}

// endActiveProgramStatusLocked は、プログラムが走っているあいだだけ成り立つものを捨てる。シェルの新しい
// プロンプト（OSC 133;A）は、プログラムが戻ったことを意味する。古い process に替わる新しい process も
// 同じである。
func (s *Session) endActiveProgramStatusLocked() {
	s.programStatus.drop(ProgramStatusWorking, ProgramStatusBlocked)
}

func (s *Session) acceptPromptStarted(generation uint64) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	if generation != s.generation || s.exited != nil {
		return
	}
	s.returnToPromptLocked()
}

// returnToPromptLocked は、前面のプログラムが終わり、シェルがプロンプトに戻ったことを記録に映す。
func (s *Session) returnToPromptLocked() {
	s.endActiveProgramStatusLocked()
	s.reportBlockedProgramLocked()
	s.launchLookup.forget()
	s.shell.programStatusSender = reportSender{}
}

// endStatusOfReturnedProgramLocked は、状態を報告したプログラムが、報告を取り消さずに終わっていたら（強制終了など）、
// その記録を捨てる。プロンプトの印（OSC 133;A）を送らないシェルでは、前面のプログラム program を見て気付く。
// シェル自身や、裏で動くプログラムが送った報告は、プロンプトに戻っても終わったことにならないので残す。
func (s *Session) endStatusOfReturnedProgramLocked(program ForegroundProgram, known bool) {
	s.shell.programStatusSender.resolve(program, known)
	if s.shell.programStatusSender.hasReturned(program, known) {
		s.returnToPromptLocked()
	}
}

// acceptTerminalReset は、RIS に従う。RIS はすべての記録を消す。
func (s *Session) acceptTerminalReset(generation uint64) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	if generation != s.generation || s.exited != nil {
		return
	}
	s.programStatus.clear("")
	s.reportBlockedProgramLocked()
}
