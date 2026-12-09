# sshc エンジンが、SSH の接続先で、自分と同じ接続の対話のシェルと、その前面のプロセスグループを探す。
#
# 同じ接続の exec のチャンネルで `exec sh -s` として動かし、このスクリプトを標準入力で渡す。外から来た値は
# 埋め込まない。sshd は接続ごとのプロセスの子としてチャンネルのコマンドを起動するので、自分の親が同じで、
# PTY を持つ兄弟が、その接続の対話のシェルである。プロセスの名前（sshd-session、sshd:）では見分けない。
#
# 出力は NUL で区切った語の並びで、環境変数の値に改行があっても崩れない。道具は POSIX で決まっている形だけを
# 使い、GNU・BusyBox・BSD のどれでも動くようにする（接続先は Alpine のこともある）。
#   sshc-foreground-probe
#   no-proc                               /proc を読めない（Linux でない）
#   shells <兄弟の数>                      1 でなければ、ここで終わる
#   shell <シェルの番号> <前面のグループ>
#   process <番号> <開始の値> <環境変数>...  前面のグループのプロセスごと
#   end
# 環境変数は CLAUDE_CONFIG_DIR、HOME、XDG_CACHE_HOME だけを出す。ほかの値にはシークレットも入る。
LC_ALL=C
export LC_ALL

# read_stat は、/proc/<番号>/stat の欄を読む。名前は括弧の中にあり、空白や括弧を含みうるので、最後の ") " より
# 後ろだけを使う。後ろの欄は、3番目の state から $1 になる。
read_stat() {
	IFS= read -r line < "$1" || return 1
	rest=${line##*') '}
	[ "$rest" != "$line" ] || return 1
	set -f
	set -- $rest
	set +f
	[ "$#" -ge 20 ] || return 1
	ppid=$2 pgrp=$3 tty=$5 tpgid=$6 start=${20}
}

printf 'sshc-foreground-probe\0'
read_stat /proc/$$/stat 2>/dev/null || { printf 'no-proc\0'; exit 0; }
parent=$ppid
shells=0 shell= group=
for directory in /proc/[0-9]*; do
	read_stat "$directory/stat" 2>/dev/null || continue
	[ "$ppid" = "$parent" ] && [ "$tty" != 0 ] || continue
	shells=$((shells + 1)) shell=${directory#/proc/} group=$tpgid
done
printf 'shells\0%s\0' "$shells"
[ "$shells" = 1 ] || exit 0
printf 'shell\0%s\0%s\0' "$shell" "$group"
for directory in /proc/[0-9]*; do
	read_stat "$directory/stat" 2>/dev/null || continue
	[ "$pgrp" = "$group" ] || continue
	printf 'process\0%s\0%s\0' "${directory#/proc/}" "$start"
	# environ は NUL で区切った項目の並びで、grep は行ごとに読む。値の中の改行を \001 に、区切りの NUL を改行に
	# 替えてから選び、選んだものを元に戻す。値の中の改行の後ろが行の始まりに見えて、別の変数と取り違えないため
	# である。grep の -z は使わない（Alpine の BusyBox の grep には無い）。値に \001 があると改行に変わるが、
	# 項目の区切りは変わらない。
	tr '\012\000' '\001\012' 2>/dev/null < "$directory/environ" |
		grep -E '^(CLAUDE_CONFIG_DIR|HOME|XDG_CACHE_HOME)=' | tr '\012\001' '\000\012'
done
printf 'end\0'
