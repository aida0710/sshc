import type { Section } from "../routing/sectionRoute";

// PaletteSection は、Ctrl/Cmd+K で探せる画面の1つ。画面の名前は、どの言語でも英語のまま出す。terms には、名前に無い
// 言い方を日本語と英語で書く。無いと、日本語で打った人は画面を見つけられない。
type PaletteSection = { section: Section; terms: string };

// paletteSections は、何も打たないうちに並べる順でもある。
export const paletteSections: readonly PaletteSection[] = [
  { section: "Connections", terms: "接続先 接続 ホスト グループ host group" },
  { section: "Config", terms: "設定ファイル ssh_config include" },
  { section: "Keys", terms: "鍵 秘密鍵 公開鍵 private public key" },
  { section: "Known Hosts", terms: "ホスト鍵 信頼済み フィンガープリント 指紋 host key fingerprint trusted" },
  { section: "Remote Keys", terms: "鍵 公開鍵 登録 接続先 authorized_keys public key" },
  { section: "Diagnostics", terms: "診断 問題 エラー 確認 problem error check" },
  { section: "Passwords", terms: "パスワード アカウント 認証情報 credential" },
  { section: "Key Passphrases", terms: "パスフレーズ 鍵" },
  { section: "OTP", terms: "ワンタイムパスワード 二要素認証 認証コード totp 2fa one-time password" },
  { section: "Snippets", terms: "スニペット 定型 コマンド 自動実行 command startup" },
  { section: "Settings", terms: "プリセット preferences options preset" },
  { section: "Sync", terms: "同期 バックアップ 共有 backup share" },
  { section: "VPN", terms: "トンネル tunnel wireguard openconnect ipsec" },
  { section: "History", terms: "履歴 変更 復元 元に戻す 取り消す restore undo changes" },
];
