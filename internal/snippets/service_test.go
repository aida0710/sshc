package snippets

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"sshc/internal/testwait"
)

type memoryRepository struct {
	mutex   sync.Mutex
	library Library
	err     error
}

func (r *memoryRepository) Load() (Library, error) {
	r.mutex.Lock()
	defer r.mutex.Unlock()
	return cloneLibrary(r.library), r.err
}

func (r *memoryRepository) Save(library Library) error {
	r.mutex.Lock()
	defer r.mutex.Unlock()
	if r.err != nil {
		return r.err
	}
	r.library = cloneLibrary(library)
	return nil
}

func (r *memoryRepository) Mutate(mutation func(*Library) error) error {
	r.mutex.Lock()
	defer r.mutex.Unlock()
	if r.err != nil {
		return r.err
	}
	library := cloneLibrary(r.library)
	if err := mutation(&library); err != nil {
		return err
	}
	r.library = cloneLibrary(library)
	return nil
}

func testService(repository Repository, run func(context.Context, string, string) (CommandOutput, error)) *Service {
	return NewService(Options{
		Repository: repository,
		Resolve: func(alias string) (Resolution, error) {
			if alias == "missing" {
				return Resolution{}, errors.New("not found")
			}
			resolution := Resolution{
				Target:  Target{Alias: alias, HostName: alias + ".example", User: "aida", Port: "22"},
				Binding: "destination-of-" + alias,
			}
			if run != nil {
				resolution.Run = func(ctx context.Context, command string) (CommandOutput, error) {
					return run(ctx, alias, command)
				}
			}
			return resolution, nil
		},
		Now:    func() time.Time { return time.Date(2026, 8, 24, 8, 0, 0, 0, time.UTC) },
		Random: strings.NewReader(strings.Repeat("abcdefghijklmnopqrstuvwxyz0123456789", 20)),
	})
}

func createSnippet(t *testing.T, service *Service, draft Draft) Snippet {
	t.Helper()
	snippet, err := service.Create(draft)
	if err != nil {
		t.Fatal(err)
	}
	return snippet
}

func TestCRUDPreservesIdentityAndRemovesStartupBindings(t *testing.T) {
	repository := &memoryRepository{}
	service := testService(repository, nil)
	created := createSnippet(t, service, Draft{Name: "Uptime", Command: "uptime"})
	if created.ID != "6162636465666768696a6b6c6d6e6f70" || created.CreatedAt.IsZero() || created.UpdatedAt != created.CreatedAt {
		t.Fatalf("created = %#v", created)
	}
	if err := service.SetStartup("bastion", created.ID, nil); err != nil {
		t.Fatal(err)
	}
	updated, err := service.Update(created.ID, Draft{Name: "Disk", Command: "df -h"})
	if err != nil {
		t.Fatal(err)
	}
	if updated.ID != created.ID || updated.CreatedAt != created.CreatedAt || updated.Command != "df -h" {
		t.Fatalf("updated = %#v", updated)
	}
	listed, err := service.List()
	if err != nil || len(listed) != 1 || listed[0].Name != "Disk" {
		t.Fatalf("List = %#v, %v", listed, err)
	}
	if err := service.Delete(created.ID); err != nil {
		t.Fatal(err)
	}
	startup, err := service.Startup()
	if err != nil || len(startup) != 0 {
		t.Fatalf("Startup = %#v, %v", startup, err)
	}
	if err := service.Delete(created.ID); !errors.Is(err, ErrUnknownSnippet) {
		t.Fatalf("second Delete = %v", err)
	}
}

func TestGeneratedSnippetIDMayStartWithADigit(t *testing.T) {
	service := NewService(Options{
		Repository: &memoryRepository{},
		Now:        time.Now,
		Random:     strings.NewReader("0123456789abcdef"),
	})
	snippet := createSnippet(t, service, Draft{Name: "Check", Command: "uptime"})
	if snippet.ID != "30313233343536373839616263646566" || !snippetIDPattern.MatchString(snippet.ID) {
		t.Fatalf("generated id = %q", snippet.ID)
	}
}

func TestMissingRepositoryReturnsAnErrorInsteadOfPanicking(t *testing.T) {
	service := NewService(Options{})
	if _, err := service.List(); !errors.Is(err, ErrNoRepository) {
		t.Fatalf("List = %v, want ErrNoRepository", err)
	}
}

