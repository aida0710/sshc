package claudecode_test

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"

	"sshc/internal/claudecode"
)

func TestAttachedImageIsWrittenWhereOnlyTheUserReadsIt(t *testing.T) {
	directory := filepath.Join(t.TempDir(), "attached")
	path, err := claudecode.SaveAttachedImage(claudecode.LocalFiles{}, directory, onePixelPNG)
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Dir(path) != directory || filepath.Ext(path) != ".png" {
		t.Fatalf("path = %q, want a .png in %q", path, directory)
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	// Windows のファイルには、所有者だけの読み書きを表す mode が無い（置き場所のフォルダはユーザーのもの）。
	if runtime.GOOS != "windows" && info.Mode().Perm() != 0o600 {
		t.Fatalf("mode = %v, want 0600", info.Mode().Perm())
	}
}

func TestContentsThatAreNotAnImageAreRefused(t *testing.T) {
	_, err := claudecode.SaveAttachedImage(claudecode.LocalFiles{}, t.TempDir(), []byte("<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>"))
	if !errors.Is(err, claudecode.ErrNotAnImage) {
		t.Fatalf("err = %v, want ErrNotAnImage", err)
	}
}

func TestSavingAnImageRemovesTheOnesSentLongAgo(t *testing.T) {
	directory := t.TempDir()
	old, err := claudecode.SaveAttachedImage(claudecode.LocalFiles{}, directory, onePixelPNG)
	if err != nil {
		t.Fatal(err)
	}
	longAgo := time.Now().Add(-2 * time.Hour)
	if err := os.Chtimes(old, longAgo, longAgo); err != nil {
		t.Fatal(err)
	}
	recent, err := claudecode.SaveAttachedImage(claudecode.LocalFiles{}, directory, onePixelPNG)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(old); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("the image sent two hours ago is still there: %v", err)
	}
	if _, err := os.Stat(recent); err != nil {
		t.Fatal(err)
	}
}
