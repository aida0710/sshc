//go:build !linux

package main

// systemEngineJournal は nil を返す。macOS と Windows のサービスの engine は、ログをファイルに書く。
func systemEngineJournal() engineJournalReader { return nil }
