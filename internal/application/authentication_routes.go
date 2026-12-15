package application

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net"
	"slices"
	"sort"

	"sshc/internal/config"
	"sshc/internal/secret"
	"sshc/internal/snippets"
	"sshc/internal/sshclient"
)

// AuthenticationRouteUse は、接続先の行き先に結び付けてある割り当ての種類である。
type AuthenticationRouteUse string

const (
	RouteUsePassword       AuthenticationRouteUse = "password"
	RouteUseTOTP           AuthenticationRouteUse = "totp"
	RouteUseStartupSnippet AuthenticationRouteUse = "startup_snippet"
)

// AuthenticationRouteChange は、保存すると行き先が変わる接続先と、その行き先に結び付けてある割り当てである。
// 確認しないまま保存すると、Uses の割り当ては使われなくなる。
type AuthenticationRouteChange struct {
	Alias string                   `json:"alias"`
	Uses  []AuthenticationRouteUse `json:"uses"`
	// Before と After は、保存の前と後の、行き先までに通る順の並びである（VPN、踏み台、行き先）。
	Before []string `json:"before"`
	After  []string `json:"after"`
	// previousAlias は、この保存で名前が変わる接続先の、保存の前の alias である。変わらなければ Alias と同じ。
	previousAlias string
	// from と to は、保存の前と後の結び付けの値である。
	from string
	to   string
}

// AuthenticationRouteChanges は、1 回の保存で行き先が変わる接続先の一覧である。
type AuthenticationRouteChanges struct {
	// Digest は、Connections の中身と前後の結び付けの値から作る。確認の答えに付けて返すので、確認の間に
	// 中身が変わった一覧を、見ていないまま承認することが無い。
	Digest      string                      `json:"digest"`
	Connections []AuthenticationRouteChange `json:"connections"`
}

// AuthenticationRouteAnswer は、行き先が変わる割り当てをどうするかの答えである。
type AuthenticationRouteAnswer string

const (
	// RouteAnswerKeep は、新しい行き先でも使い続ける。
	RouteAnswerKeep AuthenticationRouteAnswer = "keep"
	// RouteAnswerStop は、使わずに保存する。割り当ては残り、確認し直すまで使われない。
	RouteAnswerStop AuthenticationRouteAnswer = "stop"
)

// AuthenticationRouteConfirmation は、画面が見せた一覧（Digest）への答えである。
type AuthenticationRouteConfirmation struct {
	Answer AuthenticationRouteAnswer `json:"answer"`
	Digest string                    `json:"digest"`
}

// AuthenticationRoutesChangedError は、行き先が変わる割り当てがあるのに、その一覧への答えが無いことを表す。
// 何も書いていない。断らずに保存すると、割り当てが知らないうちに使われなくなる。
type AuthenticationRoutesChangedError struct {
	Changes AuthenticationRouteChanges
}

func (e *AuthenticationRoutesChangedError) Error() string {
	return "saved assignments are bound to destinations this save changes"
}

// routeAssignment は、alias の行き先に結び付けてある割り当て 1 つである。
type routeAssignment struct {
	alias   string
	use     AuthenticationRouteUse
	binding string
}

// routeAssignments は、行き先に結び付けてある割り当ての一覧を返す。Vault がロック中なら読めないので空である。
// そのときの保存は割り当てに触れず、行き先の変わった割り当ては、接続のときに使われない理由が出る。
func (s *Service) routeAssignments() ([]routeAssignment, error) {
	if s.vault == nil || !s.vault.Unlocked() {
		return nil, nil
	}
	bindings := map[AuthenticationRouteUse]map[string]string{
		RouteUsePassword: s.vault.AuthenticationBindings(secret.KindPassword),
		RouteUseTOTP:     s.vault.AuthenticationBindings(secret.KindTOTP),
	}
	if s.startupSnippets != nil {
		startup, err := s.startupSnippets.StartupBindings()
		if err != nil {
			return nil, err
		}
		bindings[RouteUseStartupSnippet] = startup
	}
	var assignments []routeAssignment
	for use, byAlias := range bindings {
		for alias, binding := range byAlias {
			assignments = append(assignments, routeAssignment{alias: alias, use: use, binding: binding})
		}
	}
	sort.Slice(assignments, func(i, j int) bool {
		if assignments[i].alias != assignments[j].alias {
			return assignments[i].alias < assignments[j].alias
		}
		return assignments[i].use < assignments[j].use
	})
	return assignments, nil
}

