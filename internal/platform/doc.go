// Package platform は、OS ごとに違う操作（ログインシェル、アカウント、環境変数、ホームのパス）の抽象である。
// どの層からも使うので、sshc のほかのパッケージのうち、葉のパッケージにしか依存しない（internal/acceptance の
// 層の検査が見る）。
package platform
