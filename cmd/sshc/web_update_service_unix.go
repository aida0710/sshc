//go:build !windows

package main

import (
	"context"
	"os"
)

// webUpdateServiceRestarter は、動いているサービスを、サービスの管理元（systemd、launchd）に再起動させる。
func webUpdateServiceRestarter(restart func(context.Context, string) (bool, error)) func(context.Context, string) (bool, error) {
	return restart
}

// webUpdateServiceStarter は、engine を止めたあとで、登録されたサービスを起動する。
func webUpdateServiceStarter() func(context.Context, string) (bool, error) {
	return func(ctx context.Context, executable string) (bool, error) {
		home, err := os.UserHomeDir()
		if err != nil {
			return false, err
		}
		return startInstalledService(ctx, home, executable)
	}
}
