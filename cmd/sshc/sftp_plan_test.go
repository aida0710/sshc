package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"sshc/internal/api"
	"sshc/internal/httpserver"
)

// listingEngine answers directory listings from a map and counts them.
func listingEngine(t *testing.T, listings map[string][]api.SFTPEntry, calls *atomic.Int32) *engineAPI {
	t.Helper()
	return listingEngineAtHome(t, "", listings, calls)
}

// listingEngineAtHome is listingEngine for a server that logs the user into
// home: it answers a listing of ~ with that directory, as the engine does.
func listingEngineAtHome(t *testing.T, home string, listings map[string][]api.SFTPEntry, calls *atomic.Int32) *engineAPI {
	t.Helper()
	server := engineTestServer(http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		if request.Method != http.MethodGet {
			t.Errorf("unexpected request: %s %s", request.Method, request.URL.String())
			response.WriteHeader(http.StatusNotFound)
			return
		}
		calls.Add(1)
		remotePath := request.URL.Query().Get("path")
		if remotePath == "~" && home != "" {
			remotePath = home
		}
		entries, exists := listings[remotePath]
		if !exists {
			writeTestJSON(response, http.StatusNotFound, map[string]string{"code": "sftp_not_found", "message": "not found"})
			return
		}
		writeTestJSON(response, http.StatusOK, httpserver.SFTPListing{Path: remotePath, Entries: entries})
	}))
	t.Cleanup(server.Close)
	return testSFTPEngine(server)
}

