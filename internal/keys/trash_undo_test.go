package keys

import (
	"crypto/rand"
	"testing"
	"time"

	"sshc/internal/configresolver"
	"sshc/internal/storage"
)

func TestMovingAKeyToTheTrashSaysHowLongItCanBeUndone(t *testing.T) {
	for _, example := range []struct {
		name     string
		undoTime func() time.Duration
		want     int
	}{
		{name: "the time to undo is set", undoTime: func() time.Duration { return time.Minute }, want: 60},
		{name: "the time to undo is off", undoTime: func() time.Duration { return 0 }, want: 0},
		{name: "nothing tells the time to undo", undoTime: nil, want: 0},
	} {
		t.Run(example.name, func(t *testing.T) {
			workspace := newTestWorkspace(t)
			manager := storage.NewManager(workspace, time.Now, rand.Reader)
			service := NewService(ServiceOptions{
				Workspace:    workspace,
				Transactions: manager,
				Resolver:     configresolver.ForWorkspace(workspace),
				Catalogue:    CatalogueReader{Toolchain: fakeToolchain{}},
				Now:          time.Now,
				Random:       rand.Reader,
				UndoTime:     example.undoTime,
			})
			generateWorkKey(t, service)

			trashed, err := service.Trash(ItemID("id_work"))
			if err != nil {
				t.Fatal(err)
			}
			if trashed.UndoSeconds != example.want {
				t.Errorf("undo seconds = %d, want %d", trashed.UndoSeconds, example.want)
			}
		})
	}
}
