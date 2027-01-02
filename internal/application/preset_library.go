package application

import (
	"reflect"
	"slices"
	"strings"
	"unicode/utf8"

	"sshc/internal/validate"
)

// 名前の付いたプリセットの一覧（設定のプリセットの標準のあとの並び、ショートカットのプリセット、
// キーバーのプリセット）は、どれも metadata に同期する一覧である。ショートカットとキーバーの
// プリセットは、設定のプリセットが ID で1つを選ぶ。ID と名前の決まりと、ほかの画面やマシンと取り合ったときの
// 保存の仕方はここにひとつ置く。

// validPresetLibraryEntry は、一覧のプリセットの ID と名前が決まりどおりかを返す。"default" は
// 標準のプリセットと既定の並びを指すので、一覧のプリセットの ID には使えない。
func validPresetLibraryEntry(id, name string, maxNameLength int) bool {
	return validate.PresetID(id) && id != DefaultPresetID &&
		strings.TrimSpace(name) != "" && utf8.RuneCountInString(name) <= maxNameLength && !strings.ContainsAny(name, "\r\n\x00")
}

// presetLibraryReplacement は、一覧を置き換える1回の保存である。
type presetLibraryReplacement[T any] struct {
	operation string
	// base は画面が読んだときの一覧、presets は置き換えたあとの一覧。
	base, presets []T
	library       func(*Metadata) *[]T
	rules         presetLibraryRules[T]
	// invalid は presets を受け取れないときに、conflict はほかの画面やマシンが先に保存していたときに返す。
	invalid, conflict error
}

// replacePresetLibrary は、画面が読んだときの一覧（base）が今も保存されているときだけ、一覧を presets に
// 置き換える。ほかの画面やマシンが先に保存していれば conflict を返し、画面に読み直させる。
func replacePresetLibrary[T any](s *Service, replacement presetLibraryReplacement[T]) (SaveResult, error) {
	return s.changeMetadata(replacement.operation, func(stored *Metadata) error {
		current := replacement.library(stored)
		// 空の一覧と、一覧が無いことは、同じ初めの状態である。
		if !(len(replacement.base) == 0 && len(*current) == 0) && !reflect.DeepEqual(replacement.base, *current) {
			return replacement.conflict
		}
		if hasEnteredNameWithBidirectionalControl(*current, replacement.presets, replacement.rules) {
			return replacement.invalid
		}
		*current = replacement.presets
		return nil
	})
}

// hasEnteredNameWithBidirectionalControl は、presets のうちユーザーが今付けた名前（新しく作ったプリセットの名前と、
// stored から変えた名前）に、双方向制御文字があるかを返す。stored と同じ ID で同じ名前のプリセットは見ない。
//
// validPresetLibraryEntry では確かめない。保存した一覧を読むとき（readablePresetLibrary）にも通るので、そこで断ると、
// 双方向制御文字の入った名前を前に保存したプリセットが、知らせ無しに読み飛ばされ、次の保存で消える。
func hasEnteredNameWithBidirectionalControl[T any](stored, presets []T, rules presetLibraryRules[T]) bool {
	storedNames := make(map[string]string, len(stored))
	for _, preset := range stored {
		storedNames[rules.id(preset)] = rules.name(preset)
	}
	return slices.ContainsFunc(presets, func(preset T) bool {
		name := rules.name(preset)
		return storedNames[rules.id(preset)] != name && validate.HasBidirectionalControl(name)
	})
}

// presetLibraryRules は、一覧の種類（設定、ショートカット、キーバー、配色）ごとの決まりである。
type presetLibraryRules[T any] struct {
	// limit は、一覧に置けるプリセットの数の上限。
	limit int
	id    func(T) string
	name  func(T) string
	// valid は、1つのプリセットの中身が決まりどおりかを返す。
	valid func(T) bool
	// readable は、このビルドが読めない部分を落としたプリセットを返す（readablePresetLibrary）。
	readable func(T) T
}

// validPresetLibrary は、一覧が上限に収まり、どのプリセットも決まりどおりで、ID が重ならないかを返す。
func validPresetLibrary[T any](presets []T, rules presetLibraryRules[T]) bool {
	if len(presets) > rules.limit {
		return false
	}
	ids := map[string]bool{}
	for _, preset := range presets {
		if !rules.valid(preset) || ids[rules.id(preset)] {
			return false
		}
		ids[rules.id(preset)] = true
	}
	return true
}

// readablePresetLibrary は、このビルドが使えるプリセットだけを残す。読めない部分を落としても決まりに合わない
// プリセットは捨てる。残すと、metadata を保存するたびに検証で断られる。1つも残らなければ nil を返す。
func readablePresetLibrary[T any](presets []T, rules presetLibraryRules[T]) []T {
	var kept []T
	ids := map[string]bool{}
	for _, preset := range presets {
		preset = rules.readable(preset)
		if len(kept) >= rules.limit || !rules.valid(preset) || ids[rules.id(preset)] {
			continue
		}
		ids[rules.id(preset)] = true
		kept = append(kept, preset)
	}
	return kept
}
