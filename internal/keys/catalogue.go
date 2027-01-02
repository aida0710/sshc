package keys

import (
	"context"
	"path/filepath"
	"runtime"

	"sshc/internal/platform"
	"sshc/internal/platform/shellquote"
)

// このプロセス内でその variant を生成しない理由を説明する理由コード。
const ReasonHardwareToken = "hardware_token_required"

// Variant は、ユーザーが要求しうる鍵の種類ひとつ。
type Variant struct {
	Algorithm Algorithm
	Bits      int
	Label     string
	InProcess bool
	Reason    string
}

// Catalogue は、このアプリケーションが生成できる variant の集合。
type Catalogue struct {
	Variants []Variant
	Source   string
}

// generated は、このプロセスが自分で作れる鍵である。
//
// インストール済みの OpenSSH ではなく、GeneratePrivateKey が使用する x/crypto の
// 対応範囲を列挙する。
//
// この一覧に載っているものは必ず作れなければならない。載っているのに
// 作れない項目を掲載すると、対応する画面操作が必ず失敗する。
//
// 画面は、選ぶまでは先頭の種類を使う。並びを変えると、鍵の作成の既定が変わる。先頭を
// ECDSA P-384 にするのは、OpenSSH 10.7 の ssh-keygen の既定に合わせるためである。NIST は
// 2026-12-30 に、384ビット未満の曲線（P-256 と Ed25519）を非推奨にした。続く P-521 と
// Ed25519 も、OpenSSH 10.7 の署名の優先順（myproposal.h の KEX_DEFAULT_PK_ALG）に合わせる。
// RSA と ECDSA P-256 は、OpenSSH でも Ed25519 よりあとなので、そのあとに置く。
var generated = []Variant{
	{Algorithm: AlgorithmECDSA, Bits: 384, Label: "ECDSA", InProcess: true},
	{Algorithm: AlgorithmECDSA, Bits: 521, Label: "ECDSA", InProcess: true},
	{Algorithm: AlgorithmEd25519, Bits: 256, Label: "Ed25519", InProcess: true},
	{Algorithm: AlgorithmRSA, Bits: 2048, Label: "RSA", InProcess: true},
	{Algorithm: AlgorithmRSA, Bits: 3072, Label: "RSA", InProcess: true},
	{Algorithm: AlgorithmRSA, Bits: 4096, Label: "RSA", InProcess: true},
	{Algorithm: AlgorithmECDSA, Bits: 256, Label: "ECDSA", InProcess: true},
}

// hardware は、ハードウェアトークンが要る鍵である。
//
// これだけは ssh-keygen が要る。PIN もタッチも libfido2 も x/crypto に
// 無いので、作るのは OpenSSH のプログラムである。それが見つからない環境では
// 一覧に出さない。押せば必ず失敗するボタンを画面に出さない。
var hardware = []Variant{
	{Algorithm: AlgorithmEd25519SK, Label: "Ed25519 security key", InProcess: false, Reason: ReasonHardwareToken},
	{Algorithm: AlgorithmECDSASK, Bits: 256, Label: "ECDSA security key", InProcess: false, Reason: ReasonHardwareToken},
}

// CatalogueReader は、生成できる鍵の一覧を返す。
//
// 何も実行しない。ssh-keygen があるかどうかだけを Toolchain に尋ね、
// あればハードウェア鍵の項目を足す。
type CatalogueReader struct {
	Toolchain platform.Toolchain
}

func (reader CatalogueReader) Read(context.Context) Catalogue {
	catalogue := Catalogue{
		Variants: append([]Variant(nil), generated...),
		Source:   "this application",
	}
	if reader.Toolchain == nil {
		return catalogue
	}
	if _, err := reader.Toolchain.KeyGen(); err != nil {
		return catalogue
	}
	catalogue.Variants = append(catalogue.Variants, hardware...)
	return catalogue
}

// HardwareCommand は、ハードウェアに裏打ちされた鍵のためにユーザーが Terminal で
// 実行しなければならない引数リストを、そのまま返す。
//
// このパッケージが Terminal を起動することは決してない。コマンドは画面に表示し、
// ユーザーが自分で実行する。ファイル名とコメントは、シェルの引用を必要としない文字だけに
// 限る。鍵のパスは、ホームフォルダの名前に空白や日本語が入ることがあるので、その文字だけで
// できていなければ引用する。だから各要素は1語のまま届き、オプションやシェルの構文として
// 読み直されない。
func HardwareCommand(algorithm Algorithm, fileName, comment, sshDirectory string) ([]string, error) {
	var keyType string
	switch algorithm {
	case AlgorithmEd25519SK:
		keyType = "ed25519-sk"
	case AlgorithmECDSASK:
		keyType = "ecdsa-sk"
	default:
		return nil, ErrUnsupportedAlgorithm
	}
	if err := ValidateFileName(fileName); err != nil {
		return nil, err
	}
	// より厳しいルールを使う。このコマンドラインはユーザーが実行するために表示され
	// るので、ここの各引数はシェルへコピーされても壊れないものでなければならない。
	if err := ValidateHardwareComment(comment); err != nil {
		return nil, err
	}
	if !filepath.IsAbs(sshDirectory) {
		return nil, ErrInvalidFileName
	}

	command := []string{"ssh-keygen", "-t", keyType}
	if comment != "" {
		command = append(command, "-C", comment)
	}
	return append(command, "-f", pathArgument(filepath.Join(sshDirectory, fileName))), nil
}

// pathArgument は、path を、表示するコマンドラインの1語にする。
func pathArgument(path string) string {
	if unquotedPathPattern.MatchString(path) {
		return path
	}
	return shellquote.Quote(runtime.GOOS, path)
}
