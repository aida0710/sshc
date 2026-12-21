package main

import (
	"errors"
	"fmt"
	"strings"

	"sshc/internal/sshclient"
	"sshc/internal/storage"
	"sshc/internal/terminal"
)

// errProxyLoginRequired は、ProxyCommand の AWS SSO の認証が切れたことを CLI の英語で言う。
//
// sshclient が付ける日本語の案内（sshclient.ExplainedError）は、sshcエンジンの
// ターミナルの接続ログ用である。CLI の接続では ProxyCommand をこのプロセスが起動元の
// 環境で実行するので、同じマシンの同じ OS ユーザーで login し直せば足りる。
var errProxyLoginRequired = errors.New("AWS SSO login is required. Run aws sso login --profile <profile> " +
	"with the profile your ProxyCommand uses, then connect again. " +
	"Add --use-device-code to sign in from a browser on another machine.")

// describeConnectionFailure は、SSH 接続の失敗を CLI の英語の文で返す。
// 英語の文を別に持つ失敗だけを置き換え、それ以外はそのまま返す。
// 対話接続では、ハンドシェイクの途中の失敗にも sshclient.Dialer.DescribeFailure として使う。
func describeConnectionFailure(err error) error {
	switch {
	case errors.Is(err, sshclient.ErrProxyAuthenticationRequired):
		return errProxyLoginRequired
	// 受け入れたホスト鍵を known_hosts へ書くときなどに、このプロセスが workspace へ
	// 書こうとして断られた。storage の文は「別の sshc が更新中」と読めるが、待っても
	// 解消しないので、History で片付ける案内に置き換える。
	case errors.Is(err, storage.ErrPendingTransaction):
		return errors.New(pendingTransactionAdvice)
	}
	if change, changed := sshclient.HostKeyChangeOf(err); changed && !change.SavedKeysDeletable() {
		return fmt.Errorf("%w; sshc cannot edit %s. If you know why the key changed, remove the line yourself, then connect again",
			err, undeletableSavedKeyPlaces(change))
	}
	return err
}

// undeletableSavedKeyPlaces は、sshc が書き換えられない古い鍵のファイルと行を並べる。
func undeletableSavedKeyPlaces(change terminal.HostKeyChange) string {
	var places []string
	for _, saved := range change.Saved {
		if !saved.Deletable {
			places = append(places, fmt.Sprintf("%s line %d", saved.Path, saved.Line))
		}
	}
	return strings.Join(places, ", ")
}
