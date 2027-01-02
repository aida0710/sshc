package main

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"runtime"

	"sshc/internal/releasecheck"
	"sshc/internal/selfupdate"
)

func newWebUpdater(ctx context.Context, paths userPaths, current string) *selfupdate.Service {
	return selfupdate.New(webUpdateDependencies(selfupdate.Dependencies{
		Context: ctx, Current: current, PID: os.Getpid(), StatePath: filepath.Join(paths.stateDir, selfupdate.StateFileName),
	}, defaultUpdateDependencies()))
}

func webUpdateDependencies(dependencies selfupdate.Dependencies, installationDependencies updateDependencies) selfupdate.Dependencies {
	dependencies.Latest = installationDependencies.latest
	dependencies.Inspect = func(ctx context.Context) (selfupdate.Installation, error) {
		return inspectWebInstallation(ctx, installationDependencies)
	}
	dependencies.Install = func(ctx context.Context, request selfupdate.InstallRequest) (string, error) {
		return installWebUpdate(ctx, request, installationDependencies)
	}
	dependencies.Restart = func(ctx context.Context, job selfupdate.Job) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		return launchWebUpdateRestart(job.Plan.Installation.Executable, job.ID)
	}
	return dependencies
}

func installWebUpdate(ctx context.Context, request selfupdate.InstallRequest, dependencies updateDependencies) (string, error) {
	plan := request.Plan
	inspected, err := inspectWebUpdateInstallation(ctx, dependencies)
	if err != nil {
		return "", err
	}
	if inspected.evidence != plan.Installation {
		return "", selfupdate.ErrChanged
	}
	installedVersion := plan.Target
	installRequest := webInstallRequest{found: inspected.found, release: releasecheck.Release{Version: plan.Target}, output: request.Output}
	switch inspected.found.manager {
	case managerHomebrew:
		if dependencies.upgradeHomebrew == nil {
			return "", selfupdate.ErrUnavailable
		}
		installedVersion, err = dependencies.upgradeHomebrew(ctx, installRequest)
	case managerPowerShell:
		// Keep the web engine alive until the durable result authorizes its helper.
		if dependencies.installWeb == nil {
			return "", selfupdate.ErrUnavailable
		}
		err = dependencies.installWeb(ctx, installRequest)
	default:
		err = dependencies.install(ctx, inspected.found, installRequest.release, request.Output, request.Output)
	}

	if errors.Is(err, os.ErrPermission) {
		return "", selfupdate.ErrPermission
	}
	return installedVersion, err
}

func inspectWebInstallation(ctx context.Context, dependencies updateDependencies) (selfupdate.Installation, error) {
	inspected, err := inspectWebUpdateInstallation(ctx, dependencies)
	return inspected.evidence, err
}

type inspectedWebInstallation struct {
	found    installation
	evidence selfupdate.Installation
}

func inspectWebUpdateInstallation(ctx context.Context, dependencies updateDependencies) (inspectedWebInstallation, error) {
	if runtime.GOOS == "android" {
		return inspectedWebInstallation{}, selfupdate.Failure("update_" + runtime.GOOS + "_unsupported")
	}
	executable, err := dependencies.executable()
	if err != nil {
		return inspectedWebInstallation{}, selfupdate.ErrUnavailable
	}
	found, err := dependencies.detect(executable)
	if err != nil {
		if errors.Is(err, os.ErrPermission) {
			return inspectedWebInstallation{}, selfupdate.ErrPermission
		}
		return inspectedWebInstallation{}, unmanagedInstallation(ctx, executable, dependencies)
	}
	if err := requireWebUpdateManager(found); err != nil {
		return inspectedWebInstallation{}, err
	}
	managed, err := dependencies.serviceExecutable(ctx, found)
	if err != nil {
		return inspectedWebInstallation{}, unmanagedInstallation(ctx, found.executable, dependencies)
	}
	if err := probeUpdateDirectory(filepath.Dir(found.executable)); err != nil {
		return inspectedWebInstallation{}, selfupdate.ErrPermission
	}
	digest, err := fileSHA256(found.executable)
	if err != nil {
		return inspectedWebInstallation{}, selfupdate.ErrUnavailable
	}
	manager := found.manager.installerName()
	if found.manager == managerHomebrew {
		manager = "homebrew"
	}
	return inspectedWebInstallation{found: found, evidence: selfupdate.Installation{
		Manager: manager, Executable: managed, Identity: found.brew + ":" + digest,
	}}, nil
}

// unmanagedInstallation は、管理元と照合できない executable を、画面から更新できない理由を返す。ターミナルの brew upgrade の
// あとは、更新は済んでいて、sshc エンジンを再起動するだけでよいので、管理されていない導入と分ける。
func unmanagedInstallation(ctx context.Context, executable string, dependencies updateDependencies) selfupdate.Failure {
	if dependencies.replacedByHomebrew(ctx, executable) {
		return "update_homebrew_restart_required"
	}
	return "update_unmanaged"
}

func requireWebUpdateManager(found installation) error {
	if found.manager != managerShell && found.manager != managerHomebrew && found.manager != managerPowerShell {
		return selfupdate.Failure("update_unmanaged")
	}
	return nil
}

// Creating and removing a private file checks ACLs and read-only filesystems,
// which mode bits alone cannot establish. No installed file is changed.
func probeUpdateDirectory(directory string) error {
	probe, err := os.CreateTemp(directory, ".sshc-update-permission-*")
	if err != nil {
		return err
	}
	return errors.Join(probe.Close(), os.Remove(probe.Name()))
}
