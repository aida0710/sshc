---
name: verify-storage-crash-recovery
description: sshcの~/.sshへの書き込みのトランザクション（internal/storage）が、どこでプロセスが止まっても、復旧のあとに全部変更前か全部変更後に戻ることを確かめる。internal/storageの書き込み・記録（journal）・復旧・控え・一時ファイルの処理を変えたとき、新しい書き込みの入口や要求の形を足したとき、「中断した変更」の不具合を調べるときに使う。
---

# ~/.ssh への書き込みの、止まったあとの復旧を確かめる

## 確かめていること

- **性質**: 書き込みのトランザクションがどこで止まっても、次に起動して復旧（完了か巻き戻し）を終えると、対象のファイルとフォルダは、全部変更前か全部変更後のどちらかになる。一時ファイルも残らない。完了を選んだら変更後、巻き戻しを選んだら変更前になる。
- **破棄の性質**: 中断した変更の記録の破棄（`Discard`）がどこで止まっても、対象のファイルとフォルダは変わらない。破棄を始めた印（`discarding`）を書く前に止まったら、記録は元のまま残り、いつもの復旧ができる。書いたあとなら、次の起動（`FinishInterruptedDiscards`）が破棄を終え、控えも一時ファイルも残さず、次の変更を保存でき、履歴には破棄が1件だけ残る。その起動がもう一度止まっても、次の起動が終える。
- **壊れたときの害**: 電源断や強制終了のあとに、`~/.ssh/config`や鍵が新旧の混ざった状態で残る。または中断した変更の記録を片付けられず、`ErrPendingTransaction`で以後のすべての保存が止まる。

## 確かめ方

本物のコード（`internal/storage`）を、`FileSystem`を包んだ`stoppingFileSystem`の上で動かします。変更の操作（`MkdirAll`、`WriteTemp`、`StageFile`、`Rename`、`MovePrivate`、`Remove`）の手前の、すべての位置でプロセスを止めます。止めるのは`panic`で、そのあとは包んだ`FileSystem`が何も書きません。そのあと新しい`Manager`がディスクだけを読み、アプリケーションと同じく`Pending`を読んで、`Complete`か`Rollback`で片付けます。完了も巻き戻しもできるときは、両方の選び方を確かめます。

- テスト: `internal/storage/crash_recovery_test.go`の`TestATransactionStoppedAnywhereRecoversToTheOldOrTheNewContents`
- テスト（破棄）: `internal/storage/discard_crash_test.go`の`TestADiscardStoppedAnywhereKeepsTheFilesAndFinishesAtTheNextStart`と`TestFinishingADiscardAtTheStartMayStopAnywhereAndTheNextStartFinishesIt`。同じ入口（`CommitAtomicDiscardBackups`を除く。その記録は破棄できない）と要求の形で中断した記録を作り、対象を外から書き換えた場合と書き換えない場合の両方で、破棄のすべての位置で止める
- 入口: `Commit`、`CommitAtomic`、`CommitAtomicDiscardBackups`（`crashCommitModes`）。入口が受け付けない要求は、入口と同じ検査（`validateAtomicRequest`、`validateDiscardBackupsRequest`）で外す
- 要求の形: 置き換え2つ、置き換えと新しいファイル、置き換えと中身の変わらない書き込み、置き換えと控えのある削除、移動と置き換え、新しいフォルダと最後の印（`FinalChanges`）（`crashScenarios`）

## 実行する

```sh
make verify-storage-crash
```

復旧の途中でもう一度止まる場合も含めた約5300の位置と、破棄の約6600の位置、破棄を終える起動がもう一度止まる約870の位置を確かめます（35秒ほど）。`make test`とCIは、復旧の途中では止めない約850の位置と、破棄の約360の位置（要求ごとに、書き終えたファイルがはじめて現れる中断の1か所だけ）、起動がもう一度止まる約80の位置（1つの要求だけ）を、Linux・Windows・macOSで流します。

## 確かめる範囲

次の前提の上で確かめています。成り立つと言えるのはこの範囲だけです。

- `FileSystem`の1回の呼び出しは途中で止まらず、終わったものはディスクに残る（`OSFileSystem`は一時ファイルとディレクトリを`fsync`する）。呼び出しの中での部分的な書き込みは扱わない
- 止まるのはプロセスだけで、ディスクの故障、容量不足、ほかのプロセスの同時の書き込みは扱わない（容量不足などの失敗は`transaction_test.go`の故障を差し込むテストが見る）
- 要求の形は上の6つで、エントリは2〜3個。`RemoveDirectories`と`SkipBackup`は入れていない
- **完了できるはずの記録が完了できること（進むこと）は確かめていない**。完了できないときに巻き戻しで戻れば合格にしている。たとえば`reconcileRecord`の境界を`highest`でなく`lowest`で数えても、この検査は落ちない

## 対象のコード

