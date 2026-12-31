package httpserver

import (
	"strconv"

	"github.com/labstack/echo/v5"
)

// boolQueryParam は、問いの項目 name の真偽値を返す。無ければ fallback を返し、読めない値なら ok が false になる。
func boolQueryParam(c *echo.Context, name string, fallback bool) (value bool, ok bool) {
	raw := c.QueryParam(name)
	if raw == "" {
		return fallback, true
	}
	parsed, err := strconv.ParseBool(raw)
	return parsed, err == nil
}
