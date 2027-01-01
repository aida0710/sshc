package sshclient_test

import (
	"testing"

	"sshc/internal/sshclient"
)

func TestOnlyALogLevelQuieterThanTheDefaultHidesWhatOpenSSHSaysAtInfo(t *testing.T) {
	for value, want := range map[string]bool{
		"": false, "INFO": false, "VERBOSE": false, "DEBUG3": false,
		"QUIET": true, "FATAL": true, "ERROR": true, "error": true,
	} {
		target, err := sshclient.NewTarget("dunlin", resolverFor(map[string]map[string][]string{
			"dunlin": {"hostname": {"192.0.2.9"}, "loglevel": {value}},
		}), testFacts)
		if err != nil {
			t.Fatal(err)
		}
		if target.LogLevelBelowInfo != want {
			t.Errorf("LogLevel %q: LogLevelBelowInfo = %t, want %t", value, target.LogLevelBelowInfo, want)
		}
	}
}
