package application

import (
	"errors"
	"strings"
	"testing"

	"sshc/internal/secret"
)

func TestAskingOnConnectWritesTheHostBlockAndNothingToTheVault(t *testing.T) {
	harness := newConnectionCreateHarness(t)
	if _, err := harness.service.CreateConnection(harness.inventory, askOnConnectRequest()); err != nil {
		t.Fatal(err)
	}
	entry := readEntry(t, harness)
	if !strings.Contains(entry, "Host lab-node\n\tHostName 203.0.113.20\n\tUser deploy\n\tPort 22\n") {
		t.Fatalf("entry = %q", entry)
	}
	if strings.Contains(entry, "IdentityFile") {
		t.Fatalf("wrote a key into %q", entry)
	}
	binding := connectedTarget(t, harness, "lab-node").AuthenticationBinding()
	if password := harness.secrets.BoundFor(secret.KindPassword, "lab-node", binding); password != "" {
		t.Fatal("stored a password for a connection that asks on connecting")
	}
}

func TestANewConnectionCanNameTheConnectionItGoesThrough(t *testing.T) {
	for _, jump := range []string{"existing", "none"} {
		t.Run(jump, func(t *testing.T) {
			harness := newConnectionCreateHarness(t)
			request := askOnConnectRequest()
			request.ProxyJump = jump
			if _, err := harness.service.CreateConnection(harness.inventory, request); err != nil {
				t.Fatal(err)
			}
			if entry := readEntry(t, harness); !strings.Contains(entry, "\tPort 22\n\tProxyJump "+jump+"\n") {
				t.Fatalf("entry = %q", entry)
			}
		})
	}
}

func TestANewConnectionRefusesAJumpThatCannotBeADestination(t *testing.T) {
	cases := map[string]string{
		"itself":                "lab-node",
		"itself in a chain":     "existing,root@Lab-Node:22",
		"an option":             "-oProxyCommand=x",
		"an option after a hop": "existing,-oProxyCommand=x",
		"a line break":          "existing\nProxyCommand evil",
		"a port out of range":   "existing:70000",
	}
	for name, jump := range cases {
		t.Run(name, func(t *testing.T) {
			harness := newConnectionCreateHarness(t)
			before := readEntry(t, harness)
			request := askOnConnectRequest()
			request.ProxyJump = jump
			if _, err := harness.service.CreateConnection(harness.inventory, request); !errors.Is(err, ErrInvalidProxyJump) {
				t.Fatalf("err = %v", err)
			}
			if readEntry(t, harness) != before {
				t.Fatal("a refused jump wrote the config")
			}
		})
	}
}

func TestAConnectionInAGroupInheritsTheGroupsJumpUnlessItSaysNone(t *testing.T) {
	harness := newConnectionCreateHarness(t)
	stored, precondition, err := harness.service.metadata.Load()
	if err != nil {
		t.Fatal(err)
	}
	stored.Groups = append(stored.Groups, GroupMetadata{
		Name: "home-lab/others", Settings: []Setting{{Keyword: "ProxyJump", Values: []string{"existing"}}},
	})
	if _, err := harness.service.commitMetadata(stored, precondition, "metadata.test"); err != nil {
		t.Fatal(err)
	}
	inherits := askOnConnectRequest()
	inherits.Group = "home-lab/others"
	if _, err := harness.service.CreateConnection(harness.inventory, inherits); err != nil {
		t.Fatal(err)
	}
	if jump := connectedTarget(t, harness, "lab-node").Jump; len(jump) != 1 || jump[0].Alias != "existing" {
		t.Fatalf("jump = %+v, want the group's", jump)
	}

	direct := askOnConnectRequest()
	direct.Alias, direct.Group, direct.ProxyJump = "lab-direct", "home-lab/others", "none"
	if _, err := harness.service.CreateConnection(harness.inventory, direct); err != nil {
		t.Fatal(err)
	}
	if jump := connectedTarget(t, harness, "lab-direct").Jump; len(jump) != 0 {
		t.Fatalf("jump = %+v, want none", jump)
	}
}