// plannedRoutes は、計画した保存の前と後で、接続の行き先を解決する。
type plannedRoutes struct {
	service                       *Service
	before, after                 *config.Graph
	metadataBefore, metadataAfter Metadata
	declaredAfter                 map[string]bool
}

func (s *Service) plannedRoutes(prepared planned) (plannedRoutes, error) {
	before, err := s.resolve()
	if err != nil {
		return plannedRoutes{}, err
	}
	after, err := s.plannedGraph(prepared)
	if err != nil {
		return plannedRoutes{}, err
	}
	metadataBefore, _, err := s.metadata.Load()
	if err != nil {
		return plannedRoutes{}, err
	}
	metadataAfter, err := s.plannedMetadata(prepared)
	if err != nil {
		return plannedRoutes{}, err
	}
	declared := map[string]bool{}
	hosts, _ := ProjectHosts(after, s.workspace.Root())
	for _, host := range hosts {
		for _, alias := range host.Aliases() {
			declared[alias] = true
		}
	}
	return plannedRoutes{
		service: s, before: before, after: after,
		metadataBefore: metadataBefore, metadataAfter: metadataAfter, declaredAfter: declared,
	}, nil
}

// change は、previousAlias の行き先が変わるなら、その変更を返す。assignments は同じ alias の割り当てである。
//
// 今の行き先に結び付いていない（停止中の）割り当ては含めない。まとめての確認に混ぜると、見ていない変更まで
// 承認したことになる。保存で消える接続先と、どちらかの設定で行き先を決められない接続先も含めない。
func (routes plannedRoutes) change(previousAlias, alias string, assignments []routeAssignment) (AuthenticationRouteChange, bool) {
	if !routes.declaredAfter[alias] {
		return AuthenticationRouteChange{}, false
	}
	before, err := routes.service.boundTarget(routes.before, routes.metadataBefore, previousAlias)
	if err != nil {
		return AuthenticationRouteChange{}, false
	}
	from := before.AuthenticationBinding()
	var uses []AuthenticationRouteUse
	for _, assignment := range assignments {
		if assignment.binding == from {
			uses = append(uses, assignment.use)
		}
	}
	if len(uses) == 0 {
		return AuthenticationRouteChange{}, false
	}
	after, err := routes.service.boundTarget(routes.after, routes.metadataAfter, alias)
	if err != nil || after.AuthenticationBinding() == from {
		return AuthenticationRouteChange{}, false
	}
	return AuthenticationRouteChange{
		Alias: alias, Uses: uses, Before: routeSteps(before), After: routeSteps(after),
		previousAlias: previousAlias, from: from, to: after.AuthenticationBinding(),
	}, true
}

// routeSteps は、行き先までに通る順の並びを、画面に出す文字にする。ProxyCommand の本文はシークレットを
// 含みうるので、名前だけにする。
func routeSteps(target sshclient.Target) []string {
	var steps []string
	if target.VPN != "" {
		steps = append(steps, target.VPN)
	}
	for _, hop := range target.Jump {
		steps = append(steps, routeSteps(hop)...)
	}
	if target.ProxyCommand != "" {
		steps = append(steps, "ProxyCommand")
	}
	return append(steps, target.User+"@"+net.JoinHostPort(target.HostName, target.Port))
}

// routeReview は、1 回の保存で確かめる割り当てと、画面の答えである。
type routeReview struct {
	assignments []routeAssignment
	renamed     *secret.AliasRename
	answer      *AuthenticationRouteConfirmation
}

