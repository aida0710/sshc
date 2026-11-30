package httpserver

import (
	"errors"
	"net/http"
	"runtime"

	"github.com/labstack/echo/v5"

	"sshc/internal/api"
	"sshc/internal/releasecheck"
	"sshc/internal/releasewatch"
	"sshc/internal/remoteengine"
	"sshc/internal/selfupdate"
	"sshc/internal/session"
)

// maxUpdateTargetLength matches the release tag bound in api/openapi.yaml.
const maxUpdateTargetLength = 128

// maxUpdateRequestBody bounds the JSON envelope around a single release tag.
const maxUpdateRequestBody = 1024

type UpdateHandlers struct {
	Current string
	Watcher *releasewatch.Watcher
	Service *selfupdate.Service
	Actions ActionHandlers
}

func registerUpdateRoutes(engine *echo.Echo, handlers *UpdateHandlers) {
	engine.GET("/api/v1/update", handlers.Status)
	engine.GET("/api/v1/run-target-compatibility", handlers.RunTargetCompatibility)
	engine.POST("/api/v1/update/check", handlers.Refresh)
	engine.GET("/api/v1/update/log", handlers.Log)
	engine.POST("/api/v1/update/preview", handlers.Preview)
	engine.POST("/api/v1/update", handlers.Start)
}

func (h *UpdateHandlers) Status(c *echo.Context) error {
	return h.status(c, false)
}

func (h *UpdateHandlers) Refresh(c *echo.Context) error {
	return h.status(c, true)
}

func (h *UpdateHandlers) status(c *echo.Context, refresh bool) error {
	status := api.UpdateStatus{Current: h.Current, Available: false}
	canUpdate := false
	updating := false
	status.CanUpdate = &canUpdate
	reason := "update_unavailable"
	if runtime.GOOS == "android" {
		reason = "update_android_unsupported"
	}
	if h.Service != nil {
		job, err := h.Service.Status()
		if err != nil {
			return updateProblem(c, err)
		}
		if job.ID != "" {
			wire := updateJobResponse(job)
			status.Job = &wire
		}
		if job.Active() {
			updating = true
			status.Latest = &job.Target
			status.Available = releasecheck.Newer(h.Current, job.Target)
			manager := api.UpdateStatusManager(job.Plan.Installation.Manager)
			status.Manager = &manager
			reason = "update_in_progress"
		} else if job.State == selfupdate.JobRestartRequired {
			reason = "update_restart_failed"
		} else if installation, err := h.Service.Inspect(c.Request().Context()); err != nil {
			reason = "update_unavailable"
			var failure selfupdate.Failure
			if errors.As(err, &failure) {
				reason = string(failure)
			}
		} else {
			manager := api.UpdateStatusManager(installation.Manager)
			status.Manager, reason = &manager, ""
			canUpdate = true
		}
	}
	status.Reason = &reason
	// Progress is device-local; polling an active job must not depend on GitHub.
	if h.Watcher != nil {
		snapshot := h.Watcher.Cached()
		if !updating || refresh {
			load := h.Watcher.Load
			if refresh {
				load = h.Watcher.Check
			}
			loaded, err := load(c.Request().Context())
			if err != nil {
				return err
			}
			snapshot = loaded
		}
		applyReleaseSnapshot(&status, snapshot)
	}
	canUpdate = canUpdate && status.Available
	return c.JSON(http.StatusOK, status)
}

// RunTargetCompatibility は、このマシンの sshc のリモートセッションの互換の番号と、最新のリリースの番号を答える。
// 更新の確認に出すためのもので、覚えているリリースの確認だけを使い、GitHub には尋ねない。
func (h *UpdateHandlers) RunTargetCompatibility(c *echo.Context) error {
	answer := api.RunTargetCompatibility{Current: remoteengine.Compatibility}
	if h.Watcher != nil {
		answer.Latest = latestRunTargetCompatibility(h.Current, h.Watcher.Cached().Latest)
	}
	return c.JSON(http.StatusOK, answer)
}