func TestPutPlanListsEachRemoteDirectoryOnceAndFollowsLocalLinks(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("symlinks need privileges on Windows")
	}
	source := t.TempDir()
	mustWrite := func(name, contents string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(source, name), []byte(contents), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.MkdirAll(filepath.Join(source, "nested"), 0o755); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"a.txt", "b.txt", "c.txt", "nested/d.txt"} {
		mustWrite(name, name)
	}
	if err := os.Symlink("a.txt", filepath.Join(source, "link-to-a")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("nested", filepath.Join(source, "link-to-nested")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("missing", filepath.Join(source, "dangling")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("..", filepath.Join(source, "nested", "up")); err != nil {
		t.Fatal(err)
	}
	var calls atomic.Int32
	engine := listingEngine(t, map[string][]api.SFTPEntry{
		"/":                {{Name: "remote", Path: "/remote", Type: "directory"}},
		"/remote":          {{Name: "existing", Path: "/remote/existing", Type: "directory"}},
		"/remote/existing": {{Name: "a.txt", Path: "/remote/existing/a.txt", Type: "file", Size: 1}},
	}, &calls)

	plan, err := buildSFTPPutPlan(t.Context(), engine, sftpInvocation{Action: sftpPut, Alias: "edge", Source: source, Destination: "/remote/existing", Recursive: true})
	if err != nil {
		t.Fatalf("buildSFTPPutPlan() = %v", err)
	}
	// One listing per remote directory touched, whatever the number of files:
	// the destination's parent, then the new root, which does not exist yet,
	// so nothing below it is asked about.
	if got := calls.Load(); got != 2 {
		t.Fatalf("listings = %d, want 2 (/remote and the missing root)", got)
	}
	var files []string
	for _, file := range plan.Files {
		files = append(files, file.Destination)
	}
	base := "/remote/existing/" + filepath.Base(source)
	want := []string{base + "/a.txt", base + "/b.txt", base + "/c.txt", base + "/link-to-a", base + "/link-to-nested/d.txt", base + "/nested/d.txt"}
	if len(files) != len(want) {
		t.Fatalf("planned files = %v, want %v", files, want)
	}
	for _, expected := range want {
		found := false
		for _, file := range files {
			found = found || file == expected
		}
		if !found {
			t.Fatalf("planned files = %v, missing %s", files, expected)
		}
	}
	// The dangling link and the two ways back up the tree are left out.
	if plan.Skipped != 3 || len(plan.SkippedPaths) != 3 || plan.SkippedPaths[0].Path != filepath.Join(source, "dangling") ||
		plan.SkippedPaths[1].Path != filepath.Join(source, "link-to-nested", "up") || plan.SkippedPaths[2].Path != filepath.Join(source, "nested", "up") {
		t.Fatalf("skipped = %+v", plan.SkippedPaths)
	}
}

func TestPutPlanNamesAMissingRemoteDirectoryForASingleFile(t *testing.T) {
	source := filepath.Join(t.TempDir(), "one.txt")
	if err := os.WriteFile(source, []byte("one"), 0o644); err != nil {
		t.Fatal(err)
	}
	var calls atomic.Int32
	engine := listingEngine(t, map[string][]api.SFTPEntry{"/": {{Name: "remote", Path: "/remote", Type: "directory"}}}, &calls)
	_, err := buildSFTPPutPlan(t.Context(), engine, sftpInvocation{Action: sftpPut, Alias: "edge", Source: source, Destination: "/remote/absent/one.txt"})
	if !errors.Is(err, errSFTPRemoteDirectoryMissing) {
		t.Fatalf("buildSFTPPutPlan() = %v, want %v", err, errSFTPRemoteDirectoryMissing)
	}
}

func TestGetPlanTransfersWhatRemoteLinksPointToAndSkipsBrokenOnes(t *testing.T) {
	destination := t.TempDir()
	var calls atomic.Int32
	engine := listingEngine(t, map[string][]api.SFTPEntry{
		"/": {{Name: "srv", Path: "/srv", Type: "directory"}},
		"/srv": {
			{Name: "notes.txt", Path: "/srv/notes.txt", Type: "file", Size: 5, ModifiedAt: time.Date(2019, 5, 6, 7, 8, 9, 0, time.UTC)},
			{Name: "notes-link", Path: "/srv/notes-link", Type: "symlink", Size: 5, ModifiedAt: time.Date(2019, 5, 6, 7, 8, 9, 0, time.UTC), LinkTarget: new("notes.txt"), TargetType: new(api.SFTPEntryTargetTypeFile)},
			{Name: "data-link", Path: "/srv/data-link", Type: "symlink", Size: 4, LinkTarget: new("data"), TargetType: new(api.SFTPEntryTargetTypeDirectory)},
			{Name: "broken", Path: "/srv/broken", Type: "symlink", Size: 7, LinkTarget: new("missing")},
			{Name: "socket", Path: "/srv/socket", Type: "other", Size: 0},
		},
		"/srv/data-link": {{Name: "inside.txt", Path: "/srv/data-link/inside.txt", Type: "file", Size: 6}},
	}, &calls)

	plan, err := buildSFTPGetPlan(t.Context(), engine, sftpInvocation{Action: sftpGet, Alias: "edge", Source: "/srv", Destination: destination, Recursive: true})
	if err != nil {
		t.Fatalf("buildSFTPGetPlan() = %v", err)
	}
	var files []string
	for _, file := range plan.Files {
		files = append(files, file.Source)
		if file.Source == "/srv/notes-link" && file.ModifiedUnix != 1557126489000 {
			t.Fatalf("link modified = %d, want the file's time", file.ModifiedUnix)
		}
	}
	if len(files) != 3 || files[0] != "/srv/data-link/inside.txt" || files[1] != "/srv/notes-link" || files[2] != "/srv/notes.txt" {
		t.Fatalf("planned files = %v", files)
	}
	if plan.Skipped != 2 || len(plan.SkippedPaths) != 2 || plan.SkippedPaths[0].Path != "/srv/broken" || plan.SkippedPaths[1].Path != "/srv/socket" {
		t.Fatalf("skipped = %+v", plan.SkippedPaths)
	}
}

func TestGetPlanCountsAQuotedTildeFromTheRemoteHomeAndExpandsTheLocalOne(t *testing.T) {
	localHome := t.TempDir()
	t.Setenv("HOME", localHome)
	t.Setenv("USERPROFILE", localHome)
	var calls atomic.Int32
	engine := listingEngineAtHome(t, "/home/edge", map[string][]api.SFTPEntry{
		"/home/edge":      {{Name: "logs", Path: "/home/edge/logs", Type: "directory"}},
		"/home/edge/logs": {{Name: "a.log", Path: "/home/edge/logs/a.log", Type: "file", Size: 5}},
	}, &calls)

	plan, err := buildSFTPGetPlan(t.Context(), engine, sftpInvocation{Action: sftpGet, Alias: "edge", Source: "~/logs/a.log", Destination: "~/dl.log"})
	if err != nil {
		t.Fatalf("buildSFTPGetPlan() = %v", err)
	}
	if plan.Source != "/home/edge/logs/a.log" || plan.Destination != filepath.Join(localHome, "dl.log") {
		t.Fatalf("plan source %q, destination %q", plan.Source, plan.Destination)
	}
}

func TestPutPlanCountsAQuotedTildeDestinationFromTheRemoteHome(t *testing.T) {
	source := filepath.Join(t.TempDir(), "one.txt")
	if err := os.WriteFile(source, []byte("one"), 0o644); err != nil {
		t.Fatal(err)
	}
	var calls atomic.Int32
	engine := listingEngineAtHome(t, "/home/edge", map[string][]api.SFTPEntry{
		"/":                 {{Name: "home", Path: "/home", Type: "directory"}},
		"/home":             {{Name: "edge", Path: "/home/edge", Type: "directory"}},
		"/home/edge":        {{Name: "upload", Path: "/home/edge/upload", Type: "directory"}},
		"/home/edge/upload": {},
	}, &calls)

	plan, err := buildSFTPPutPlan(t.Context(), engine, sftpInvocation{Action: sftpPut, Alias: "edge", Source: source, Destination: "~/upload/one.txt"})
	if err != nil {
		t.Fatalf("buildSFTPPutPlan() = %v", err)
	}
	if plan.Destination != "/home/edge/upload/one.txt" {
		t.Fatalf("plan destination = %q", plan.Destination)
	}
}

func TestSFTPPlansRefuseAnotherUsersTildeWithoutAskingTheEngine(t *testing.T) {
	var calls atomic.Int32
	engine := listingEngineAtHome(t, "/home/edge", map[string][]api.SFTPEntry{}, &calls)
	_, err := buildSFTPGetPlan(t.Context(), engine, sftpInvocation{Action: sftpGet, Alias: "edge", Source: "~deploy/a.log", Destination: t.TempDir()})
	if !errors.Is(err, errSFTPRemotePath) || calls.Load() != 0 {
		t.Fatalf("buildSFTPGetPlan(~deploy) = %v after %d requests, want errSFTPRemotePath before any", err, calls.Load())
	}
}

func TestGetPlanRefusesARootNameFromTheServerThatPointsOutsideAnExistingFolder(t *testing.T) {
	unsafeName := `..\..\AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Startup`
	home := "/" + unsafeName
	tests := []struct {
		name      string
		source    string
		recursive bool
		listings  map[string][]api.SFTPEntry
	}{
		{
			name:      "folder",
			source:    "~",
			recursive: true,
			listings: map[string][]api.SFTPEntry{
				"/":  {{Name: unsafeName, Path: home, Type: api.Directory}},
				home: {{Name: "payload.cmd", Path: home + "/payload.cmd", Type: api.File, Size: 4}},
			},
		},
		{
			name:   "single file",
			source: "/files/report.txt",
			listings: map[string][]api.SFTPEntry{
				"/files": {{Name: unsafeName, Path: "/files/report.txt", Type: api.File, Size: 4}},
			},
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			var calls atomic.Int32
			engine := listingEngineAtHome(t, home, test.listings, &calls)
			_, err := buildSFTPGetPlan(t.Context(), engine, sftpInvocation{
				Action: sftpGet, Alias: "evil", Source: test.source, Destination: t.TempDir(), Recursive: test.recursive,
			})
			if !errors.Is(err, errSFTPLocalName) {
				t.Fatalf("plan error = %v, want %v", err, errSFTPLocalName)
			}
		})
	}
}

func TestGetPlanPutsTheRemoteRootStraightIntoAnExistingFolder(t *testing.T) {
	var calls atomic.Int32
	engine := listingEngine(t, map[string][]api.SFTPEntry{
		"/": {{Name: "a.txt", Path: "/a.txt", Type: api.File, Size: 1}},
	}, &calls)
	destination := t.TempDir()
	plan, err := buildSFTPGetPlan(t.Context(), engine, sftpInvocation{
		Action: sftpGet, Alias: "work", Source: "/", Destination: destination, Recursive: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if plan.Destination != destination {
		t.Fatalf("plan.Destination = %q, want %q", plan.Destination, destination)
	}
}

// takenNameEngine は、フォルダの作成をどれも sftp_exists で断る接続先のエンジンである。folders に載せた
// パスだけが、フォルダとして開ける。
func takenNameEngine(t *testing.T, folders map[string][]api.SFTPEntry) *engineAPI {
	t.Helper()
	folders["/"] = []api.SFTPEntry{{Name: "srv", Path: "/srv", Type: api.Directory}}
	server := engineTestServer(http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		if request.Method == http.MethodPost {
			writeTestJSON(response, http.StatusConflict, map[string]string{"code": "sftp_exists", "message": "exists"})
			return
		}
		remotePath := request.URL.Query().Get("path")
		entries, isFolder := folders[remotePath]
		if !isFolder {
			writeTestJSON(response, http.StatusUnprocessableEntity, map[string]string{"code": "sftp_wrong_type", "message": "not a folder"})
			return
		}
		writeTestJSON(response, http.StatusOK, httpserver.SFTPListing{Path: remotePath, Entries: entries})
	}))
	t.Cleanup(server.Close)
	return testSFTPEngine(server)
}

func TestPutUsesAFolderThatExistsUnderANameTheListingDidNotShow(t *testing.T) {
	// 大文字と小文字を区別しない接続先では、一覧の「docs」が「/srv/Docs」としても開ける。
	engine := takenNameEngine(t, map[string][]api.SFTPEntry{
		"/srv":      {{Name: "docs", Path: "/srv/docs", Type: api.Directory}},
		"/srv/Docs": {},
	})
	if err := sftpEnsureRemoteDirectory(t.Context(), engine, "pelican", "/srv/Docs"); err != nil {
		t.Fatalf("sftpEnsureRemoteDirectory() = %v, want the existing folder to be used", err)
	}
}

func TestPutReportsATakenNameThatIsNotAFolder(t *testing.T) {
	engine := takenNameEngine(t, map[string][]api.SFTPEntry{
		"/srv": {{Name: "docs", Path: "/srv/docs", Type: api.File}},
	})
	err := sftpEnsureRemoteDirectory(t.Context(), engine, "pelican", "/srv/Docs")
	if !sftpIsExists(err) {
		t.Fatalf("sftpEnsureRemoteDirectory() = %v, want sftp_exists", err)
	}
}

// folderEngine は、フォルダの一覧と作成に答える接続先のエンジンである。unlisted に載せたフォルダは
// あるが、その一覧は権限が無いと断る。created は、作ったフォルダを作った順に返す。
func folderEngine(t *testing.T, folders map[string][]api.SFTPEntry, unlisted ...string) (engine *engineAPI, created func() []string) {
	t.Helper()
	var mutex sync.Mutex
	var made []string
	server := engineTestServer(http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		mutex.Lock()
		defer mutex.Unlock()
		if request.Method == http.MethodPost {
			var folder struct {
				Path string `json:"path"`
			}
			if err := json.NewDecoder(request.Body).Decode(&folder); err != nil {
				t.Error(err)
			}
			entry := api.SFTPEntry{Name: path.Base(folder.Path), Path: folder.Path, Type: api.Directory}
			parent := path.Dir(folder.Path)
			folders[parent], folders[folder.Path] = append(folders[parent], entry), nil
			made = append(made, folder.Path)
			writeTestJSON(response, http.StatusCreated, entry)
			return
		}
		remotePath := request.URL.Query().Get("path")
		if remotePath == "~" {
			remotePath = "/home/edge"
		}
		entries, exists := folders[remotePath]
		switch {
		case slices.Contains(unlisted, remotePath):
			writeTestJSON(response, http.StatusForbidden, map[string]string{"code": "sftp_permission_denied", "message": "denied"})
		case !exists:
			writeTestJSON(response, http.StatusNotFound, map[string]string{"code": "sftp_not_found", "message": "not found"})
		default:
			writeTestJSON(response, http.StatusOK, httpserver.SFTPListing{Path: remotePath, Entries: entries})
		}
	}))
	t.Cleanup(server.Close)
	return testSFTPEngine(server), func() []string {
		mutex.Lock()
		defer mutex.Unlock()
		return slices.Clone(made)
	}
}

