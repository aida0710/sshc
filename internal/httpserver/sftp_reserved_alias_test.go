package httpserver

import (
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/labstack/echo/v5"

	"sshc/internal/validate"
)

// sftpRoutesBeforeAlias は、SFTP のルートのうち、接続名か固定の名前が入る段までのパスである。
const sftpRoutesBeforeAlias = "/api/v1/sftp/"

// 接続名と同じ段に固定の名前を置いたルートがあると、その名前の接続先の要求を、固定のルートが受け取ることがある。
// どの名前が受け取られるかを、登録したルートから調べ、使用できない接続名（validate.ReservedAliases）と比べる。
func TestAConnectionNameIsReservedExactlyWhenAFixedSFTPRouteTakesItsRequests(t *testing.T) {
	engine := echo.New()
	registerSFTPRoutes(engine, SFTPHandlers{})

	var connectionRoutes []echo.RouteInfo
	var fixedNames []string
	for _, route := range engine.Router().Routes() {
		name, _, _ := strings.Cut(strings.TrimPrefix(route.Path, sftpRoutesBeforeAlias), "/")
		switch {
		case !strings.HasPrefix(route.Path, sftpRoutesBeforeAlias):
			t.Fatalf("%s %s is not an SFTP route", route.Method, route.Path)
		case name == ":alias":
			connectionRoutes = append(connectionRoutes, route)
		case !slices.Contains(fixedNames, name):
			fixedNames = append(fixedNames, name)
		}
	}
	if len(connectionRoutes) == 0 || len(fixedNames) == 0 {
		t.Fatalf("found %d routes of a connection and %d fixed names, want some of both", len(connectionRoutes), len(fixedNames))
	}

	for _, name := range fixedNames {
		taken := requestsTakenByFixedRoutes(engine, connectionRoutes, name)
		if reserved := validate.ReservedAlias(name); reserved != (len(taken) > 0) {
			t.Errorf("ReservedAlias(%q) = %v, but the fixed routes take these requests of a connection with that name: %q", name, reserved, taken)
		}
	}
	for _, alias := range validate.ReservedAliases {
		if !slices.Contains(fixedNames, alias) {
			t.Errorf("%q is reserved, but no fixed SFTP route has that name", alias)
		}
	}
}

// requestsTakenByFixedRoutes は、接続名が alias の接続先への要求のうち、接続先のルートに届かないものを、届いた先と
// 一緒に返す。
func requestsTakenByFixedRoutes(engine *echo.Echo, connectionRoutes []echo.RouteInfo, alias string) []string {
	var taken []string
	for _, route := range connectionRoutes {
		request := httptest.NewRequest(route.Method, requestPathOf(route, alias), nil)
		c := engine.NewContext(request, httptest.NewRecorder())
		engine.Router().Route(c)
		if c.Path() != route.Path {
			taken = append(taken, route.Method+" "+route.Path+" → "+c.Path())
		}
	}
	return taken
}

// requestPathOf は、接続先のルート route へ、接続名 alias で送る要求のパスを返す。接続名のほかの引数（:attempt、:id）
// には、固定の名前と重ならない値を入れる。
func requestPathOf(route echo.RouteInfo, alias string) string {
	segments := strings.Split(strings.TrimPrefix(route.Path, sftpRoutesBeforeAlias), "/")
	segments[0] = alias
	for index, segment := range segments[1:] {
		if strings.HasPrefix(segment, ":") {
			segments[index+1] = "value-of-a-parameter"
		}
	}
	return sftpRoutesBeforeAlias + strings.Join(segments, "/")
}