func TestANewConnectionWithABlankPortUsesTheGroupsDefaultPort(t *testing.T) {
	const parentPort, childPort = "2202", "2222"
	withDefaultPort := func(group, port string) GroupMetadata {
		return GroupMetadata{Name: group, Settings: []Setting{{Keyword: "port", Values: []string{port}}}}
	}
	for _, test := range []struct {
		name     string
		groups   []GroupMetadata
		group    string
		port     *int
		wantLine string
		wantPort string
	}{
		{
			name: "the group has a default port", group: "home-lab/others", wantPort: childPort,
			groups: []GroupMetadata{withDefaultPort("home-lab", parentPort), withDefaultPort("home-lab/others", childPort)},
		},
		{
			name: "only the parent group has a default port", group: "home-lab/others", wantPort: parentPort,
			groups: []GroupMetadata{withDefaultPort("home-lab", parentPort), {Name: "home-lab/others"}},
		},
		{
			name: "port 22 is typed over the default port", group: "home-lab/others", port: pointerTo(22),
			groups:   []GroupMetadata{{Name: "home-lab"}, withDefaultPort("home-lab/others", childPort)},
			wantLine: "\tPort 22\n", wantPort: "22",
		},
		{
			name:     "another group has a default port",
			group:    "home-lab/others",
			groups:   []GroupMetadata{{Name: "home-lab"}, {Name: "home-lab/others"}, withDefaultPort("home-lab/other", childPort)},
			wantLine: "\tPort 22\n", wantPort: "22",
		},
		{
			name: "the connection is in no group", group: "",
			groups:   []GroupMetadata{withDefaultPort("home-lab", parentPort), {Name: "home-lab/others"}},
			wantLine: "\tPort 22\n", wantPort: "22",
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			harness := newConnectionCreateHarness(t)
			if _, err := harness.service.Save(EditRequest{Kind: EditGroups, Groups: test.groups}); err != nil {
				t.Fatal(err)
			}
			request := askOnConnectRequest()
			request.Group, request.Port = test.group, test.port
			created, err := harness.service.CreateConnection(harness.inventory, request)
			if err != nil {
				t.Fatal(err)
			}
			contents := readFile(t, harness.workspace, created.Identity.Path)
			block := contents[strings.Index(contents, "Host lab-node\n"):]
			if want := "\tUser deploy\n" + test.wantLine; !strings.HasSuffix(block, want) {
				t.Errorf("Host block = %q, want it to end with %q", block, want)
			}
			if port := connectedTarget(t, harness, "lab-node").Port; port != test.wantPort {
				t.Errorf("connects to port %s, want %s", port, test.wantPort)
			}
		})
	}
}

func TestAPasswordSavedWithABlankPortIsBoundToTheGroupsDefaultPort(t *testing.T) {
	harness := newConnectionCreateHarness(t)
	groups := []GroupMetadata{{Name: "home-lab/others", Settings: []Setting{{Keyword: "Port", Values: []string{"2222"}}}}}
	if _, err := harness.service.Save(EditRequest{Kind: EditGroups, Groups: groups}); err != nil {
		t.Fatal(err)
	}
	request := askOnConnectRequest()
	request.Group = "home-lab/others"
	request.Authentication = CreateAuthentication{Kind: CreateAuthenticationDedicatedPassword, Password: "connection-only"}
	if _, err := harness.service.CreateConnection(harness.inventory, request); err != nil {
		t.Fatal(err)
	}
	target := connectedTarget(t, harness, "lab-node")
	if target.Port != "2222" {
		t.Fatalf("connects to port %s, want the group's 2222", target.Port)
	}
	if password := harness.secrets.BoundFor(secret.KindPassword, "lab-node", target.AuthenticationBinding()); password != "connection-only" {
		t.Fatal("the saved password is not used for the group's port")
	}
}
