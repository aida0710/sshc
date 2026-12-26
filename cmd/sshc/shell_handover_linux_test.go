package main

import "testing"

func TestOnlyARestartJobOfTheUnitItselfCountsAsRestarting(t *testing.T) {
	for _, test := range []struct {
		name, output string
		want         bool
	}{
		{"起動し直す途中", "1234 sshc.service restart running\n", true},
		{"止める途中", "1234 sshc.service stop running\n", false},
		{"ほかの unit を起動し直す途中", "1234 other.service restart running\n", false},
		{"仕事が無い", "", false},
		{"複数の仕事", "11 app.slice stop waiting\n 12 sshc.service restart waiting\n", true},
	} {
		t.Run(test.name, func(t *testing.T) {
			if got := listsRestartJob(test.output, "sshc.service"); got != test.want {
				t.Fatalf("listsRestartJob(%q) = %v", test.output, got)
			}
		})
	}
}
