package remotesync

import (
	"bytes"
	"context"
	"errors"
	"fmt"

	"sshc/internal/objectstore"
)

// conditionalPut は、リモートへ条件付きで置くオブジェクト。ifMatch と ifNoneMatch は、
// どちらか一方だけを指定する。
type conditionalPut struct {
	objectKey   string
	body        []byte
	ifMatch     string
	ifNoneMatch string
}

// putConditionally は、条件が合うときだけ body を置き、置いたオブジェクトの ETag を返す。
// ほかのマシンが先に書いていれば objectstore.ErrPreconditionFailed を返す。
//
// object store が書き込んだあとで応答だけが失われると、SDK は同じ条件で送り直し、自分の
// 書き込みのせいで断られる。それを別のマシンの書き込みと取り違えないよう、断られたら今ある
// 本文を読んで確かめる。暗号文には毎回新しい乱数が入るので、本文が同じなら自分が置いたものである。
// 確かめられなければ成否は分からないので、ErrPreconditionFailed ではない失敗を返す。
func putConditionally(ctx context.Context, client *objectstore.Client, put conditionalPut) (string, error) {
	etag, err := client.Put(ctx, put.objectKey, put.body, put.ifMatch, put.ifNoneMatch)
	if !errors.Is(err, objectstore.ErrPreconditionFailed) {
		return etag, err
	}
	current, readErr := client.Get(ctx, put.objectKey)
	if errors.Is(readErr, objectstore.ErrNotFound) {
		return "", err
	}
	if readErr != nil {
		return "", fmt.Errorf("check whether the refused write was already stored: %w", readErr)
	}
	if !bytes.Equal(current.Body, put.body) {
		return "", err
	}
	return current.ETag, nil
}
