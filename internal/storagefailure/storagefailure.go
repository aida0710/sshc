// Package storagefailure は、OS が読み書きを断ったエラーを、直し方の違う理由に分ける。
//
// 画面は理由ごとに直し方（空き容量を増やす、アクセス権を確かめるなど）を案内する。どのエラーを
// どの理由とみなすかをここだけに置き、Vault とブラウザの登録で同じ理由が別の失敗に見えないようにする。
package storagefailure

import (
	"errors"
	"io/fs"
	"syscall"
)

// Reason は、読み書きできなかった理由である。
type Reason int

const (
	// Unknown は、OS の断りではないか、ここに挙げていない理由であることを表す。
	Unknown Reason = iota
	PermissionDenied
	Full
	ReadOnly
	IOFailed
)

// IsNameTooLong は、名前かパスが長すぎて OS が断ったかを返す。
func IsNameTooLong(err error) bool {
	return errors.Is(err, syscall.ENAMETOOLONG)
}

// ReasonOf は、err の理由を返す。
func ReasonOf(err error) Reason {
	switch {
	case err == nil:
		return Unknown
	case errors.Is(err, fs.ErrPermission):
		return PermissionDenied
	case IsFull(err):
		return Full
	case errors.Is(err, syscall.EROFS):
		return ReadOnly
	case errors.Is(err, syscall.EIO):
		return IOFailed
	default:
		return Unknown
	}
}
