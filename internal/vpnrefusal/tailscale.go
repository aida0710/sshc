package vpnrefusal

import "sshc/internal/vpn"

// tailscaleRouteReasons は、Tailscale のルートを用意できなかった理由の言い方である。
var tailscaleRouteReasons = map[vpn.FailureReason]string{
	vpn.FailureTailscale: "tailnetへの参加に失敗しました。キー、タグ、コントロールサーバーの指定を確認してください。",
}

// tailscaleTargetReasons は、Tailscale のルートで接続先へ接続できなかった理由の言い方である。
var tailscaleTargetReasons = map[vpn.FailureReason]string{
	vpn.FailureTargetOutsideTailnet: "接続先がtailnetにありません。接続のHostNameを確認してください。" +
		"サブネットルーターの先のマシンへ接続する場合は、VPNプロファイルでサブネットのルートを有効にしてください。",
}

// tailscaleEnglishRouteReasons は、tailscaleRouteReasons の英語である。
var tailscaleEnglishRouteReasons = map[vpn.FailureReason]string{
	vpn.FailureTailscale: "Joining the tailnet failed. Check the key, the tags and the control server.",
}

// tailscaleEnglishTargetReasons は、tailscaleTargetReasons の英語である。
var tailscaleEnglishTargetReasons = map[vpn.FailureReason]string{
	vpn.FailureTargetOutsideTailnet: "The destination is not in the tailnet. Check the connection's HostName. " +
		"To reach a machine behind a subnet router, turn on subnet routes in the VPN profile.",
}

// init は、Tailscale に固有の理由を、共通の言い方の表に加える。文は Sentence がまとめて
// 組み立てる。
func init() {
	for reason, sentence := range tailscaleRouteReasons {
		routeReasons[reason] = sentence
	}
	for reason, sentence := range tailscaleTargetReasons {
		targetReasons[reason] = sentence
	}
	for reason, sentence := range tailscaleEnglishRouteReasons {
		englishRouteReasons[reason] = sentence
	}
	for reason, sentence := range tailscaleEnglishTargetReasons {
		englishTargetReasons[reason] = sentence
	}
}