func TestPutCreatesFoldersInsideALinkedRemoteFolder(t *testing.T) {
	engine, created := folderEngine(t, map[string][]api.SFTPEntry{
		"/":     {{Name: "data", Path: "/data", Type: api.Symlink, LinkTarget: new("/mnt/disk"), TargetType: new(api.SFTPEntryTargetTypeDirectory)}},
		"/data": {},
	})
	if err := sftpEnsureRemoteDirectory(t.Context(), engine, "pelican", "/data/new/site"); err != nil {
		t.Fatalf("sftpEnsureRemoteDirectory() = %v, want the link to be used as the folder it points to", err)
	}
	if got, want := created(), []string{"/data/new", "/data/new/site"}; !slices.Equal(got, want) {
		t.Fatalf("created folders = %v, want %v", got, want)
	}
}

func TestPutRefusesARemoteLinkThatDoesNotPointToAFolder(t *testing.T) {
	for name, target := range map[string]*api.SFTPEntryTargetType{
		"a file": new(api.SFTPEntryTargetTypeFile), "nothing": nil,
	} {
		t.Run(name, func(t *testing.T) {
			engine, _ := folderEngine(t, map[string][]api.SFTPEntry{
				"/": {{Name: "data", Path: "/data", Type: api.Symlink, LinkTarget: new("elsewhere"), TargetType: target}},
			})
			if err := sftpEnsureRemoteDirectory(t.Context(), engine, "pelican", "/data"); !errors.Is(err, errSFTPTypeMismatch) {
				t.Fatalf("sftpEnsureRemoteDirectory() = %v, want %v", err, errSFTPTypeMismatch)
			}
		})
	}
}

