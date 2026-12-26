package terminal

import "slices"

// SessionIDVariable は、ローカルシェルに、自分がどのセッションかを伝える環境変数である。中で動くプログラム
// （コーディングエージェントなど）が、`sshc terminal rename self …` のように自分のセッションを指せるようにする。
//
// SSH の接続先には送らない。接続先で sshc エンジンが動いていると、`sshc terminal` はそのエンジンに尋ねるので、
// こちらの ID は意味を持たない。
const SessionIDVariable = "SSHC_SESSION_ID"

// withSessionID は、command の環境にセッションの ID を足したものを返す。Env が nil のコマンドは、このプロセスの
// 環境を継ぐという約束なので、そのまま返す。
func (command Command) withSessionID(id string) Command {
	if command.Env == nil {
		return command
	}
	command.Env = append(slices.Clone(command.Env), SessionIDVariable+"="+id)
	return command
}
