package httpserver

import (
	"errors"
	"net/http"

	"github.com/labstack/echo/v5"

	"sshc/internal/api"
	"sshc/internal/application"
)

// ConfigHandlers は、configuration・metadata・history の各エンドポイントを提供する。
// すべてのルートは same-origin であり、セッションで認証され、
// 変更操作については Security.Middleware が強制する CSRF ヘッダーの背後にある。
type ConfigHandlers struct {
	Service *application.Service
	// Keys は group 操作が必要とするインベントリを供給する。group の rename は
	// その鍵を移動させることを意味し、それらを指す IdentityFile をすべて書き換える。
	Keys KeyService
}

// historyList は、履歴の応答である。
//
// applicationの値を詰め替えずにそのまま載せる。重複する生成型は作らず、形の一致は
// acceptanceとwire contract testでOpenAPIへ直接照合する。
type historyList struct {
	Entries []application.HistoryEntry `json:"entries"`
}

// registerConfigRoutes は、各エンドポイントを Echo インスタンスに配線する。
func registerConfigRoutes(engine *echo.Echo, handlers ConfigHandlers) {
	engine.GET("/api/v1/config/overview", handlers.Overview)
	engine.GET("/api/v1/config/host", handlers.Host)
	engine.GET("/api/v1/config/file", handlers.File)
	engine.GET("/api/v1/config/unincluded-files", handlers.UnincludedFiles)
	engine.POST("/api/v1/config/preview", handlers.Preview)
	engine.POST("/api/v1/config/save", handlers.Save)
	engine.POST("/api/v1/config/groups/rename", handlers.RenameGroup)
	engine.POST("/api/v1/config/groups/delete", handlers.DeleteGroup)
	engine.GET("/api/v1/metadata", handlers.Metadata)
	engine.PUT("/api/v1/metadata/shortcuts", handlers.SetShortcuts)
	engine.PUT("/api/v1/metadata/keybar", handlers.SetKeyBar)
	engine.PUT("/api/v1/metadata/terminal-palettes", handlers.SetTerminalPalettes)
	registerSettingsRoutes(engine, handlers)
	registerBackgroundRoutes(engine, handlers)
	engine.GET("/api/v1/history", handlers.History)
	engine.POST("/api/v1/history/restore", handlers.Restore)
	engine.POST("/api/v1/history/undo", handlers.Undo)
	engine.POST("/api/v1/history/recover", handlers.Recover)
	engine.POST("/api/v1/history/discard", handlers.DiscardPending)
	engine.GET("/api/v1/history/pending/:id", handlers.PendingChanges)
	engine.GET("/api/v1/history/pending/:id/recovery", handlers.PendingRecovery)
}

func (h ConfigHandlers) Overview(c *echo.Context) error {
	overview, err := h.Service.Overview()
	if err != nil {
		return serviceProblem(c, err)
	}
	return c.JSON(http.StatusOK, overview)
}

func (h ConfigHandlers) Host(c *echo.Context) error {
	query := c.Request().URL.Query()
	path, alias := query.Get("path"), query.Get("alias")
	if err := validatePathParameter(path); err != nil {
		return serviceProblem(c, err)
	}
	if err := validateHostBlockAlias(alias); err != nil {
		return serviceProblem(c, err)
	}
	detail, err := h.Service.HostDetail(path, alias)
	if err != nil {
		return serviceProblem(c, err)
	}
	return c.JSON(http.StatusOK, detail)
}

func (h ConfigHandlers) File(c *echo.Context) error {
	path := c.Request().URL.Query().Get("path")
	if err := validatePathParameter(path); err != nil {
		return serviceProblem(c, err)
	}
	contents, err := h.Service.FileContents(path)
	if err != nil {
		return serviceProblem(c, err)
	}
	return c.JSON(http.StatusOK, contents)
}

// UnincludedFiles は、どの Include からも読まれない設定ファイルを返す。Overview の項目にしないのは、この項目を知らない
// 画面とリモートセッションの相手（互換の番号が同じ前のバージョン）が、応答の知らない項目を断るためである。この操作が無い
// 相手は 404 を返すので、画面は一覧にこの節を出さないだけで済む。
func (h ConfigHandlers) UnincludedFiles(c *echo.Context) error {
	paths, err := h.Service.UnincludedFiles()
	if err != nil {
		return serviceProblem(c, err)
	}
	return c.JSON(http.StatusOK, api.UnincludedConfigFiles{Paths: paths})
}

func (h ConfigHandlers) Preview(c *echo.Context) error {
	request, err := h.decodeEdit(c)
	if err != nil {
		return serviceProblem(c, err)
	}
	preview, err := h.Service.Preview(request)
	if err != nil {
		return serviceProblem(c, err)
	}
	return c.JSON(http.StatusOK, preview)
}

