package sshclient

import (
	"errors"
	"fmt"
	"strings"

	"golang.org/x/crypto/ssh"

	"sshc/internal/terminal"
)

// HostKeyChangedError は、known_hosts にある鍵と違う鍵を提示したホストを断ったことを、どのホストの
// どの鍵を比べたかと一緒に報告する。ErrHostKeyChanged でもある。
type HostKeyChangedError struct{ Change terminal.HostKeyChange }

func (failure *HostKeyChangedError) Error() string { return ErrHostKeyChanged.Error() }

func (failure *HostKeyChangedError) Unwrap() error { return ErrHostKeyChanged }

// HostKeyChangeOf は、接続の失敗がホスト鍵の変更によるものなら、その中身を返す。
func HostKeyChangeOf(err error) (terminal.HostKeyChange, bool) {
	var changed *HostKeyChangedError
	if !errors.As(err, &changed) {
		return terminal.HostKeyChange{}, false
	}
	return changed.Change, true
}

// HostKeyChange は、この接続を断った理由がホスト鍵の変更なら、その中身を返す。
func (s *Session) HostKeyChange() (terminal.HostKeyChange, bool) {
	return HostKeyChangeOf(s.ReadyErr())
}

// describeChange は、提示された鍵と、known_hosts の conflicting の行を、画面が並べて見せる形にする。
func (lookup *hostKeyLookup) describeChange(offered ssh.PublicKey, conflicting []hostEntry) terminal.HostKeyChange {
	change := terminal.HostKeyChange{
		Alias: lookup.target.Alias, HostName: lookup.target.HostName,
		Offered: terminal.OfferedHostKey{Type: offered.Type(), Fingerprint: ssh.FingerprintSHA256(offered)},
	}
	for _, found := range conflicting {
		saved := terminal.SavedHostKey{
			Path: found.at.path, Line: found.at.number, Digest: found.digest,
			Hosts: found.entry.Hosts, Hashed: found.entry.Hashed,
			Key: terminal.OfferedHostKey{Type: found.entry.KeyType, Fingerprint: found.entry.Fingerprint},
		}
		if lookup.keys.DeletablePath != nil {
			if path, deletable := lookup.keys.DeletablePath(found.at.path); deletable {
				saved.Path, saved.Deletable = path, true
			}
		}
		change.Saved = append(change.Saved, saved)
	}
	return change
}

// offerToDeleteSaved は、鍵が変わったホストを断ったあとに、比べた古い鍵を削除して接続し直すかを尋ね、
// 認められたら削除する。削除したときだけ true を返す。
//
// 尋ねる相手がいない接続と、sshc が書き換えられないファイルの行が残る変更では、尋ねずに false を返す。
// 問いを Ctrl-C で打ち切ったときも、断ったのと同じく何も削除しない。
func (h HostKeys) offerToDeleteSaved(change terminal.HostKeyChange, prompt Prompter) (bool, error) {
	if h.DeleteSaved == nil || prompt == nil || isNonInteractive(prompt) || !change.SavedKeysDeletable() {
		return false, nil
	}
	confirmed, err := prompt.Confirm(ChangedHostKeyPrompt(change))
	if err != nil || !confirmed {
		return false, nil
	}
	if err := h.DeleteSaved(change.Saved); err != nil {
		return false, fmt.Errorf("the saved host key was not removed: %w", err)
	}
	return true, nil
}

// ChangedHostKeyPrompt は、鍵が変わったホストの古い鍵を削除するかを尋ねる文である。UnknownHostPrompt と
// 同じく、ターミナルの raw モードに合わせて CR LF で改行する。
//
// 1行に複数の名前がある行を削除すると、ほかの名前の鍵も消えるので、行のホストの欄も見せる。今回の鍵を
// 見せるのは、StrictHostKeyChecking が accept-new か no の接続先では、削除したあとの接続がその鍵を
// 尋ねずに受け入れるためである。
func ChangedHostKeyPrompt(change terminal.HostKeyChange) string {
	var text strings.Builder
	fmt.Fprintf(&text, "\r\nThe host key of '%s' has changed.\r\n", hostDisplayName(change.Alias, change.HostName))
	fmt.Fprintf(&text, "Key offered now:\r\n  %s\r\n", describeOfferedKey(change.Offered))
	text.WriteString("Saved keys:\r\n")
	for _, saved := range change.Saved {
		hosts := strings.Join(saved.Hosts, ",")
		if saved.Hashed {
			hosts = "hashed host name"
		}
		fmt.Fprintf(&text, "  %s\r\n    %s line %d (%s)\r\n", describeOfferedKey(saved.Key), saved.Path, saved.Line, hosts)
	}
	text.WriteString("Someone may be intercepting the connection. Answer yes only if you know why the key changed, such as a rebuilt server.\r\n")
	text.WriteString("Do you want to remove the saved keys above and connect again (yes/no)? ")
	return text.String()
}

func describeOfferedKey(key terminal.OfferedHostKey) string {
	return strings.ToUpper(key.Type) + " " + key.Fingerprint
}