// unlistedHome は、ほかのユーザーの名前を見せないよう、/home の一覧を断るサーバーである。
func unlistedHome(t *testing.T) (*engineAPI, func() []string) {
	t.Helper()
	return folderEngine(t, map[string][]api.SFTPEntry{
		"/":     {{Name: "home", Path: "/home", Type: api.Directory}},
		"/home": nil,
		"/home/edge": {
			{Name: "notes.txt", Path: "/home/edge/notes.txt", Type: api.File, Size: 5},
		},
	}, "/home")
}

func TestPutWorksInAHomeWhoseParentCannotBeListed(t *testing.T) {
	source := filepath.Join(t.TempDir(), "site")
	if err := os.Mkdir(source, 0o755); err != nil {
		t.Fatal(err)
	}
	page := filepath.Join(source, "index.html")
	if err := os.WriteFile(page, []byte("page"), 0o644); err != nil {
		t.Fatal(err)
	}
	for name, test := range map[string]struct {
		called   sftpInvocation
		wantFile string
	}{
		"a file into the home":            {sftpInvocation{Source: page, Destination: "~"}, "/home/edge/index.html"},
		"a file under a new name":         {sftpInvocation{Source: page, Destination: "~/new.html"}, "/home/edge/new.html"},
		"a folder into the home":          {sftpInvocation{Source: source, Destination: "~", Recursive: true}, "/home/edge/site/index.html"},
		"a folder under a new name":       {sftpInvocation{Source: source, Destination: "~/project", Recursive: true}, "/home/edge/project/index.html"},
		"a folder two levels below ~/new": {sftpInvocation{Source: source, Destination: "~/new/site", Recursive: true}, "/home/edge/new/site/index.html"},
	} {
		t.Run(name, func(t *testing.T) {
			engine, created := unlistedHome(t)
			test.called.Action, test.called.Alias = sftpPut, "pelican"
			plan, err := buildSFTPPutPlan(t.Context(), engine, test.called)
			if err != nil {
				t.Fatalf("buildSFTPPutPlan() = %v", err)
			}
			if len(plan.Files) != 1 || plan.Files[0].Destination != test.wantFile {
				t.Fatalf("planned files = %+v, want %s", plan.Files, test.wantFile)
			}
			for _, directory := range plan.Directories {
				if err := sftpEnsureRemoteDirectory(t.Context(), engine, "pelican", directory); err != nil {
					t.Fatalf("sftpEnsureRemoteDirectory(%s) = %v", directory, err)
				}
			}
			if folder := path.Dir(test.wantFile); folder != "/home/edge" && !slices.Contains(created(), folder) {
				t.Fatalf("created folders = %v, want %s among them", created(), folder)
			}
		})
	}
}

