package remoteengine

import (
	"context"
	"errors"
	"net/http"
	"testing"
	"time"

	"sshc/internal/handoff"
)

// vaultRefusingPath は、偽の接続先のエンジンが、ロックを解いていない要求として vault_locked で断るパスである。
const vaultRefusingPath = "/api/v1/terminal/workspaces"

// addedEngine は、remote を r100 として実行先に足した Manager を返す。
func addedEngine(t *testing.T, remote *fakeRemoteEngine) *Manager {
	t.Helper()
	manager := newEngineManager(t, remote, "v9")
	if _, err := manager.AddEngine(context.Background(), "r100"); err != nil {
		t.Fatal(err)
	}
	return manager
}

// refusedCodes は、vaultRefusingPath への要求を、画面の要求を取り次ぐ2つの入口とこのマシンのエンジン自身の
// 要求（CallAPI）で送り、それぞれが画面へ返した断りの語を返す。
func refusedCodes(t *testing.T, manager *Manager) map[string]string {
	t.Helper()
	codes := map[string]string{}
	forwards := map[string]func(http.ResponseWriter, *http.Request, string, string) error{
		"ForwardAPI": manager.ForwardAPI, "ForwardFileAPI": manager.ForwardFileAPI,
	}
	for name, forwardTo := range forwards {
		answer := serveLikeThisMachine(t, func(w http.ResponseWriter, r *http.Request) error {
			return forwardTo(w, r, "r100", vaultRefusingPath)
		}, "")
		if answer.status != http.StatusBadGateway {
			t.Errorf("%s = %d %s, want 502", name, answer.status, answer.body)
		}
		codes[name] = problemCode([]byte(answer.body))
	}
	_, err := manager.CallAPI(context.Background(), "r100", APICall{Method: http.MethodGet, Path: vaultRefusingPath})
	var refusal *RemoteRefusalError
	if !errors.As(err, &refusal) {
		t.Fatalf("CallAPI = %v, want a refusal", err)
	}
	codes["CallAPI"] = refusal.Code
	return codes
}

// 接続先のエンジンは、Vault がまだ無いときも、ロックしているときと同じ vault_locked で断る。画面がパスワードを
// 尋ねずに Vault を作る案内を出せるよう、Vault が無いと分かったときだけ別の語にする。
func TestAnEngineWithNoVaultYetIsRefusedAsHavingNoVaultRatherThanAsLocked(t *testing.T) {
	remote := newFakeRemoteEngine(t)
	remote.vaultMissing.Store(true)
	manager := addedEngine(t, remote)
	for name, code := range refusedCodes(t, manager) {
		if code != "remote_engine_vault_missing" {
			t.Errorf("%s refused with %q, want remote_engine_vault_missing", name, code)
		}
	}
}

func TestAnEngineWithAVaultIsRefusedAsLocked(t *testing.T) {
	remote := newFakeRemoteEngine(t)
	manager := addedEngine(t, remote)
	for name, code := range refusedCodes(t, manager) {
		if code != "remote_engine_vault_locked" {
			t.Errorf("%s refused with %q, want remote_engine_vault_locked", name, code)
		}
	}
}

// 尋ねても Vault があるか分からなければ、今までどおりロックしているとして断る。画面はパスワードを尋ね、
// Vault が無ければ解除の失敗として言う。
func TestAVaultRefusalStaysLockedWhenTheEngineCannotSayWhetherItHasAVault(t *testing.T) {
	remote := newFakeRemoteEngine(t)
	remote.vaultMissing.Store(true)
	remote.statusBroken.Store(true)
	manager := addedEngine(t, remote)
	for name, code := range refusedCodes(t, manager) {
		if code != "remote_engine_vault_locked" {
			t.Errorf("%s refused with %q, want remote_engine_vault_locked", name, code)
		}
	}
}

// 状態を尋ねて答えが来なくても、断りは answerLimit までに返る。画面は2秒ごとに一覧を読み直すので、待ち続けると
// パネルの表示も、localhost に戻す操作のあとの読み直しも止まる。ファイルの中身の取り次ぎは答えのヘッダーを
// 待つ上限が長いので、尋ねる上限は別に持つ。
func TestAVaultRefusalIsAnsweredWithinTheLimitWhenTheEngineDoesNotSayWhetherItHasAVault(t *testing.T) {
	remote := newFakeRemoteEngine(t)
	remote.vaultMissing.Store(true)
	remote.statusStalled.Store(true)
	manager := addedEngine(t, remote)
	manager.answerLimit = 100 * time.Millisecond
	started := time.Now()
	answer := serveLikeThisMachine(t, func(w http.ResponseWriter, r *http.Request) error {
		return manager.ForwardFileAPI(w, r, "r100", vaultRefusingPath)
	}, "")
	if code := problemCode([]byte(answer.body)); answer.status != http.StatusBadGateway || code != "remote_engine_vault_locked" {
		t.Fatalf("a refusal while the status is never answered = %d %s", answer.status, answer.body)
	}
	if waited := time.Since(started); waited > 5*time.Second {
		t.Fatalf("waited %v for a status that never came", waited)
	}
}

// 状態を尋ねる要求が増えるのは、Vault の断りを受けたときだけである。答えた要求のたびに尋ねると、2秒ごとの一覧の
// 読み直しのたびに接続先への要求が倍になる。
func TestTheEngineIsAskedWhetherItHasAVaultOnlyWhenItRefusesForTheVault(t *testing.T) {
	remote := newFakeRemoteEngine(t)
	manager := addedEngine(t, remote)
	if status, body, _ := forward(t, manager, http.MethodGet, ""); status != http.StatusOK {
		t.Fatalf("the session list = %d %s", status, body)
	}
	if asked := remote.asked(handoff.StatusPath); asked != 0 {
		t.Fatalf("an answered request asked the status %d times, want none", asked)
	}
	answer := serveLikeThisMachine(t, func(w http.ResponseWriter, r *http.Request) error {
		return manager.ForwardAPI(w, r, "r100", vaultRefusingPath)
	}, "")
	if answer.status != http.StatusBadGateway {
		t.Fatalf("the refused request = %d %s", answer.status, answer.body)
	}
	if asked := remote.asked(handoff.StatusPath); asked != 1 {
		t.Fatalf("a refusal for the vault asked the status %d times, want once", asked)
	}
}
