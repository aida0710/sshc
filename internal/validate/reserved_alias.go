package validate

import "slices"

// ReservedAliases は、新しく付ける接続名に使えない名前である。
//
// SFTP の API は、接続名を入れる段（/api/v1/sftp/<接続名>/…）に、固定の名前のルートも置いている。
// /api/v1/sftp/local/… はこのマシンのファイルを、/api/v1/sftp/media/<チケット> は再生する音声と動画を返し、
// /api/v1/sftp/media-tickets/<チケット> は再生の許可を取り消す。同じ名前の接続先があると、その接続先への要求を
// 固定のルートが受け取る。local と media では SFTP を開けず、local では接続先のファイルの代わりにこのマシンの
// ファイルを返す。media-tickets では、アップロードを取り消せない。
//
// ルートの側を変えないのは、リモートセッションの互換の番号（remoteengine.Compatibility）が上がるからである。
// ルーターは大文字と小文字を区別するので、同じ表記だけが重なる。どの名前が重なるかは、登録したルートから
// internal/httpserver のテストが確かめる。
var ReservedAliases = []string{"local", "media", "media-tickets"}

// ReservedAlias は、alias が新しく付ける接続名に使えない名前かを返す。手で書いた設定にある接続先は、この名前でも
// 接続できるので、Alias では断らない。
func ReservedAlias(alias string) bool {
	return slices.Contains(ReservedAliases, alias)
}
