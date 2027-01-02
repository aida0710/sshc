package sftp

// metadataComparison は、メタデータだけで同じファイルとみなす条件のうち、両側の組み合わせで変わるものである。
type metadataComparison struct {
	wholeSeconds      bool
	ignorePermissions bool
}

// metadataComparisonFor は、片側だけがローカルの比較で、両側が同じ形では持てない属性を条件から外す。両側ともローカルか、
// 両側ともリモートなら、同じ読み方の値どうしなので外さない。
//
//   - SFTP v3 の更新日時は秒までで、アップロードも秒より細かい部分を切り捨てる。そのまま比べると、転送した直後の同じ
//     ファイルが違うことになる。
//   - Windows のローカルの権限は、読み取り専用かどうかだけから作った 0444 か 0666 である。リモートの 0644 とは、同じ
//     ファイルでも一致しない。
//
// goos は、ローカルのファイルを持つ sshc エンジンの runtime.GOOS である。
func metadataComparisonFor(options CompareOptions, goos string) metadataComparison {
	localWithRemote := (options.Left.Alias == LocalAlias) != (options.Right.Alias == LocalAlias)
	return metadataComparison{
		wholeSeconds:      localWithRemote,
		ignorePermissions: localWithRemote && goos == "windows",
	}
}

func (comparison metadataComparison) matches(left, right Entry) bool {
	return left.Size == right.Size && comparison.sameTime(left, right) &&
		(comparison.ignorePermissions || left.Mode.Perm() == right.Mode.Perm())
}

func (comparison metadataComparison) sameTime(left, right Entry) bool {
	if comparison.wholeSeconds {
		return left.ModifiedAt.Unix() == right.ModifiedAt.Unix()
	}
	return left.ModifiedAt.Equal(right.ModifiedAt)
}
