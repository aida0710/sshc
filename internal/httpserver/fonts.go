package httpserver

import (
	"errors"
	"net/http"

	"github.com/labstack/echo/v5"

	"sshc/internal/api"
	"sshc/internal/fontlibrary"
)

// ダウンロードして使うフォント。
//
// 画面はフォントの名前だけを送る。取得元の URL は受け取らない。受け取れば、画面に入り込んだ者が、
// このマシンの sshc エンジンに好きな場所へ通信させられる。

// fontCacheControl は、フォントのファイルの答えに付ける。URL が中身の SHA-256 なので、同じ URL の中身は変わらない。
// 数 MB あるので、画面を開くたびに読み直させない。
const fontCacheControl = "private, max-age=31536000, immutable"

// FontHandlers は、フォントの一覧・取得・削除と、ファイルの配信をする。
type FontHandlers struct {
	Library *fontlibrary.Library
}

func registerFontRoutes(engine *echo.Echo, handlers FontHandlers) {
	engine.GET("/api/v1/fonts", handlers.Fonts)
	engine.POST("/api/v1/fonts/:name/download", handlers.Download)
	engine.DELETE("/api/v1/fonts/:name", handlers.Remove)
	engine.GET("/api/v1/fonts/files/:digest", handlers.File)
}

// Fonts は、選べるフォントと、それぞれが今このマシンにあるかを返す。
func (h FontHandlers) Fonts(c *echo.Context) error {
	return c.JSON(http.StatusOK, fontList(h.Library.Families()))
}

// Download は、取得を始めて一覧を返す。終わるのは待たない。進み具合は、画面が一覧を読み直して知る。
func (h FontHandlers) Download(c *echo.Context) error {
	if err := h.Library.Download(c.Param("name")); err != nil {
		return fontProblem(c, "font_not_downloaded", err)
	}
	return c.JSON(http.StatusAccepted, fontList(h.Library.Families()))
}

// Remove は、フォントのファイルを消す。取得している途中なら、取得を止める。
func (h FontHandlers) Remove(c *echo.Context) error {
	if err := h.Library.Remove(c.Param("name")); err != nil {
		return fontProblem(c, "font_not_removed", err)
	}
	return c.JSON(http.StatusOK, fontList(h.Library.Families()))
}

// File は、ダウンロードしたフォントのファイルを返す。
func (h FontHandlers) File(c *echo.Context) error {
	contents, err := h.Library.FaceContents(c.Param("digest"))
	if err != nil {
		return fontProblem(c, "font_unreadable", err)
	}
	c.Response().Header().Set("Cache-Control", fontCacheControl)
	return c.Blob(http.StatusOK, "font/ttf", contents)
}

func fontProblem(c *echo.Context, unexpectedCode string, err error) error {
	if errors.Is(err, fontlibrary.ErrUnknownFamily) || errors.Is(err, fontlibrary.ErrUnknownFace) {
		return problem(c, http.StatusNotFound, "unknown_font")
	}
	return unexpectedProblem(c, unexpectedCode, err)
}

func fontList(states []fontlibrary.FamilyState) api.FontList {
	fonts := make([]api.DownloadableFont, 0, len(states))
	for _, state := range states {
		faces := make([]api.FontFace, 0, len(state.Faces))
		for _, face := range state.Faces {
			faces = append(faces, api.FontFace{Digest: face.SHA256, Weight: face.Weight, Italic: face.Italic})
		}
		font := api.DownloadableFont{
			Name: state.Name, Label: state.Label, Use: api.DownloadableFontUse(state.Use),
			Status: api.DownloadableFontStatus(state.Status),
			Bytes:  state.Bytes(), ReceivedBytes: state.ReceivedBytes, Faces: faces,
		}
		if state.Failure != nil {
			failure := fontFailure(state.Failure)
			font.Failure = &failure
		}
		fonts = append(fonts, font)
	}
	return api.FontList{Fonts: fonts}
}

func fontFailure(err error) api.DownloadableFontFailure {
	switch {
	case errors.Is(err, fontlibrary.ErrUnreachable):
		return api.FontFailureUnreachable
	case errors.Is(err, fontlibrary.ErrMismatch):
		return api.FontFailureMismatch
	default:
		return api.FontFailureNotStored
	}
}
