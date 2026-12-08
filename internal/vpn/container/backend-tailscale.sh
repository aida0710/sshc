# tailscale backend。agent.sh が読み込む。tailscaled を動かし、tailnet に1台のマシンとして
# 参加する。
#
# マシンの状態（node key）はメモリにだけ置く（--state=mem:）。コンテナを止めると消え、tailnet
# には ephemeral のマシンとして登録される。
#
# tailscaled は、tailnet のマシン（と、使うと決めたサブネット）へのルートを自分の
# ルーティングテーブル（52番）に作る。接続先へのルートとパケットフィルタは、ほかの backend と
# 同じく connect が1つずつ作る。tailscaled のパケットフィルタ（--netfilter-mode）と、tailnet が
# 配る DNS の設定（--accept-dns）は使わない。

interface=tailscale0
tailscale_socket="$runtime/tailscaled.sock"
# キーは、このファイルに置いて tailscale up に読ませる。引数にも環境変数にも渡さない。
tailscale_auth_key_file="$runtime/tailscale-auth-key"
tailscaled_log="$runtime/tailscaled.log"
tailscaled_pid=

# tailscaled_log_limit は、tailscaled のログを消す大きさ（バイト）である。ログを置く tmpfs は
# 8MiB しか無く、tailscaled は動いているあいだ書き続ける。読むのは参加に失敗したときだけ
# なので、参加できたあとは、この大きさを超えるたびに空にする。
tailscaled_log_limit=1048576

# shown_log_lines は、失敗したときに見せるログの行数である。
shown_log_lines=40

tailscale_cli() {
	tailscale --socket="$tailscale_socket" "$@"
}

backend_read() {
	jq -r '.tailscale.authKey' "$profile" >"$tailscale_auth_key_file"
	# どれも engine が形を確かめた値である。
	tailscale_hostname=$(jq -r '.tailscale.hostname' "$profile")
	tailscale_tags=$(jq -r '.tailscale.advertiseTags // ""' "$profile")
	tailscale_accept_routes=$(jq -r '.tailscale.acceptRoutes // false' "$profile")
	tailscale_login_server=$(jq -r '.tailscale.loginServer // ""' "$profile")
	tailscale_login_server_name=$(jq -r '.tailscale.loginServerName // ""' "$profile")
}

tailscaled_running() {
	[ -n "$tailscaled_pid" ] && kill -0 "$tailscaled_pid" 2>/dev/null
}

# fail_to_join は、キーを消し、tailscaled と tailscale up のログを見せて終わる。
fail_to_join() {
	rm -f "$tailscale_auth_key_file"
	tail -n "$shown_log_lines" "$tailscaled_log" >&2 2>/dev/null || true
	cat "$runtime/tailscale-up.log" >&2 2>/dev/null || true
	fail tailscale_failed "$1"
}

# pin_login_server は、コントロールサーバーの名前を名前解決し、/etc/hosts に控える。
#
# agent は、接続先を VPN の中の DNS サーバーだけで名前解決するよう、このあと
# /etc/resolv.conf を書き換える。控えが無いと、tailscaled はコントロールサーバーへ接続し直す
# ときに名前解決できない。Tailscale のコントロールサーバーは、tailscaled が DNS に頼らずに
# 探せるので控えない。/etc/hosts は Docker の bind mount で、このコンテナの外では変わらない。
pin_login_server() {
	if [ -z "$tailscale_login_server_name" ]; then
		return 0
	fi
	resolve_first_ipv4 "$tailscale_login_server_name"
	if [ -z "$resolved_address" ]; then
		rm -f "$tailscale_auth_key_file"
		fail server_unresolved "コントロールサーバーを名前解決できませんでした。"
	fi
	printf '%s %s\n' "$resolved_address" "$tailscale_login_server_name" >>/etc/hosts
}

