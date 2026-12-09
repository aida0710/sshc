package vpn

import (
	"context"
	"time"

	"sshc/internal/connectionlog"
)

// 公開済みのVPNコンテナのイメージ（.github/workflows/vpn-image.yml が GHCR に置いたもの）を
// 取得する。このマシンでの作成は snapshot.ubuntu.com から約100個のパッケージを取るので、
// その障害のあいだは終わらない。公開済みのものがあれば、取得だけで済ませる。

// publishedImage は、公開済みのイメージひとつである。ゼロ値は、公開済みのものが無いことを表す。
type publishedImage struct {
	// tag は、このイメージの中身から決まるタグ（imageTag）である。この sshc の中身と同じ
	// ときだけ取得する。
	tag string
	// reference は、取得元である。digest で固定する。タグは書き換えられるので、タグで
	// 取得すると、シークレットを渡すコンテナの中身を、レジストリへ書ける者が差し替えられる。
	reference string
}

// defaultPublishedImage は、sshc が取得する公開済みのイメージである。
// internal/vpn/container を変えるとタグが変わり、このマシンでの作成に戻る。変えたら、
// 公開のワークフローが出す値に書き換える（手順は docs/releasing.md）。
var defaultPublishedImage = publishedImage{
	tag:       "fa5f0cfbc0ec",
	reference: "ghcr.io/aida0710/sshc-vpn@sha256:3ddf25a0c88d8e083db602c06bbba3327c8cce780773d765c86a5494e55d34f5",
}

// pullPublishedImage は、公開済みのイメージを取得し、local の名前を付ける。名前を付け
// られたかを返す。公開済みのものがこの sshc の中身（tag）と違うときと、取得できなかった
// とき（レジストリに届かない、このアーキテクチャのものが無い、など）は false を返し、
// 呼び出し側がこのマシンで作成する。
func (manager *Manager) pullPublishedImage(ctx context.Context, tag, local string) bool {
	published := manager.publishedImage
	if published.reference == "" || published.tag != tag {
		return false
	}
	started := time.Now()
	connectionlog.Say(ctx, connectionlog.Detailed, "公開済みのコンテナイメージを取得します：%s", published.reference)
	connectionlog.Progress(ctx, connectionlog.Full, "docker pullの出力：")
	eachLine := func(line string) { connectionlog.Progress(ctx, connectionlog.Full, "  %s", line) }
	if err := manager.docker.pull(ctx, published.reference, eachLine); err != nil {
		manager.sayPullFailure(ctx, err)
		return false
	}
	if _, err := manager.docker.output(ctx, "tag", published.reference, local); err != nil {
		manager.sayPullFailure(ctx, err)
		return false
	}
	// 取得元の名前を外す。残すと、古いイメージを消すとき（removeOtherImages）に sshc-vpn の
	// タグを外しても、この名前でイメージが残り続ける。
	_, _ = manager.docker.output(ctx, "image", "rm", published.reference)
	connectionlog.Say(ctx, connectionlog.Detailed, "コンテナイメージを取得しました（%s）。", time.Since(started).Round(time.Second))
	return true
}

// sayPullFailure は、取得できなかった理由を接続ログに書く。停止で打ち切った取得は失敗では
// ないので、書かない。
func (manager *Manager) sayPullFailure(ctx context.Context, err error) {
	if stopCauseOf(ctx) != nil {
		return
	}
	connectionlog.Say(ctx, connectionlog.Detailed, "公開済みのコンテナイメージを取得できなかったため、このマシンで作成します：")
	sayOutput(ctx, connectionlog.Detailed, err.Error())
}