// confirmed は、計画した保存で行き先が変わる割り当てを答えと照らし、使い続けると答えたものを返す。
// 行き先が変わる割り当てがあるのに、その一覧への答えが無ければ AuthenticationRoutesChangedError で断る。
func (review routeReview) confirmed(s *Service, prepared planned) ([]AuthenticationRouteChange, error) {
	changes, err := review.changes(s, prepared)
	if err != nil || len(changes.Connections) == 0 {
		return nil, err
	}
	if review.answer == nil || review.answer.Digest != changes.Digest {
		return nil, &AuthenticationRoutesChangedError{Changes: changes}
	}
	if review.answer.Answer == RouteAnswerStop {
		return nil, nil
	}
	return changes.Connections, nil
}

func (review routeReview) changes(s *Service, prepared planned) (AuthenticationRouteChanges, error) {
	if len(review.assignments) == 0 {
		return AuthenticationRouteChanges{}, nil
	}
	routes, err := s.plannedRoutes(prepared)
	if err != nil {
		return AuthenticationRouteChanges{}, err
	}
	byAlias := map[string][]routeAssignment{}
	var aliases []string
	for _, assignment := range review.assignments {
		if _, listed := byAlias[assignment.alias]; !listed {
			aliases = append(aliases, assignment.alias)
		}
		byAlias[assignment.alias] = append(byAlias[assignment.alias], assignment)
	}
	var connections []AuthenticationRouteChange
	for _, previousAlias := range aliases {
		alias := previousAlias
		if review.renamed != nil && review.renamed.From == previousAlias {
			alias = review.renamed.To
		}
		if change, changed := routes.change(previousAlias, alias, byAlias[previousAlias]); changed {
			connections = append(connections, change)
		}
	}
	return AuthenticationRouteChanges{Digest: routeChangesDigest(connections), Connections: connections}, nil
}

func routeChangesDigest(connections []AuthenticationRouteChange) string {
	digest := sha256.New()
	encoder := json.NewEncoder(digest)
	for _, change := range connections {
		_ = encoder.Encode([]any{change, change.previousAlias, change.from, change.to})
	}
	return hex.EncodeToString(digest.Sum(nil))
}

// verifyConfirmedRoutes は、書く直前の計画でも、確認した割り当ての行き先が確認したときと同じかを確かめる。
func (s *Service) verifyConfirmedRoutes(prepared planned, confirmed []AuthenticationRouteChange) error {
	if len(confirmed) == 0 {
		return nil
	}
	routes, err := s.plannedRoutes(prepared)
	if err != nil {
		return err
	}
	for _, change := range confirmed {
		target, err := s.boundTarget(routes.after, routes.metadataAfter, change.Alias)
		if err != nil {
			return err
		}
		if target.AuthenticationBinding() != change.to {
			return ErrConnectionChanged
		}
	}
	return nil
}

// secretRebinds と startupRebinds は、使い続けると確認した割り当てを、書き込む先ごとに分ける。
func secretRebinds(confirmed []AuthenticationRouteChange) []secret.AuthenticationRebind {
	kinds := []struct {
		use  AuthenticationRouteUse
		kind secret.Kind
	}{{RouteUsePassword, secret.KindPassword}, {RouteUseTOTP, secret.KindTOTP}}
	var rebinds []secret.AuthenticationRebind
	for _, change := range confirmed {
		for _, entry := range kinds {
			if slices.Contains(change.Uses, entry.use) {
				rebinds = append(rebinds, secret.AuthenticationRebind{
					Kind: entry.kind, Alias: change.Alias, From: change.from, To: change.to,
				})
			}
		}
	}
	return rebinds
}

func startupRebinds(confirmed []AuthenticationRouteChange) []snippets.StartupRebind {
	var rebinds []snippets.StartupRebind
	for _, change := range confirmed {
		if slices.Contains(change.Uses, RouteUseStartupSnippet) {
			rebinds = append(rebinds, snippets.StartupRebind{Alias: change.Alias, From: change.from, To: change.to})
		}
	}
	return rebinds
}