func TestExpansionIsTypedStrictAndRedactsSecrets(t *testing.T) {
	repository := &memoryRepository{}
	service := testService(repository, nil)
	defaultBool := "false"
	snippet := createSnippet(t, service, Draft{
		Name:    "Deploy",
		Command: "deploy --count={{count}} --force={{force}} --token={{token}} {{environment}}",
		Variables: []Variable{
			{Name: "count", Type: VariableInteger, Required: true},
			{Name: "force", Type: VariableBoolean, Default: &defaultBool},
			{Name: "token", Type: VariableSecret, Required: true},
			{Name: "environment", Type: VariableString, Required: true},
		},
	})
	preview, err := service.Preview(PreviewRequest{
		SnippetID: snippet.ID, Aliases: []string{"bastion", "database"},
		Inputs: map[string]string{"count": "0042", "token": "do-not-leak", "environment": "staging"},
	})
	if err != nil {
		t.Fatal(err)
	}
	want := "deploy --count=42 --force=false --token=[secret] staging"
	if len(preview.Targets) != 2 || preview.Targets[0].Command != want || strings.Contains(preview.Evidence, "do-not-leak") {
		t.Fatalf("preview = %#v", preview)
	}

	bad := []struct {
		name   string
		inputs map[string]string
		want   error
	}{
		{"missing", map[string]string{"count": "1", "environment": "staging"}, ErrMissingVariable},
		{"wrong integer", map[string]string{"count": "1.5", "token": "x", "environment": "staging"}, ErrInvalidVariable},
		{"unknown", map[string]string{"count": "1", "token": "x", "environment": "staging", "extra": "x"}, ErrUnknownVariable},
	}
	for _, test := range bad {
		t.Run(test.name, func(t *testing.T) {
			_, err := service.Preview(PreviewRequest{SnippetID: snippet.ID, Aliases: []string{"bastion"}, Inputs: test.inputs})
			if !errors.Is(err, test.want) {
				t.Fatalf("Preview = %v, want %v", err, test.want)
			}
		})
	}
}

