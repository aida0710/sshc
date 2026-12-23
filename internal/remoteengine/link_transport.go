package remoteengine

import (
	"net/http"
	"time"
)

// lateAnswerLimit は、答えのヘッダーがこれだけ届かなければ、SSH の接続が生きているかを確かめ始める時間である。
// ふつうの答えは往復1回分で返るので、遅い回線でも3秒あれば届く。長くかかる操作の答えを待っているときに確かめても、
// 接続が答えれば何も起きない。
const lateAnswerLimit = 3 * time.Second

// linkTransport は、接続先のエンジンへの HTTP の要求を、SSH の接続の上で運ぶ。答えが遅れたら、答えを待つ上限
// （forwardedAnswerLimit など）を待たずに、並行して SSH の接続を確かめる（hostLink.renewIfSilent）。黙って切れた
// 接続を上限まで待つと、そのあいだ画面は「接続済み」のまま固まり、打った文字はどこにも届かない。
type linkTransport struct {
	*http.Transport
	link *hostLink
}

func (t linkTransport) RoundTrip(request *http.Request) (*http.Response, error) {
	carrying := t.link.current()
	check := time.AfterFunc(t.link.limits.lateAnswer, t.link.renewIfSilent)
	defer check.Stop()
	response, err := t.Transport.RoundTrip(request)
	if err != nil && onlyReads(request) && request.Context().Err() == nil && t.link.renewedSince(carrying) {
		return t.Transport.RoundTrip(request)
	}
	return response, err
}

// onlyReads は、request が読むだけで、接続を入れ替えたあとに送り直してよいかを返す。WebSocket のハンドシェイクは、
// 使い捨てのチケットを送り終えているかもしれないので送り直さない。画面が新しいチケットで付け直す。
func onlyReads(request *http.Request) bool {
	return request.Method == http.MethodGet && (request.Body == nil || request.Body == http.NoBody) &&
		request.Header.Get("Upgrade") == ""
}
