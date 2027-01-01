package httpserver

import (
	"net/http"
	"net/url"

	"github.com/labstack/echo/v5"
)

// パスの引数を、送り手が逃がす前の値で読む。
//
// echo は、送られたパスの書き方が Go の既定の書き方と違うと、逃がしたままのパス
// （URL.RawPath）でルートを選び、引数も逃がしたまま渡す。書き方が同じなら、戻した
// パス（URL.Path）の値を渡す。ブラウザの encodeURIComponent は `&` を逃がして `(` を
// 逃がさないので、空白や記号を含む名前は前者で届く。どちらで届いても同じ値にする。

// decodedPathParam は、パスの引数 name を、逃がす前の値で返す。
func decodedPathParam(c *echo.Context, name string) (string, error) {
	value := c.Param(name)
	if c.Request().URL.RawPath == "" {
		return value, nil
	}
	return url.PathUnescape(value)
}

// withDecodedPathParam は、パスの引数 name を逃がす前の値に戻してから handle を呼ぶ。空白や記号を
// 使える名前を受け取るルートは、逃がした形のまま扱わないように、これで包む。
//
// ルートの登録には、ハンドラだけを受け取る関数（credentialNamed など）にしてから使う。登録をソースから
// 読む検査（handler_source_test.go の handlerAdapters）は、その形だけを読む。
func withDecodedPathParam(name string, handle func(c *echo.Context, value string) error) echo.HandlerFunc {
	return func(c *echo.Context) error {
		value, err := decodedPathParam(c, name)
		if err != nil {
			return problem(c, http.StatusBadRequest, "invalid_request")
		}
		return handle(c, value)
	}
}