func TestGetTakesAHomeWhoseParentCannotBeListed(t *testing.T) {
	engine, _ := unlistedHome(t)
	destination := t.TempDir()
	plan, err := buildSFTPGetPlan(t.Context(), engine, sftpInvocation{
		Action: sftpGet, Alias: "pelican", Source: "~", Destination: destination, Recursive: true,
	})
	if err != nil {
		t.Fatalf("buildSFTPGetPlan() = %v", err)
	}
	if want := filepath.Join(destination, "edge", "notes.txt"); len(plan.Files) != 1 || plan.Files[0].Destination != want {
		t.Fatalf("planned files = %+v, want %s", plan.Files, want)
	}
}

func TestPutReportsTheRefusedListingWhenTheDestinationCannotBeOpenedEither(t *testing.T) {
	engine, _ := unlistedHome(t)
	source := filepath.Join(t.TempDir(), "one.txt")
	if err := os.WriteFile(source, []byte("one"), 0o644); err != nil {
		t.Fatal(err)
	}
	_, err := buildSFTPPutPlan(t.Context(), engine, sftpInvocation{Action: sftpPut, Alias: "pelican", Source: source, Destination: "/home/nobody"})
	if !sftpIsPermissionDenied(err) {
		t.Fatalf("buildSFTPPutPlan() = %v, want sftp_permission_denied", err)
	}
}