func TestTerminalCommandExpandsWithoutResolvingOrDiallingAnAlias(t *testing.T) {
	repository := &memoryRepository{}
	service := NewService(Options{Repository: repository, Now: time.Now})
	snippet := createSnippet(t, service, Draft{
		Name: "Directory", Command: "printf '%s\\n' {{path}}",
		Variables: []Variable{{Name: "path", Type: VariableString, Required: true}},
	})
	prepared, err := service.PrepareTerminalCommand(CommandRequest{
		SnippetID: snippet.ID, Inputs: map[string]string{"path": "/srv/app"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if prepared.Command != "printf '%s\\n' /srv/app" || prepared.Display != prepared.Command || prepared.Evidence == "" {
		t.Fatalf("prepared = %#v", prepared)
	}
}

func TestTerminalCommandKeepsSecretOutOfDisplayAndEvidence(t *testing.T) {
	service := testService(&memoryRepository{}, nil)
	snippet := createSnippet(t, service, Draft{
		Name: "Secret", Command: "deploy --token={{token}}",
		Variables: []Variable{{Name: "token", Type: VariableSecret, Required: true}},
	})
	prepared, err := service.PrepareTerminalCommand(CommandRequest{
		SnippetID: snippet.ID, Inputs: map[string]string{"token": "top-secret"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if prepared.Command != "deploy --token=top-secret" || !strings.Contains(prepared.Display, "[secret]") {
		t.Fatalf("PrepareTerminalCommand = %#v", prepared)
	}
	if strings.Contains(prepared.Display+prepared.Evidence, "top-secret") {
		t.Fatal("secret escaped in redacted terminal command metadata")
	}
	second, err := service.PrepareTerminalCommand(CommandRequest{
		SnippetID: snippet.ID, Inputs: map[string]string{"token": "another-secret"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if second.Evidence != prepared.Evidence {
		t.Fatal("public evidence reveals which secret value was expanded")
	}
	if second.ActionEvidence == prepared.ActionEvidence {
		t.Fatal("server action evidence is not bound to the actual secret value")
	}
}

func TestMalformedAndUnusedPlaceholdersAreRejectedAtCreate(t *testing.T) {
	for _, draft := range []Draft{
		{Name: "Malformed", Command: "echo {{name", Variables: []Variable{{Name: "name", Type: VariableString}}},
		{Name: "Unknown", Command: "echo {{other}}", Variables: []Variable{{Name: "name", Type: VariableString}}},
		{Name: "Unused", Command: "echo ok", Variables: []Variable{{Name: "name", Type: VariableString}}},
	} {
		service := testService(&memoryRepository{}, nil)
		if _, err := service.Create(draft); err == nil {
			t.Fatalf("Create(%q) succeeded", draft.Name)
		}
	}
}

func TestStartupStoresEncryptedSecretInputsAndAnEditCannotBreakAnAssignment(t *testing.T) {
	service := testService(&memoryRepository{}, nil)
	secret := createSnippet(t, service, Draft{
		Name: "Secret", Command: "echo {{token}}",
		Variables: []Variable{{Name: "token", Type: VariableSecret, Required: true}},
	})
	if err := service.SetStartup("bastion", secret.ID, map[string]string{"token": "hidden"}); err != nil {
		t.Fatalf("SetStartup(secret) = %v", err)
	}
	preparedStartup, err := service.PrepareStartup("bastion")
	if err != nil || len(preparedStartup.Steps) != 1 || preparedStartup.Steps[0] != (PreparedStep{Send: "echo hidden", Enter: true}) ||
		len(preparedStartup.Secrets) != 1 || preparedStartup.Secrets[0] != "hidden" {
		t.Fatalf("PrepareStartup = %#v, %v", preparedStartup, err)
	}
	bindings, err := service.Startup()
	if err != nil || len(bindings) != 1 || bindings[0].Stale {
		t.Fatalf("Startup = %#v, %v", bindings, err)
	}

	plain := createSnippet(t, service, Draft{Name: "Plain", Command: "echo ok"})
	if err := service.SetStartup("bastion", plain.ID, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := service.Update(plain.ID, Draft{
		Name: "Now requires input", Command: "echo {{name}}",
		Variables: []Variable{{Name: "name", Type: VariableString, Required: true}},
	}); !errors.Is(err, ErrMissingVariable) {
		t.Fatalf("Update = %v, want ErrMissingVariable", err)
	} else if refusal := refusalOf(t, err); refusal.StartupAlias != "bastion" || refusal.Variable != "name" {
		t.Fatalf("Update = %#v, want the assignment of bastion and the variable name", refusal)
	}
	prepared, err := service.PrepareStartup("bastion")
	if err != nil || prepared.Steps[0].Send != "echo ok" {
		t.Fatalf("PrepareStartup after the refused update = %#v, %v", prepared, err)
	}
}

func TestAStaleStartupBindingCanBeClearedWithoutResolvingTheHost(t *testing.T) {
	repository := &memoryRepository{}
	service := testService(repository, nil)
	snippet := createSnippet(t, service, Draft{Name: "Check", Command: "uptime"})
	if err := service.SetStartup("bastion", snippet.ID, nil); err != nil {
		t.Fatal(err)
	}
	service.resolve = func(string) (Resolution, error) { return Resolution{}, errors.New("host was deleted") }
	if err := service.SetStartup("bastion", "", nil); err != nil {
		t.Fatalf("clear startup = %v", err)
	}
}

func TestPreviewEvidenceDetectsSnippetAndTargetChanges(t *testing.T) {
	repository := &memoryRepository{}
	var hostname atomic.Value
	hostname.Store("before.example")
	service := NewService(Options{
		Repository: repository,
		Resolve: func(alias string) (Resolution, error) {
			return Resolution{
				Target: Target{Alias: alias, HostName: hostname.Load().(string), User: "aida", Port: "22"},
				Run:    func(context.Context, string) (CommandOutput, error) { return CommandOutput{}, nil },
			}, nil
		},
		Now:    time.Now,
		Random: strings.NewReader(strings.Repeat("a", 256)),
	})
	snippet := createSnippet(t, service, Draft{Name: "Check", Command: "uptime"})
	preview, err := service.Preview(PreviewRequest{SnippetID: snippet.ID, Aliases: []string{"bastion"}})
	if err != nil {
		t.Fatal(err)
	}
	hostname.Store("after.example")
	_, err = service.Start(context.Background(), ExecuteRequest{
		PreviewRequest: PreviewRequest{SnippetID: snippet.ID, Aliases: []string{"bastion"}},
		Evidence:       preview.Evidence,
	})
	if !errors.Is(err, ErrPreviewChanged) {
		t.Fatalf("Start = %v, want ErrPreviewChanged", err)
	}
}

func TestPreviewEvidenceDetectsProxyCommandRouteChanges(t *testing.T) {
	repository := &memoryRepository{}
	var proxyCommand atomic.Value
	proxyCommand.Store("proxy-before --stdio")
	service := NewService(Options{
		Repository: repository,
		Resolve: func(alias string) (Resolution, error) {
			return Resolution{
				Target: Target{
					Alias: alias, HostName: "unchanged.example", User: "aida", Port: "22",
					Route: []RouteHop{{
						Alias: alias, HostName: "unchanged.example", User: "aida", Port: "22",
						ProxyCommand: proxyCommand.Load().(string), StrictHostKey: "yes",
						Authentication: []string{"publickey"},
					}},
				},
				Run: func(context.Context, string) (CommandOutput, error) { return CommandOutput{}, nil },
			}, nil
		},
		Now: time.Now, Random: strings.NewReader(strings.Repeat("r", 256)),
	})
	snippet := createSnippet(t, service, Draft{Name: "Check", Command: "uptime"})
	request := PreviewRequest{SnippetID: snippet.ID, Aliases: []string{"bastion"}}
	preview, err := service.Preview(request)
	if err != nil {
		t.Fatal(err)
	}
	if got := preview.Targets[0].Target.Route[0].ProxyCommand; got != "proxy-before --stdio" {
		t.Fatalf("preview ProxyCommand = %q", got)
	}
	proxyCommand.Store("proxy-after --stdio")
	if _, err := service.Start(context.Background(), ExecuteRequest{PreviewRequest: request, Evidence: preview.Evidence}); !errors.Is(err, ErrPreviewChanged) {
		t.Fatalf("Start after ProxyCommand change = %v, want ErrPreviewChanged", err)
	}
}

func TestAdHocCommandPreviewAndExecution(t *testing.T) {
	service := testService(&memoryRepository{}, func(ctx context.Context, alias, command string) (CommandOutput, error) {
		return CommandOutput{Stdout: []byte(alias + ":" + command)}, nil
	})
	request := PreviewRequest{
		Command: "uname -a",
		Targets: []RequestedTarget{{TargetID: "pane-a", Alias: "bastion"}},
	}
	preview, err := service.Preview(request)
	if err != nil {
		t.Fatal(err)
	}
	if preview.SnippetID != "" || len(preview.Targets) != 1 || preview.Targets[0].TargetID != "pane-a" || preview.Targets[0].Command != "uname -a" {
		t.Fatalf("preview = %#v", preview)
	}
	if preview.ActionTarget() == "" {
		t.Fatal("ad-hoc preview action target is empty")
	}
	job, err := service.Start(context.Background(), ExecuteRequest{PreviewRequest: request, Evidence: preview.Evidence})
	if err != nil {
		t.Fatal(err)
	}
	finished := waitForJob(t, service, job.ID)
	result := finished.Results[0]
	if result.TargetID != "pane-a" || result.Alias != "bastion" || result.Stdout != "bastion:uname -a" {
		t.Fatalf("result = %#v", result)
	}
}

func TestAdHocCommandEvidenceRejectsChangedCommand(t *testing.T) {
	service := testService(&memoryRepository{}, func(context.Context, string, string) (CommandOutput, error) {
		return CommandOutput{}, nil
	})
	request := PreviewRequest{Command: "uptime", Targets: []RequestedTarget{{TargetID: "pane-a", Alias: "bastion"}}}
	preview, err := service.Preview(request)
	if err != nil {
		t.Fatal(err)
	}
	request.Command = "reboot"
	_, err = service.Start(context.Background(), ExecuteRequest{PreviewRequest: request, Evidence: preview.Evidence})
	if !errors.Is(err, ErrPreviewChanged) {
		t.Fatalf("Start = %v, want ErrPreviewChanged", err)
	}
}

func TestAdHocCommandDoesNotInterpretSnippetPlaceholders(t *testing.T) {
	service := testService(&memoryRepository{}, nil)
	command := `printf '%s\n' '{{raw-shell-text}}'`
	preview, err := service.Preview(PreviewRequest{
		Command: command,
		Targets: []RequestedTarget{{TargetID: "pane-a", Alias: "bastion"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if preview.Targets[0].Command != command {
		t.Fatalf("command = %q", preview.Targets[0].Command)
	}
}

func TestDuplicateAliasIsAllowedWithDistinctTargetIDs(t *testing.T) {
	service := testService(&memoryRepository{}, func(context.Context, string, string) (CommandOutput, error) {
		return CommandOutput{}, nil
	})
	request := PreviewRequest{
		Command: "uptime",
		Targets: []RequestedTarget{
			{TargetID: "pane-a", Alias: "bastion"},
			{TargetID: "pane-b", Alias: "bastion"},
		},
	}
	preview, err := service.Preview(request)
	if err != nil {
		t.Fatal(err)
	}
	job, err := service.Start(context.Background(), ExecuteRequest{PreviewRequest: request, Evidence: preview.Evidence})
	if err != nil {
		t.Fatal(err)
	}
	if job.Results[0].TargetID != "pane-a" || job.Results[1].TargetID != "pane-b" {
		t.Fatalf("job = %#v", job)
	}
}

func TestExecutionRequestRejectsAmbiguousSourcesAndTargets(t *testing.T) {
	service := testService(&memoryRepository{}, nil)
	snippet := createSnippet(t, service, Draft{Name: "Check", Command: "uptime"})
	tests := []PreviewRequest{
		{SnippetID: snippet.ID, Command: "uptime", Aliases: []string{"bastion"}},
		{Aliases: []string{"bastion"}},
		{Command: "uptime", Aliases: []string{"bastion"}, Targets: []RequestedTarget{{TargetID: "pane-a", Alias: "bastion"}}},
		{Command: "uptime", Targets: []RequestedTarget{{TargetID: "pane-a", Alias: "bastion"}, {TargetID: "pane-a", Alias: "database"}}},
	}
	for _, request := range tests {
		if _, err := service.Preview(request); !errors.Is(err, ErrInvalidTarget) && !errors.Is(err, ErrInvalidSnippet) {
			t.Fatalf("Preview(%#v) = %v", request, err)
		}
	}
}

// concurrentRunsLimit は、一斉に送るジョブが、許した数のコマンドを同時に走らせるまで待つ上限である。
// 偽のコマンドはすぐ始まるので、混んだ CI でも足りる長さを取る。
const concurrentRunsLimit = time.Second

func TestMultiExecutionIsBoundedAndKeepsHostResults(t *testing.T) {
	var active atomic.Int32
	var maximum atomic.Int32
	release := make(chan struct{})
	run := func(ctx context.Context, alias, command string) (CommandOutput, error) {
		current := active.Add(1)
		for {
			old := maximum.Load()
			if current <= old || maximum.CompareAndSwap(old, current) {
				break
			}
		}
		defer active.Add(-1)
		select {
		case <-ctx.Done():
			return CommandOutput{}, ctx.Err()
		case <-release:
		}
		if alias == "host-3" {
			return CommandOutput{ExitCode: 7, Stderr: []byte("failed")}, nil
		}
		return CommandOutput{Stdout: []byte(alias + ":ok")}, nil
	}
	service := testService(&memoryRepository{}, run)
	snippet := createSnippet(t, service, Draft{Name: "Check", Command: "uptime"})
	request := PreviewRequest{SnippetID: snippet.ID, Aliases: []string{"host-1", "host-2", "host-3", "host-4"}}
	preview, err := service.Preview(request)
	if err != nil {
		t.Fatal(err)
	}
	job, err := service.Start(context.Background(), ExecuteRequest{PreviewRequest: request, Evidence: preview.Evidence, Concurrency: 2})
	if err != nil {
		t.Fatal(err)
	}
	// 同時に走る数が上限に届くのを待ってから放す。届かなくても、下の検査が最大の数を報告する。
	testwait.ReachedWithin(concurrentRunsLimit, func() bool { return maximum.Load() >= 2 })
	close(release)
	finished := waitForJob(t, service, job.ID)
	if maximum.Load() != 2 || finished.Status != JobCompleted || len(finished.Results) != 4 {
		t.Fatalf("max=%d job=%#v", maximum.Load(), finished)
	}
	for index, result := range finished.Results {
		wantAlias := request.Aliases[index]
		if result.Alias != wantAlias {
			t.Fatalf("result[%d] = %#v", index, result)
		}
		if wantAlias == "host-3" && (result.Status != TargetFailed || result.ExitCode != 7) {
			t.Fatalf("failed host = %#v", result)
		}
	}
}

func TestCancelStopsDispatchAndMarksEveryTarget(t *testing.T) {
	started := make(chan string, MaxTargets)
	service := testService(&memoryRepository{}, func(ctx context.Context, alias, command string) (CommandOutput, error) {
		started <- alias
		<-ctx.Done()
		return CommandOutput{}, ctx.Err()
	})
	snippet := createSnippet(t, service, Draft{Name: "Check", Command: "uptime"})
	request := PreviewRequest{SnippetID: snippet.ID, Aliases: []string{"host-1", "host-2", "host-3", "host-4", "host-5"}}
	preview, err := service.Preview(request)
	if err != nil {
		t.Fatal(err)
	}
	job, err := service.Start(context.Background(), ExecuteRequest{PreviewRequest: request, Evidence: preview.Evidence, Concurrency: 2})
	if err != nil {
		t.Fatal(err)
	}
	<-started
	<-started
	if err := service.Cancel(job.ID); err != nil {
		t.Fatal(err)
	}
	finished := waitForJob(t, service, job.ID)
	if finished.Status != JobCancelled {
		t.Fatalf("status = %s", finished.Status)
	}
	for _, result := range finished.Results {
		if result.Status != TargetCancelled || result.Problem != "cancelled" {
			t.Fatalf("result = %#v", result)
		}
	}
	if count := len(started); count != 0 {
		t.Fatalf("%d additional targets started after cancellation", count)
	}
}

func TestATargetStoppedByATimeLimitIsReportedAsTimedOutRatherThanCancelled(t *testing.T) {
	service := testService(&memoryRepository{}, func(ctx context.Context, alias, command string) (CommandOutput, error) {
		return CommandOutput{ExitCode: 255}, fmt.Errorf("connect: %w", context.DeadlineExceeded)
	})
	snippet := createSnippet(t, service, Draft{Name: "Slow", Command: "apt-get update"})
	request := PreviewRequest{SnippetID: snippet.ID, Aliases: []string{"bastion"}}
	preview, err := service.Preview(request)
	if err != nil {
		t.Fatal(err)
	}
	job, err := service.Start(context.Background(), ExecuteRequest{PreviewRequest: request, Evidence: preview.Evidence, Concurrency: 1})
	if err != nil {
		t.Fatal(err)
	}
	result := waitForJob(t, service, job.ID).Results[0]
	if result.Status != TargetFailed || result.Problem != "timed_out" {
		t.Fatalf("result = %#v, want failed with timed_out", result)
	}
}

func TestSecretValuesAreRedactedFromRemoteOutputAndErrorsAreStable(t *testing.T) {
	service := testService(&memoryRepository{}, func(ctx context.Context, alias, command string) (CommandOutput, error) {
		if !strings.Contains(command, "top-secret") {
			t.Errorf("runner command = %q", command)
		}
		return CommandOutput{Stdout: []byte("top-secret"), Stderr: []byte("bad top-secret")}, errors.New("top-secret broke")
	})
	snippet := createSnippet(t, service, Draft{
		Name: "Secret", Command: "login {{token}}",
		Variables: []Variable{{Name: "token", Type: VariableSecret, Required: true}},
	})
	request := PreviewRequest{SnippetID: snippet.ID, Aliases: []string{"bastion"}, Inputs: map[string]string{"token": "top-secret"}}
	preview, err := service.Preview(request)
	if err != nil {
		t.Fatal(err)
	}
	job, err := service.Start(context.Background(), ExecuteRequest{PreviewRequest: request, Evidence: preview.Evidence, Concurrency: 1})
	if err != nil {
		t.Fatal(err)
	}
	finished := waitForJob(t, service, job.ID)
	result := finished.Results[0]
	if result.Stdout != "[secret]" || result.Stderr != "bad [secret]" || result.Problem != "run_failed" {
		t.Fatalf("result = %#v", result)
	}
	if strings.Contains(result.Stdout+result.Stderr+result.Problem, "top-secret") {
		t.Fatal("a secret escaped in the public result")
	}
}

// jobFinishLimit は、偽のコマンドを走らせたジョブが終わるまで待つ上限である。終わればすぐ返るので、
// 混んだ CI でも足りる長さを取る。
const jobFinishLimit = 10 * time.Second

// waitForJob は、製品の画面と同じく Job を読み直して終わるのを待つ。
func waitForJob(t *testing.T, service *Service, id string) Job {
	t.Helper()
	var job Job
	if !testwait.ReachedWithin(jobFinishLimit, func() bool {
		var err error
		job, err = service.Job(id)
		if err != nil {
			t.Fatal(err)
		}
		return job.Status != JobRunning
	}) {
		t.Fatalf("job %s did not finish", id)
	}
	return job
}

// changingDestinationService は、alias の接続先を途中で変えられる resolver を持つ。
func changingDestinationService(repository Repository, destination *string) *Service {
	return NewService(Options{
		Repository: repository,
		Resolve: func(alias string) (Resolution, error) {
			return Resolution{
				Target:  Target{Alias: alias, HostName: *destination, User: "aida", Port: "22"},
				Binding: "destination-of-" + *destination,
			}, nil
		},
		Now:    func() time.Time { return time.Date(2026, 8, 24, 8, 0, 0, 0, time.UTC) },
		Random: strings.NewReader(strings.Repeat("abcdefghijklmnopqrstuvwxyz0123456789", 20)),
	})
}

func TestAStartupSnippetIsNotSentOnceTheDestinationChanges(t *testing.T) {
	destination := "203.0.113.10"
	service := changingDestinationService(&memoryRepository{}, &destination)
	secret := createSnippet(t, service, Draft{
		Name: "Secret", Command: "echo {{token}}",
		Variables: []Variable{{Name: "token", Type: VariableSecret, Required: true}},
	})
	if err := service.SetStartup("bastion", secret.ID, map[string]string{"token": "hidden"}); err != nil {
		t.Fatal(err)
	}

	destination = "198.51.100.20"

	if prepared, err := service.PrepareStartup("bastion"); !errors.Is(err, ErrStartupDestinationChanged) {
		t.Fatalf("PrepareStartup = %#v, %v; want ErrStartupDestinationChanged", prepared, err)
	}
	assignments, err := service.Startup()
	if err != nil || len(assignments) != 1 || !assignments[0].Stale {
		t.Fatalf("Startup = %#v, %v; want the assignment reported stale", assignments, err)
	}
}

func TestReassigningAStaleStartupSnippetBindsItToTheNewDestination(t *testing.T) {
	destination := "203.0.113.10"
	service := changingDestinationService(&memoryRepository{}, &destination)
	check := createSnippet(t, service, Draft{Name: "Check", Command: "uptime"})
	if err := service.SetStartup("bastion", check.ID, nil); err != nil {
		t.Fatal(err)
	}
	destination = "198.51.100.20"

	if err := service.SetStartup("bastion", check.ID, nil); err != nil {
		t.Fatal(err)
	}
	prepared, err := service.PrepareStartup("bastion")
	if err != nil || prepared.Steps[0].Send != "uptime" {
		t.Fatalf("PrepareStartup = %#v, %v", prepared, err)
	}
}

func TestAStartupAssignmentWithoutABindingIsNotSent(t *testing.T) {
	destination := "203.0.113.10"
	repository := &memoryRepository{}
	service := changingDestinationService(repository, &destination)
	check := createSnippet(t, service, Draft{Name: "Check", Command: "uptime"})
	if err := repository.Mutate(func(library *Library) error {
		library.Startup = append(library.Startup, Startup{Alias: "bastion", SnippetID: check.ID})
		return nil
	}); err != nil {
		t.Fatal(err)
	}

	if _, err := service.PrepareStartup("bastion"); !errors.Is(err, ErrStartupDestinationChanged) {
		t.Fatalf("PrepareStartup = %v, want ErrStartupDestinationChanged", err)
	}
}

func TestCreatingASnippetInAFullLibraryIsRefusedAsALimitNotACorruptDocument(t *testing.T) {
	full := Library{}
	for index := range MaxSnippets {
		full.Snippets = append(full.Snippets, Snippet{ID: "snippet-" + strconv.Itoa(index), Name: "Snippet", Command: "true"})
	}
	service := testService(&memoryRepository{library: full}, nil)

	_, err := service.Create(Draft{Name: "One more", Command: "true"})
	if !errors.Is(err, ErrTooManySnippets) || errors.Is(err, ErrInvalidDocument) {
		t.Fatalf("Create in a full library = %v, want ErrTooManySnippets", err)
	}
}

// 上限は一斉実行の対象数とは別の、起動スニペットを割り当てたホストの数である。
// 上限に達していても、すでに割り当てたホストの割り当ては変えられる。
func TestAssigningAStartupSnippetBeyondTheHostLimitIsRefusedButReassigningIsNot(t *testing.T) {
	repository := &memoryRepository{}
	service := testService(repository, nil)
	snippet := createSnippet(t, service, Draft{Name: "Attach", Command: "tmux attach"})
	for index := range MaxStartupBindings {
		if err := service.SetStartup("host-"+strconv.Itoa(index), snippet.ID, nil); err != nil {
			t.Fatalf("assignment %d: %v", index, err)
		}
	}

	err := service.SetStartup("one-more-host", snippet.ID, nil)
	if !errors.Is(err, ErrTooManyStartupBindings) || errors.Is(err, ErrInvalidDocument) {
		t.Fatalf("assignment beyond the limit = %v, want ErrTooManyStartupBindings", err)
	}
	if err := service.SetStartup("host-0", snippet.ID, nil); err != nil {
		t.Fatalf("reassigning an assigned host at the limit = %v", err)
	}
}

func TestOutputHidesALongerSecretThatStartsWithAnotherSecret(t *testing.T) {
	shown, _ := publicOutput([]byte("db=hunter2 admin=hunter2-admin-9f"), []string{"hunter2", "hunter2-admin-9f"}, false)
	if shown != "db=[secret] admin=[secret]" {
		t.Fatalf("stdout = %q", shown)
	}
}

func TestOutputCutByTheCaptureLimitHidesTheHeadOfASecretAtTheEnd(t *testing.T) {
	shown, _ := publicOutput([]byte("token=top-se"), []string{"top-secret"}, true)
	if shown != "token=[secret]" {
		t.Fatalf("stdout = %q", shown)
	}
}

func TestOutputThatWasNotCutKeepsATailThatOnlyStartsLikeASecret(t *testing.T) {
	shown, _ := publicOutput([]byte("token=top-se"), []string{"top-secret"}, false)
	if shown != "token=top-se" {
		t.Fatalf("stdout = %q", shown)
	}
}

// refusalOf は、err が持つ、受け取れない理由を返す。
func refusalOf(t *testing.T, err error) Refusal {
	t.Helper()
	var refusal *Refusal
	if !errors.As(err, &refusal) {
		t.Fatalf("%v names no reason", err)
	}
	return *refusal
}

func TestARefusedValueNamesItsVariableAndTheReason(t *testing.T) {
	service := testService(&memoryRepository{}, nil)
	snippet := createSnippet(t, service, Draft{
		Name: "Tail", Command: "tail -n {{lines}} --follow={{follow}}",
		Variables: []Variable{
			{Name: "lines", Type: VariableInteger, Required: true},
			{Name: "follow", Type: VariableBoolean, Required: true},
		},
	})
	for name, test := range map[string]struct {
		inputs       map[string]string
		wantVariable string
		wantReason   RefusalReason
	}{
		"missing":      {map[string]string{"follow": "true"}, "lines", ReasonVariableMissing},
		"not integer":  {map[string]string{"lines": "1.5", "follow": "true"}, "lines", ReasonVariableNotInteger},
		"out of range": {map[string]string{"lines": "99999999999999999999", "follow": "true"}, "lines", ReasonVariableOutOfRange},
		"not boolean":  {map[string]string{"lines": "5", "follow": "yes"}, "follow", ReasonVariableNotBoolean},
		"unknown":      {map[string]string{"lines": "5", "follow": "true", "file": "app.log"}, "file", ReasonVariableUnknown},
		"too long":     {map[string]string{"lines": strings.Repeat("1", MaxVariableValueBytes+1), "follow": "true"}, "lines", ReasonVariableTooLong},
	} {
		t.Run(name, func(t *testing.T) {
			_, err := service.Preview(PreviewRequest{SnippetID: snippet.ID, Aliases: []string{"bastion"}, Inputs: test.inputs})
			if refusal := refusalOf(t, err); refusal.Variable != test.wantVariable || refusal.Reason != test.wantReason || refusal.StartupAlias != "" {
				t.Fatalf("Preview = %#v, want %s for %s", refusal, test.wantReason, test.wantVariable)
			}
		})
	}
}

func TestARefusedDraftNamesWhatIsTooLongOrMalformed(t *testing.T) {
	service := testService(&memoryRepository{}, nil)
	for name, test := range map[string]struct {
		draft      Draft
		wantReason RefusalReason
		wantLimit  int
	}{
		"description": {Draft{Name: "Uptime", Command: "uptime", Description: strings.Repeat("x", MaxDescriptionBytes+1)}, ReasonDescriptionTooLong, MaxDescriptionBytes},
		"command":     {Draft{Name: "Uptime", Command: strings.Repeat("x", MaxCommandBytes+1)}, ReasonCommandTooLong, MaxCommandBytes},
		"placeholder": {Draft{Name: "Containers", Command: "docker ps --format '{{.Names}}'"}, ReasonPlaceholderMalformed, 0},
		"variables":   {Draft{Name: "Uptime", Command: "uptime", Variables: make([]Variable, MaxVariables+1)}, ReasonTooManyVariables, MaxVariables},
	} {
		t.Run(name, func(t *testing.T) {
			_, err := service.Create(test.draft)
			if refusal := refusalOf(t, err); refusal.Reason != test.wantReason || refusal.Limit != test.wantLimit {
				t.Fatalf("Create = %#v, want %s with the limit %d", refusal, test.wantReason, test.wantLimit)
			}
		})
	}
}

// nameWithBidirectionalControl は、双方向制御文字（U+202E）のある名前である。画面では後ろの字が逆の順に並ぶ。
const nameWithBidirectionalControl = "Check\u202edisk"

func TestASnippetNamedWithABidirectionalControlIsRefused(t *testing.T) {
	service := testService(&memoryRepository{}, nil)
	_, err := service.Create(Draft{Name: nameWithBidirectionalControl, Command: "uptime"})
	var refusal *Refusal
	if !errors.As(err, &refusal) || refusal.Reason != ReasonNameBidirectionalControl || !errors.Is(err, ErrInvalidSnippet) {
		t.Errorf("a new snippet with the name: %v, want it refused for the name", err)
	}
	created, err := service.Create(Draft{Name: "Check", Command: "uptime"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := service.Update(created.ID, Draft{Name: nameWithBidirectionalControl, Command: "uptime"}); !errors.Is(err, ErrInvalidSnippet) {
		t.Errorf("a snippet renamed to the name was saved: %v", err)
	}
}

// 入口で断る前に保存した名前のスニペットは、文書を読むときに断らない。断ると、その1件のために、スニペットの一覧も、
// 文書を読むほかの保存も、すべて失敗する。
func TestASnippetNameSavedWithABidirectionalControlIsKeptUntilItIsRenamed(t *testing.T) {
	store, _ := newFileStore(t)
	library := validLibrary()
	library.Snippets[0].Name = nameWithBidirectionalControl
	if err := store.Save(library); err != nil {
		t.Fatal(err)
	}
	service := testService(store, nil)
	id := library.Snippets[0].ID

	listed, err := service.List()
	if err != nil || len(listed) != 1 || listed[0].Name != nameWithBidirectionalControl {
		t.Fatalf("List = %#v, %v, want the stored snippet", listed, err)
	}
	if _, err := service.Update(id, Draft{Name: nameWithBidirectionalControl, Command: "uptime -p"}); err != nil {
		t.Fatalf("editing the command under the stored name: %v", err)
	}
	if _, err := service.Update(id, Draft{Name: "disk\u202eCheck", Command: "uptime -p"}); !errors.Is(err, ErrInvalidSnippet) {
		t.Fatalf("the stored name was changed to another name with a control: %v", err)
	}
	if _, err := service.Update(id, Draft{Name: "Check", Command: "uptime -p"}); err != nil {
		t.Fatalf("renaming the stored name: %v", err)
	}
}