func (h ConfigHandlers) Save(c *echo.Context) error {
	request, err := h.decodeEdit(c)
	if err != nil {
		return serviceProblem(c, err)
	}
	if request.NewFile, err = newFileParam(c, request.Kind); err != nil {
		return serviceProblem(c, err)
	}
	result, err := h.Service.SaveWithSecrets(request)
	if err != nil {
		return serviceProblem(c, err)
	}
	return c.JSON(http.StatusOK, result)
}

// RenameGroup は、group ディレクトリと、それを指すすべてのものをリネームする。
// 鍵のパスフレーズの割り当ても、application が同じトランザクションで移す。
func (h ConfigHandlers) RenameGroup(c *echo.Context) error {
	var request api.GroupRenameRequest
	if err := decodeJSON(c, &request); err != nil {
		return serviceProblem(c, err)
	}
	inventory, err := h.Keys.Inventory()
	if err != nil {
		return unexpectedProblem(c, "inventory_failed", err)
	}
	routes, err := routeConfirmationFromAPI(request.AuthenticationRoutes)
	if err != nil {
		return serviceProblem(c, err)
	}
	result, err := h.Service.RenameGroup(inventory, application.GroupRenameRequest{
		From: request.From, To: request.To, AuthenticationRoutes: routes,
	})
	if err != nil {
		return serviceProblem(c, err)
	}
	return c.JSON(http.StatusOK, result)
}

// DeleteGroup は、group を削除し、その接続を移動する。
func (h ConfigHandlers) DeleteGroup(c *echo.Context) error {
	var request api.GroupDeleteRequest
	if err := decodeJSON(c, &request); err != nil {
		return serviceProblem(c, err)
	}
	inventory, err := h.Keys.Inventory()
	if err != nil {
		return unexpectedProblem(c, "inventory_failed", err)
	}
	// Destination の空と未指定を分けない。どちらも、接続先を「グループなし」へ移すという同じ意味である。
	destination := ""
	if request.Destination != nil {
		destination = *request.Destination
	}
	routes, err := routeConfirmationFromAPI(request.AuthenticationRoutes)
	if err != nil {
		return serviceProblem(c, err)
	}
	result, err := h.Service.DeleteGroup(inventory, application.GroupDeleteRequest{
		Name: request.Name, Destination: destination, AuthenticationRoutes: routes,
	})
	if err != nil {
		return serviceProblem(c, err)
	}
	return c.JSON(http.StatusOK, result)
}

func (h ConfigHandlers) decodeEdit(c *echo.Context) (application.EditRequest, error) {
	var request application.EditRequest
	if err := decodeJSON(c, &request); err != nil {
		return application.EditRequest{}, err
	}
	if err := validateEditRequest(request); err != nil {
		return application.EditRequest{}, err
	}
	return request, nil
}

// newFileParam は、保存の要求の newFile（既に何かあるパスなら断るか）を読む。本文の項目にしないのは、この項目を
// 知らないリモートセッションの相手（互換の番号が同じ前のバージョン）が、本文の知らない項目を断るためである。問いの
// 項目なら無視するだけなので、ファイルは作れる。
func newFileParam(c *echo.Context, kind application.EditKind) (bool, error) {
	newFile, ok := boolQueryParam(c, "newFile", false)
	if !ok || (newFile && kind != application.EditFileRaw) {
		return false, errInvalidEdit
	}
	return newFile, nil
}

func (h ConfigHandlers) Metadata(c *echo.Context) error {
	overview, err := h.Service.Overview()
	if err != nil {
		return serviceProblem(c, err)
	}
	return c.JSON(http.StatusOK, overview.Metadata)
}

func (h ConfigHandlers) History(c *echo.Context) error {
	entries, err := h.Service.History()
	if err != nil {
		return serviceProblem(c, err)
	}
	if entries == nil {
		entries = []application.HistoryEntry{}
	}
	return c.JSON(http.StatusOK, historyList{Entries: entries})
}

func (h ConfigHandlers) Restore(c *echo.Context) error {
	var request api.RestoreRequest
	if err := decodeJSON(c, &request); err != nil {
		return serviceProblem(c, err)
	}
	if err := validateIdentifier(request.TransactionId); err != nil {
		return serviceProblem(c, err)
	}
	if err := validatePathParameter(request.Path); err != nil {
		return serviceProblem(c, err)
	}
	confirmation, err := routeConfirmationFromAPI(request.AuthenticationRoutes)
	if err != nil {
		return serviceProblem(c, err)
	}
	result, err := h.Service.Restore(application.RestoreRequest{
		TransactionID: request.TransactionId, Path: request.Path, AuthenticationRoutes: confirmation,
	})
	if err != nil {
		return serviceProblem(c, err)
	}
	return c.JSON(http.StatusOK, result)
}

