package sftp

import (
	"testing"
	"time"
)

func TestMetadataComparisonChecksOnlyWhatBothSidesCanRepresent(t *testing.T) {
	local, edge, mirror := ComparisonLocation{Alias: LocalAlias}, ComparisonLocation{Alias: "edge"}, ComparisonLocation{Alias: "mirror"}
	modified := time.Date(2026, time.August, 24, 7, 0, 0, 0, time.UTC)
	original := Entry{Size: 4, Mode: 0o644, ModifiedAt: modified}
	// Windows のローカルは、書き込めるファイルをすべて 0666 と返す。
	writableOnWindows := Entry{Size: 4, Mode: 0o666, ModifiedAt: modified}
	withinTheSecond := Entry{Size: 4, Mode: 0o644, ModifiedAt: modified.Add(123 * time.Millisecond)}
	aSecondLater := Entry{Size: 4, Mode: 0o644, ModifiedAt: modified.Add(time.Second)}
	resized := Entry{Size: 5, Mode: 0o644, ModifiedAt: modified}

	for _, scenario := range []struct {
		name        string
		goos        string
		left, right ComparisonLocation
		changed     Entry
		want        bool
	}{
		{"a Windows local file differing only in permissions matches the remote file", "windows", local, edge, writableOnWindows, true},
		{"the same holds with the local folder on the right", "windows", edge, local, writableOnWindows, true},
		{"a Linux local file differing only in permissions is changed", "linux", local, edge, writableOnWindows, false},
		{"a macOS local file differing only in permissions is changed", "darwin", local, edge, writableOnWindows, false},
		{"two remote files differing only in permissions are changed also on Windows", "windows", edge, mirror, writableOnWindows, false},
		{"two Windows local files differing only in permissions are changed", "windows", local, local, writableOnWindows, false},
		{"a local time within the remote file's second matches", "linux", local, edge, withinTheSecond, true},
		{"the same holds on Windows", "windows", edge, local, withinTheSecond, true},
		{"two local files within one second are changed", "linux", local, local, withinTheSecond, false},
		{"a local time in the next second is changed", "windows", local, edge, aSecondLater, false},
		{"another size is changed also on Windows", "windows", local, edge, resized, false},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			comparison := metadataComparisonFor(CompareOptions{Left: scenario.left, Right: scenario.right}, scenario.goos)
			if same := comparison.matches(original, scenario.changed); same != scenario.want {
				t.Errorf("matches = %t, want %t", same, scenario.want)
			}
			if same := comparison.matches(scenario.changed, original); same != scenario.want {
				t.Errorf("matches with the sides swapped = %t, want %t", same, scenario.want)
			}
		})
	}
}
