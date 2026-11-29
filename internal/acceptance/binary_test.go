package acceptance_test

import (
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// TestNoTestOnlyPackageReachesTheShippedBinary は、hardening
// suite を artefact の外に保つ。internal/acceptance は構造上
// test-only だが、将来ヘルパーが非テストファイルへ移されれば、それは暗黙に崩れる。
func TestNoTestOnlyPackageReachesTheShippedBinary(t *testing.T) {
	t.Parallel()
	list := exec.Command("go", "list", "-deps", "./cmd/sshc")
	list.Dir = filepath.Join("..", "..")
	output, err := list.CombinedOutput()
	if err != nil {
		t.Fatalf("go list = %v\n%s", err, output)
	}
	seen := 0
	for _, line := range strings.Split(string(output), "\n") {
		trimmed := strings.TrimSpace(line)
		if trimmed != "" {
			seen++
		}
		switch trimmed {
		case "sshc/internal/acceptance":
			t.Error("the hardening suite is linked into the shipped binary")
		case "testing", "net/http/httptest":
			t.Errorf("%s is linked into the shipped binary", trimmed)
		}
	}
	if seen == 0 {
		t.Fatal("go list reported no dependency at all; this check is not looking at the binary")
	}
}

// TestNoTestOnlyPackageReachesTheAndroidLibrary は、AAR についても同じことを言う。
// 出荷物が 2 つになったので、規則も 2 つに対して立てる。
func TestNoTestOnlyPackageReachesTheAndroidLibrary(t *testing.T) {
	t.Parallel()
	list := exec.Command("go", "list", "-deps", "./mobile")
	list.Dir = filepath.Join("..", "..")
	output, err := list.CombinedOutput()
	if err != nil {
		t.Fatalf("go list = %v\n%s", err, output)
	}
	seen := 0
	for _, line := range strings.Split(string(output), "\n") {
		trimmed := strings.TrimSpace(line)
		if trimmed != "" {
			seen++
		}
		switch trimmed {
		case "sshc/internal/acceptance":
			t.Error("the hardening suite is linked into the Android library")
		case "testing", "net/http/httptest":
			t.Errorf("%s is linked into the Android library", trimmed)
		}
	}
	if seen == 0 {
		t.Fatal("go list reported no dependency at all; this check is not looking at the library")
	}
}
