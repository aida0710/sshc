package sshclient_test

import (
	"slices"
	"testing"
	"time"

	"sshc/internal/sshclient"
)

func targetWithTimes(t *testing.T, value string) sshclient.Target {
	t.Helper()
	target, err := sshclient.NewTarget("dunlin", resolverFor(map[string]map[string][]string{
		"dunlin": {"hostname": {"192.0.2.9"}, "serveraliveinterval": {value}, "connecttimeout": {value}},
	}), testFacts)
	if err != nil {
		t.Fatal(err)
	}
	return target
}

// 期待する値は、`ssh -G`（OpenSSH 10.2p1）で確かめたもの。
func TestTimesWithUnitsAreReadTheWayOpenSSHReadsThem(t *testing.T) {
	for value, want := range map[string]time.Duration{
		"30": 30 * time.Second, "30s": 30 * time.Second, "1m": time.Minute, "1M": time.Minute,
		"1m30s": 90 * time.Second, "1H1m": 61 * time.Minute, "1d": 24 * time.Hour, "2w": 14 * 24 * time.Hour,
		"1s30": 31 * time.Second, "0": 0, "0m": 0, "none": 0,
	} {
		target := targetWithTimes(t, value)
		if target.KeepAlive != want || target.Timeout != want {
			t.Errorf("%s: ServerAliveInterval = %s, ConnectTimeout = %s, want %s", value, target.KeepAlive, target.Timeout, want)
		}
		if len(target.Notices) != 0 {
			t.Errorf("%s: notices = %#v, want none", value, target.Notices)
		}
	}
}

// OpenSSH は、読めない時間が1つあると設定の全体を断る。sshc は接続を続けるので、効いていないことを知らせる。
func TestATimeOpenSSHRefusesIsReportedAsNotApplied(t *testing.T) {
	for _, value := range []string{"30 s", "s", "1x", "-5", "1.5", "99999999999", "4000w", "NONE"} {
		target := targetWithTimes(t, value)
		if target.Timeout != 0 {
			t.Errorf("%s: ConnectTimeout = %s, want the default", value, target.Timeout)
		}
		var keywords []string
		for _, notice := range target.Notices {
			keywords = append(keywords, notice.Keyword)
		}
		slices.Sort(keywords)
		if !slices.Equal(keywords, []string{"connecttimeout", "serveraliveinterval"}) {
			t.Errorf("%s: notices = %#v, want one for each of ServerAliveInterval and ConnectTimeout", value, target.Notices)
		}
	}
}

func TestAnUnreadableServerAliveCountMaxIsReportedAsNotApplied(t *testing.T) {
	target, err := sshclient.NewTarget("dunlin", resolverFor(map[string]map[string][]string{
		"dunlin": {"hostname": {"192.0.2.9"}, "serveralivecountmax": {"3s"}},
	}), testFacts)
	if err != nil {
		t.Fatal(err)
	}
	if len(target.Notices) != 1 || target.Notices[0].Keyword != "serveralivecountmax" {
		t.Fatalf("notices = %#v, want one for ServerAliveCountMax", target.Notices)
	}
}

// 何も書かれていない接続先で相手が黙って消えると、送るものが無いかぎり TCP は気づかず、「接続済み」のまま残る。
func TestAHostWithoutAServerAliveIntervalIsCheckedByDefault(t *testing.T) {
	target, err := sshclient.NewTarget("dunlin", resolverFor(map[string]map[string][]string{
		"dunlin": {"hostname": {"192.0.2.9"}},
	}), testFacts)
	if err != nil {
		t.Fatal(err)
	}
	if target.KeepAlive != 30*time.Second || target.KeepAliveMax != 3 {
		t.Errorf("keepalive = %s × %d, want 30s × 3", target.KeepAlive, target.KeepAliveMax)
	}
}

func TestAServerAliveIntervalOfZeroTurnsTheCheckOff(t *testing.T) {
	for _, value := range []string{"0", "none"} {
		if target := targetWithTimes(t, value); target.KeepAlive != 0 {
			t.Errorf("ServerAliveInterval %s: keepalive = %s, want none", value, target.KeepAlive)
		}
	}
}