| ファイル | 関数 |
|---|---|
| `internal/storage/commit_run.go` | `begin`、`apply`、`makeDirectories`、`writeBackups`、`stageWrites`、`markStaged`、`finishDiscardingBackups`、`fail` |
| `internal/storage/transaction.go` | `Commit`、`CommitAtomic`、`CommitAtomicDiscardBackups`、`validateAtomicRequest`、`validateDiscardBackupsRequest`、`commitStaged`、`finish`、`removeStagedTemps`、`removeLeftoverTemps`、`leftoverTemps`、`finishApplied`、`publishHistory` |
| `internal/storage/recovery.go` | `Pending`、`Complete`、`Rollback`、`rollbackRecord`、`rollbackEntry`、`restorePrevious`、`rollbackMakeDirectory`、`reconcileRecord`、`entryEvidence` |
| `internal/storage/discard.go` | `Discard`、`FinishInterruptedDiscards`、`checkDiscardReach`、`markForDiscard`、`finishDiscard`、`removeDiscardedCopies`、`removeDiscardedTemps`、`noteDiscard` |
| `internal/storage/commit_builder.go` | `stage`、`stageDirectories`、`missingAncestors` |
| `internal/storage/backup.go` | `discardRollbackBackups` |
| `internal/storage/journal.go` | `validateLoadedJournalRecord` |
| `internal/storage/filesystem.go` | `FileSystem`、`WriteAtomicFile` |

**最後に確かめた日: 2027-01-02。** このファイルを最後に変えたコミットが、確かめたコミットです。対象のコードがそのあとに変わったかは、次で分かります。

```sh
git log --oneline "$(git log -1 --format=%H -- .claude/skills/verify-storage-crash-recovery/SKILL.md)"..HEAD -- internal/storage
```

## 失敗を読む

失敗のメッセージは次の形で、その場合だけを流し直せる名前になっています。

```
<入口>/<要求の形>/stop-commit-at-<N>/<complete|rollback>/stop-recovery-at-<M>
<入口>/<要求の形>/stop-commit-at-<N>/edited-<true|false>/stop-discard-at-<M>
```

コミットの`N`番目の変更の操作の手前で止まり、復旧で完了か巻き戻しを優先しました。`M`は復旧か破棄の`M`番目の操作の手前でもう一度止まったことで、`-1`は止まっていません。`edited`は、中断のあとに対象を外から書き換えたかどうかです。メッセージには、期待した中身（`want`）と実際の中身（`got`）が並びます。

- `got`に`.sshc-`で始まるファイルがある: 一時ファイルが残った。その名前に記録の ID が付いていなければ、`removeLeftoverTemps`は見つけられない
- `got`に空のフォルダがある: 作ったフォルダを巻き戻しが消していない
- `recovery failed: pending: invalid transaction journal`: 止まったあとの記録を、読む側（`validateLoadedJournalRecord`）が断った。以後のすべての保存が止まる
- `recovery failed: complete: ...`か`rollback: ...`: 片付けが二度目以降で通らない。止まったあとに片付けを繰り返しても通るか（冪等か）を見る

## 本物の不具合か、検査の誤りか

次のどれかなら、検査を直します。どれでもなければ、本物の不具合として扱います。性質を弱めたり、要求の形を外したりして通してはいけません。

- `FileSystem`に変更の操作を足したのに、`stoppingFileSystem`で包んでいない（止まる位置が抜ける）
- 書き込みの入口を足したのに、`crashCommitModes`に入れていない
- 入口が受け付けない形の要求を、`accepts`を通さずに流している
- 期待した中身（止まらずに終えたときの中身）が、要求の意図と違う

本物の不具合を見つけたら、失敗のメッセージと、止まった位置での手順（どの操作の手前で止まり、何が残ったか）をコードの言葉で報告します。プロダクトのコードを直すのは、頼まれたときだけです。

## 意図した変更のあとに

- 書き込みの入口や要求の形を足したら、`crashCommitModes`か`crashScenarios`に足す
- `FileSystem`の変更の操作を足したら、`stoppingFileSystem`にも足す
- `make verify-storage-crash`が通り、上の「対象のコード」が今のコードを言い表していると確かめたら、「最後に確かめた日」を書き換えてコミットする。これで確かめたコミットが進む

## これまでに見つけたもの（2026-12-03、このスキルを足した PR で直した）

- `CommitAtomicDiscardBackups`（マスターパスワードの変更）の片付けの途中で止まると、控えのフォルダが無いことを同期できずに完了が二度と通らなかった（`discardRollbackBackups`）
- 移動や削除を含む`CommitAtomic`（接続名の変更、鍵の移動）の途中で止まると、記録を読む側が atomic の移動と削除を断り、以後のすべての保存が止まった（`validateLoadedJournalRecord`）
- 巻き戻しのあとに、トランザクションが作ったフォルダ（記録しなかった親、一時ファイルが残っていた子、staging の記録のもの）が空のまま残った
- 巻き戻しの書き戻しの途中で止まると、記録の ID の付かない一時ファイル（`.sshc-…`、前の中身）が`~/.ssh`に残った