func (h ConfigHandlers) Undo(c *echo.Context) error {
	var request api.UndoChangeRequest
	if err := decodeJSON(c, &request); err != nil {
		return serviceProblem(c, err)
	}
	if err := validateIdentifier(request.TransactionId); err != nil {
		return serviceProblem(c, err)
	}
	result, err := h.Service.UndoChange(request.TransactionId)
	if err != nil {
		return serviceProblem(c, err)
	}
	return c.JSON(http.StatusOK, api.UndoChangeResult{TransactionId: result.TransactionID, Written: nonNilStrings(result.Written)})
}

func (h ConfigHandlers) Recover(c *echo.Context) error {
	var request api.RecoverRequest
	if err := decodeJSON(c, &request); err != nil {
		return serviceProblem(c, err)
	}
	if err := validateIdentifier(request.TransactionId); err != nil {
		return serviceProblem(c, err)
	}
	if request.Action != "complete" && request.Action != "rollback" {
		return serviceProblem(c, errInvalidEdit)
	}
	if err := h.Service.Recover(request.TransactionId, request.Action); err != nil {
		return recoveryProblem(c, err)
	}
	return c.JSON(http.StatusOK, api.RecoverResponse{Status: "ok"})
}

// PendingChanges は、中断した変更のファイルごとの変更前と変更後を返す。History の
// ［変更を見る］が、取り消すか完了させるかを決める前に読む。
func (h ConfigHandlers) PendingChanges(c *echo.Context) error {
	identifier := c.Param("id")
	if err := validateIdentifier(identifier); err != nil {
		return serviceProblem(c, err)
	}
	changes, err := h.Service.PendingChanges(identifier)
	if err != nil {
		return serviceProblem(c, err)
	}
	return c.JSON(http.StatusOK, describePendingChanges(changes))
}

func describePendingChanges(view application.PendingChangesView) api.PendingChanges {
	described := api.PendingChanges{Id: view.ID, Files: make([]api.PendingFileChange, 0, len(view.Files))}
	for _, file := range view.Files {
		change := api.PendingFileChange{
			Path:         file.Path,
			Action:       file.Action,
			Committed:    file.Committed,
			Contents:     file.Contents,
			BeforeExists: file.BeforeExists,
			AfterExists:  file.AfterExists,
		}
		if file.Target != "" {
			change.Target = &file.Target
		}
		if file.Contents == "text" {
			change.Before, change.After = &file.Before, &file.After
		}
		described.Files = append(described.Files, change)
	}
	return described
}

func (h ConfigHandlers) SetShortcuts(c *echo.Context) error {
	return setPresetLibrary(c, h.Service.SetShortcutPresets, presetLibraryProblems{
		conflict: application.ErrShortcutConflict, conflictCode: "shortcut_presets_changed",
		invalid: application.ErrShortcutPresets, invalidCode: "invalid_shortcut_presets",
	})
}

func (h ConfigHandlers) SetKeyBar(c *echo.Context) error {
	return setPresetLibrary(c, h.Service.SetKeyBarPresets, presetLibraryProblems{
		conflict: application.ErrKeyBarConflict, conflictCode: "key_bar_presets_changed",
		invalid: application.ErrKeyBarPresets, invalidCode: "invalid_key_bar_presets",
	})
}

func (h ConfigHandlers) SetTerminalPalettes(c *echo.Context) error {
	return setPresetLibrary(c, h.Service.SetTerminalPalettes, presetLibraryProblems{
		conflict: application.ErrTerminalPalettesConflict, conflictCode: "terminal_palettes_changed",
		invalid: application.ErrTerminalPalettes, invalidCode: "invalid_terminal_palettes",
	})
}

// presetLibraryProblems は、名前の付いたプリセットの一覧の保存が断られたときに返す問題の code である。
type presetLibraryProblems struct {
	conflict     error
	conflictCode string
	invalid      error
	invalidCode  string
}

// setPresetLibrary は、名前の付いたプリセットの一覧（ショートカット、キーバー）を、画面が読んだときの
// 一覧（base）と新しい一覧（presets）で置き換える要求を受ける。
func setPresetLibrary[T any](c *echo.Context, save func(base, presets []T) (application.SaveResult, error), problems presetLibraryProblems) error {
	var request struct {
		Base    []T `json:"base"`
		Presets []T `json:"presets"`
	}
	if err := decodeJSON(c, &request); err != nil {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	if request.Base == nil || request.Presets == nil {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	result, err := save(request.Base, request.Presets)
	if errors.Is(err, problems.conflict) {
		return problem(c, http.StatusConflict, problems.conflictCode)
	}
	if errors.Is(err, problems.invalid) {
		return problem(c, http.StatusBadRequest, problems.invalidCode)
	}
	if err != nil {
		return serviceProblem(c, err)
	}
	return c.JSON(http.StatusOK, result.Settings())
}
