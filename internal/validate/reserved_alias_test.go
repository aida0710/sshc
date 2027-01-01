package validate

import "testing"

func TestReservedAliasMatchesOnlyTheSpellingOfAFixedSFTPRoute(t *testing.T) {
	for alias, want := range map[string]bool{
		"local":         true,
		"media":         true,
		"media-tickets": true,
		"Local":         false,
		"MEDIA":         false,
		"media-files":   false,
		"localhost":     false,
		"r100":          false,
		"":              false,
	} {
		if got := ReservedAlias(alias); got != want {
			t.Errorf("ReservedAlias(%q) = %v, want %v", alias, got, want)
		}
	}
}
