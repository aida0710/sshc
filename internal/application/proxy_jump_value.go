package application

import (
	"strconv"
	"strings"

	"sshc/internal/effective"
	"sshc/internal/validate"
)

// validateProxyJump は、接続 alias の踏み台として書けない値を断る。複数の踏み台と、保存していない行き先は通す。
//
// 行き先の名前は接続名かホスト名の形に限る。値は OpenSSH も読むので、- で始まるオプションの形や改行を
// 設定ファイルへ書かせない。
func validateProxyJump(alias, value string) error {
	chain, err := effective.ParseChain(value)
	if err != nil || value == "" || strings.ContainsAny(value, " \t\r\n") {
		return ErrInvalidProxyJump
	}
	for _, hop := range chain.Hops {
		port, err := strconv.Atoi(hop.Port)
		if err != nil || validate.Port(port) != nil || validateConnectionUser(hop.User) != nil {
			return ErrInvalidProxyJump
		}
		if strings.EqualFold(hop.Host, alias) || (ValidateAlias(hop.Host) != nil && validate.Hostname(hop.Host) != nil) {
			return ErrInvalidProxyJump
		}
	}
	return nil
}