// 2万件の一覧の応答は、ほかの API の応答の上限（maxEngineAPIResponse）より大きい。sshc エンジンは
// 1 つのフォルダの 10万項目までを返すので、CLI もそのフォルダの中のファイルを転送できる。
func TestPlansWorkInARemoteDirectoryWithTwentyThousandFiles(t *testing.T) {
	const fileCount = 20_000
	entries := make([]api.SFTPEntry, fileCount)
	for index := range entries {
		name := fmt.Sprintf("measurement-%05d.csv", index)
		entries[index] = api.SFTPEntry{
			Name: name, Path: "/data/" + name, Type: api.File, Size: 5, Mode: "-rw-r--r--",
			ModifiedAt: time.Date(2019, 5, 6, 7, 8, 9, 0, time.UTC), Revision: strings.Repeat("0", 64),
		}
	}
	var calls atomic.Int32
	engine := listingEngine(t, map[string][]api.SFTPEntry{
		"/":     {{Name: "data", Path: "/data", Type: api.Directory}},
		"/data": entries,
	}, &calls)
	lastFile := entries[fileCount-1]

	for name, called := range map[string]sftpInvocation{
		"one file":         {Source: lastFile.Path, Destination: t.TempDir()},
		"the whole folder": {Source: "/data", Destination: t.TempDir(), Recursive: true, MaxEntries: fileCount + 1},
	} {
		t.Run("get "+name, func(t *testing.T) {
			called.Action, called.Alias = sftpGet, "pelican"
			if _, err := buildSFTPGetPlan(t.Context(), engine, called); err != nil {
				t.Fatalf("buildSFTPGetPlan() = %v", err)
			}
		})
	}

	t.Run("put one file", func(t *testing.T) {
		source := filepath.Join(t.TempDir(), lastFile.Name)
		if err := os.WriteFile(source, []byte("one"), 0o644); err != nil {
			t.Fatal(err)
		}
		plan, err := buildSFTPPutPlan(t.Context(), engine, sftpInvocation{Action: sftpPut, Alias: "pelican", Source: source, Destination: lastFile.Path})
		if err != nil {
			t.Fatalf("buildSFTPPutPlan() = %v", err)
		}
		if len(plan.Files) != 1 || !plan.Files[0].Exists {
			t.Fatalf("planned files = %+v, want the one file that already exists remotely", plan.Files)
		}
	})
}