# start_tailscaled は、tailscaled を起動し、操作を受け付けるまで待つ。
start_tailscaled() {
	# --no-logs-no-support は、tailscaled のログを Tailscale へ送らない。
	tailscaled --state=mem: --socket="$tailscale_socket" --tun="$interface" --no-logs-no-support \
		>>"$tailscaled_log" 2>&1 &
	tailscaled_pid=$!
	while [ ! -S "$tailscale_socket" ]; do
		if ! tailscaled_running || [ "$(remaining_seconds)" -le 0 ]; then
			fail_to_join "tailscaledの起動に失敗しました。"
		fi
		pause 1
	done
}

# join_tailnet は、キーで tailnet へ参加し、キーを消す。
join_tailnet() {
	set -- --auth-key="file:$tailscale_auth_key_file" --hostname="$tailscale_hostname" \
		--accept-dns=false --accept-routes="$tailscale_accept_routes" --netfilter-mode=off \
		--timeout="$(timeout_seconds)s"
	if [ -n "$tailscale_tags" ]; then
		set -- "$@" --advertise-tags="$tailscale_tags"
	fi
	if [ -n "$tailscale_login_server" ]; then
		set -- "$@" --login-server="$tailscale_login_server"
	fi
	# 応えないコントロールサーバーを待つあいだも止める合図を受けられるよう、背後で待つ
	# （wait_for_step）。
	tailscale --socket="$tailscale_socket" up "$@" >"$runtime/tailscale-up.log" 2>&1 &
	if ! wait_for_step $!; then
		fail_to_join "tailnetへの参加に失敗しました。キー、タグ、コントロールサーバーの指定を確認してください。"
	fi
	rm -f "$tailscale_auth_key_file"
	if ! wait_for_address; then
		fail_to_join "tailnetからアドレスを取得するのに失敗しました。"
	fi
}

# read_search_domain は、tailnet の名前（MagicDNS）を、短い名前でも名前解決できるようにする
# ドメインを読む。値はコントロールサーバーが配るので、DNS の名前の形のものだけを使う。
read_search_domain() {
	search_domain=$(tailscale_cli status --json | jq -r '.MagicDNSSuffix // ""')
	case "$search_domain" in
	"" | *[!a-z0-9.-]*)
		search_domain=
		;;
	esac
}

backend_up() {
	echo "VPNに接続します（Tailscale）。"
	pin_login_server
	start_tailscaled
	join_tailnet
	read_search_domain
}

# tailscale up は、マシンが tailnet に参加してから返る。
backend_ready() { :; }

# backend_allow は、接続先が、tailscaled のルートの中にあることを確かめる。connect が呼ぶ。
#
# tailscaled は、tailnet のマシンと、使うと決めたサブネットへのルートだけを作り、ほかの
# 宛先へのパケットを運ばない。connect が接続先へのルートを作ると、届かない接続先でも
# トンネルへ送られ、応答を待って時間切れになる。ルートを作る前に理由を返す。
backend_allow() {
	if ! ip -4 route get "$1" 2>/dev/null | grep -q " dev $interface "; then
		fail target_outside_tailnet
	fi
}

# trim_tailscaled_log は、大きくなった tailscaled のログを空にする。tailscaled は追記で
# 書いているので、空にしたあとは先頭から書き続ける。
trim_tailscaled_log() {
	if [ "$(wc -c <"$tailscaled_log")" -gt "$tailscaled_log_limit" ]; then
		: >"$tailscaled_log"
	fi
}

# tailscaled が動いていても、キーの期限切れやマシンの削除で tailnet から外れると運べない。
backend_alive() {
	trim_tailscaled_log
	tailscaled_running &&
		[ "$(tailscale_cli status --json 2>/dev/null | jq -r '.BackendState')" = "Running" ]
}

# ログアウトすると、ephemeral のマシンは tailnet の一覧からすぐに消える。ログアウトせずに
# 終わると、tailnet が切断に気づくまで一覧に残る。
backend_down() {
	if ! tailscaled_running; then
		return 0
	fi
	timeout "$(shutdown_timeout_seconds)" tailscale --socket="$tailscale_socket" logout >/dev/null 2>&1 || true
	kill "$tailscaled_pid" 2>/dev/null || true
	while tailscaled_running && [ "$(shutdown_seconds_left)" -gt 0 ]; do
		sleep 1
	done
}