// latestRunTargetCompatibility は、最新のリリース latest の互換の番号である。今の版 current が最新そのものなら、
// 番号はこのエンジンのものである。今の版が最新より新しくても、その番号を最新のものとはしない。リリースが
// 分からないときと、番号を読めなかったときは nil を返す。
func latestRunTargetCompatibility(current string, latest releasecheck.Release) *api.ReleaseRunTargetCompatibility {
	switch {
	case latest.Version == "":
		return nil
	case releasecheck.SameVersion(current, latest.Version):
		return &api.ReleaseRunTargetCompatibility{Version: latest.Version, Compatibility: remoteengine.Compatibility}
	case latest.RunTargetCompatibility <= 0:
		return nil
	default:
		return &api.ReleaseRunTargetCompatibility{Version: latest.Version, Compatibility: latest.RunTargetCompatibility}
	}
}

func applyReleaseSnapshot(status *api.UpdateStatus, snapshot releasewatch.Snapshot) {
	if !snapshot.CheckedAt.IsZero() {
		status.CheckedAt = &snapshot.CheckedAt
	}
	if snapshot.Failure != "" {
		status.CheckError = &snapshot.Failure
	}
	latest := snapshot.Latest
	if latest.Version != "" {
		status.Latest, status.PageUrl = &latest.Version, &latest.PageURL
		status.Available = releasecheck.Newer(status.Current, latest.Version)
		if !latest.PublishedAt.IsZero() {
			status.PublishedAt = &latest.PublishedAt
		}
	}
	notes := make([]api.ReleaseNotes, 0, len(snapshot.Releases))
	for _, release := range snapshot.Releases {
		note := api.ReleaseNotes{Version: release.Version, PageUrl: release.PageURL, Body: release.Body}
		if !release.PublishedAt.IsZero() {
			note.PublishedAt = &release.PublishedAt
		}
		notes = append(notes, note)
	}
	status.Releases = &notes
}

func (h *UpdateHandlers) prepare(c *echo.Context) (selfupdate.Plan, error) {
	var body api.UpdateRequest
	if err := decodeJSONWithin(c, maxUpdateRequestBody, &body); err != nil || len(body.Target) > maxUpdateTargetLength {
		return selfupdate.Plan{}, selfupdate.Failure("invalid_request")
	}
	if h.Service == nil {
		return selfupdate.Plan{}, selfupdate.ErrUnavailable
	}
	return h.Service.Prepare(c.Request().Context(), body.Target)
}

func (h *UpdateHandlers) Preview(c *echo.Context) error {
	plan, err := h.prepare(c)
	if err != nil {
		return updateProblem(c, err)
	}
	token, allowed, response := h.Actions.issueEvidence(c, session.ActionUpdate, plan.Target, plan.Evidence())
	if !allowed {
		return response
	}
	return c.JSON(http.StatusOK, api.UpdatePreview{Current: plan.Current, Target: plan.Target,
		Manager: api.UpdatePreviewManager(plan.Installation.Manager), ActionToken: token.Token})
}

func (h *UpdateHandlers) Start(c *echo.Context) error {
	plan, err := h.prepare(c)
	if err != nil {
		return updateProblem(c, err)
	}
	allowed, response := h.Actions.consumeEvidence(c, session.ActionUpdate, plan.Target, plan.Evidence())
	if !allowed {
		return response
	}
	job, err := h.Service.Start(plan)
	if err != nil {
		return updateProblem(c, err)
	}
	err = c.JSON(http.StatusAccepted, updateJobResponse(job))
	if err == nil {
		err = http.NewResponseController(c.Response()).Flush()
	}
	h.Service.ResponseSent(job.ID, err)
	return err
}

func updateJobResponse(job selfupdate.Job) api.UpdateJob {
	response := api.UpdateJob{Id: job.ID, Target: job.Target, State: api.UpdateJobState(job.State), Problem: job.Problem}
	if job.InstalledVersion != "" {
		response.InstalledVersion = &job.InstalledVersion
	}
	return response
}

func updateProblem(c *echo.Context, err error) error {
	switch {
	case errors.Is(err, selfupdate.Failure("invalid_request")):
		return problem(c, http.StatusBadRequest, "invalid_request")
	case errors.Is(err, selfupdate.ErrState):
		return problem(c, http.StatusInternalServerError, "update_state_failed")
	case errors.Is(err, selfupdate.Failure("update_check_failed")):
		return problem(c, http.StatusBadGateway, "update_check_failed")
	case errors.Is(err, selfupdate.ErrPermission):
		return problem(c, http.StatusForbidden, "update_permission_denied")
	default:
		var failure selfupdate.Failure
		if !errors.As(err, &failure) {
			return problem(c, http.StatusConflict, "update_unavailable")
		}
		return problem(c, http.StatusConflict, string(failure))
	}
}
