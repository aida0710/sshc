package sftp

import (
	"path"
	"strings"
	"testing"
	"unicode/utf8"
)

func TestTemporaryNamesFitTheServersLimitWithoutSplittingACharacter(t *testing.T) {
	longNames := map[string]string{
		"ascii":                 strings.Repeat("a", maxServerFileNameBytes),
		"japanese":              strings.Repeat("題", maxServerFileNameBytes/len("題")),
		"japanese after a byte": "a" + strings.Repeat("題", maxServerFileNameBytes/len("題")-1),
	}
	identifiers := map[string]string{
		"browser": strings.Repeat("b", 32), "CLI": "put_" + strings.Repeat("c", 32), "longest": strings.Repeat("d", 128),
	}
	for nameKind, name := range longNames {
		t.Run(nameKind, func(t *testing.T) {
			temporaries := []string{}
			for _, id := range identifiers {
				temporaries = append(temporaries, uploadPartPath("/srv/"+name, id))
			}
			temporary, err := Service{}.temporaryPath("/srv/" + name)
			if err != nil {
				t.Fatal(err)
			}
			for _, candidate := range append(temporaries, temporary) {
				base := path.Base(candidate)
				if path.Dir(candidate) != "/srv" || len(base) > maxServerFileNameBytes || !utf8.ValidString(base) || !isInternalName(base) {
					t.Errorf("temporary name %q has %d bytes, want an internal name of at most %d", base, len(base), maxServerFileNameBytes)
				}
			}
		})
	}
}

func TestATemporaryNameThatFitsKeepsTheWholeTargetName(t *testing.T) {
	const suffix = ".sshc-upload-abcdefgh.part"
	longestThatFits := strings.Repeat("a", maxServerFileNameBytes-len(".")-len(suffix))
	if got, want := uploadPartPath("/srv/"+longestThatFits, "abcdefgh"), "/srv/."+longestThatFits+suffix; got != want {
		t.Fatalf("part = %q, want %q", got, want)
	}
}

func TestANameThatIsNotUTF8IsStillCutToFit(t *testing.T) {
	// 0x82 は Shift_JIS の仮名の1バイト目で、UTF-8 では文字の始まりにならない。
	name := strings.Repeat("\x82", maxServerFileNameBytes)
	base := path.Base(uploadPartPath("/srv/"+name, "abcdefgh"))
	if len(base) > maxServerFileNameBytes || !strings.HasPrefix(base, ".\x82\x82") {
		t.Fatalf("part name has %d bytes: %q", len(base), base)
	}
}
