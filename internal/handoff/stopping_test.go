package handoff

import "testing"

func TestTheStoppingEngineIsKnownUntilItsMarkIsCleared(t *testing.T) {
	directory := t.TempDir()
	if pid, marked := StoppingPID(directory); marked {
		t.Fatalf("an engine that is not stopping was reported as pid %d", pid)
	}
	if err := MarkStopping(directory, 4321); err != nil {
		t.Fatal(err)
	}
	if pid, marked := StoppingPID(directory); !marked || pid != 4321 {
		t.Fatalf("StoppingPID() = %d, %t; want 4321, true", pid, marked)
	}
	for range 2 {
		if err := ClearStopping(directory); err != nil {
			t.Fatalf("ClearStopping() = %v", err)
		}
	}
	if pid, marked := StoppingPID(directory); marked {
		t.Fatalf("a cleared mark still reports pid %d", pid)
	}
}
