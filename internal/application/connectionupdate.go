package application

import (
	"bytes"
	"errors"
	"path/filepath"
	"slices"
	"strconv"
	"strings"

	"sshc/internal/config"
	"sshc/internal/effective"
	"sshc/internal/keys"
	"sshc/internal/secret"
	"sshc/internal/storage"
	"sshc/internal/validate"
)

var (
	ErrNoConnectionUpdate      = errors.New("connection update makes no change")
	ErrComplexConnectionField  = errors.New("connection field has multiple direct directives")
	ErrUnknownConnectionChange = errors.New("unknown connection field change action")
	ErrUnknownUpdatePassword   = errors.New("unknown connection password update kind")
	ErrUnknownUpdateKeyPhrase  = errors.New("unknown connection key passphrase update kind")
	ErrUnknownUpdateTOTP       = errors.New("unknown connection TOTP update kind")
	ErrPasswordIneligible      = errors.New("connection cannot use a stored password")
)

type KeyPassphraseVerifier interface {
	VerifyPassphrase(keyID string, passphrase []byte) (keys.PassphraseVerification, error)
	RevalidatePassphrase(verification keys.PassphraseVerification) error
}

// SetKeyPassphraseVerifier installs the key-vault boundary used by connection
// saves. Application wiring calls this once before the server begins serving.
func (s *Service) SetKeyPassphraseVerifier(verifier KeyPassphraseVerifier) {
	s.keyPassphrases = verifier
}

type ConnectionChangeAction string

const (
	ConnectionChangeSet     ConnectionChangeAction = "set"
	ConnectionChangeInherit ConnectionChangeAction = "inherit"
)

type ConnectionStringChange struct {
	Action ConnectionChangeAction `json:"action"`
	Value  string                 `json:"value,omitempty"`
}

type ConnectionPortChange struct {
	Action ConnectionChangeAction `json:"action"`
	Value  int                    `json:"value,omitempty"`
}

type ConnectionIdentityFileChange struct {
	Action ConnectionChangeAction `json:"action"`
	KeyID  string                 `json:"keyId,omitempty"`
}

type UpdateConnectionPasswordKind string

const (
	UpdatePasswordUnchanged UpdateConnectionPasswordKind = "unchanged"
	UpdatePasswordDedicated UpdateConnectionPasswordKind = "dedicated_password"
	UpdatePasswordSaved     UpdateConnectionPasswordKind = "saved_password"
	UpdatePasswordNewShared UpdateConnectionPasswordKind = "new_shared_password"
	UpdatePasswordRebind    UpdateConnectionPasswordKind = "confirm_route"
	UpdatePasswordRemove    UpdateConnectionPasswordKind = "remove"
)

type UpdateConnectionPassword struct {
	Kind       UpdateConnectionPasswordKind `json:"kind"`
	Password   string                       `json:"password,omitempty"`
	Credential string                       `json:"credential,omitempty"`
}

type UpdateConnectionKeyPassphraseKind string

const (
	UpdateKeyPassphraseUnchanged    UpdateConnectionKeyPassphraseKind = "unchanged"
	UpdateKeyPassphraseSetDedicated UpdateConnectionKeyPassphraseKind = "set_dedicated"
)

type UpdateConnectionKeyPassphrase struct {
	Kind       UpdateConnectionKeyPassphraseKind `json:"kind"`
	KeyID      string                            `json:"keyId,omitempty"`
	Passphrase string                            `json:"passphrase,omitempty"`
}

type UpdateConnectionTOTPKind string

const (
	UpdateTOTPUnchanged UpdateConnectionTOTPKind = "unchanged"
	UpdateTOTPSaved     UpdateConnectionTOTPKind = "saved_totp"
	UpdateTOTPRebind    UpdateConnectionTOTPKind = "confirm_route"
	UpdateTOTPRemove    UpdateConnectionTOTPKind = "remove"
)

type UpdateConnectionTOTP struct {
	Kind       UpdateConnectionTOTPKind `json:"kind"`
	Credential string                   `json:"credential,omitempty"`
}

type UpdateConnectionRequest struct {
	Identity     HostIdentity                  `json:"identity"`
	Base         string                        `json:"base"`
	HostName     *ConnectionStringChange       `json:"hostName,omitempty"`
	User         *ConnectionStringChange       `json:"user,omitempty"`
	Port         *ConnectionPortChange         `json:"port,omitempty"`
	IdentityFile *ConnectionIdentityFileChange `json:"identityFile,omitempty"`
	// ProxyJump は、経由する接続先（ProxyJump の値）である。直接つなぐなら none。
	ProxyJump *ConnectionStringChange `json:"proxyJump,omitempty"`
	// VPN は、この接続を通す VPN プロファイルの名前である。空なら VPN を使わない。nil なら変えない。
	VPN           *string                       `json:"vpn,omitempty"`
	Password      UpdateConnectionPassword      `json:"password"`
	KeyPassphrase UpdateConnectionKeyPassphrase `json:"keyPassphrase"`
	TOTP          UpdateConnectionTOTP          `json:"totp"`
	// AuthenticationRoutes は、行き先が変わる割り当ての一覧を見せた確認への答えである。この接続先のパスワードと
	// TOTP は、Password と TOTP で変えないときだけ一覧に入る。
	AuthenticationRoutes *AuthenticationRouteConfirmation `json:"authenticationRoutes,omitempty"`
}

// UpdateConnection changes the small, stable connection form. The browser
// names semantic fields; line numbers are derived against the exact base file
// here so a sparse block can add a value and a direct value can return to
// inheritance without letting the client target another line.
func (s *Service) UpdateConnection(
	inventory *keys.Inventory,
	request UpdateConnectionRequest,
) (SaveResult, error) {
	passwordUnchanged := request.Password.Kind == "" || request.Password.Kind == UpdatePasswordUnchanged
	keyPassphraseUnchanged := request.KeyPassphrase.Kind == "" || request.KeyPassphrase.Kind == UpdateKeyPassphraseUnchanged
	totpUnchanged := request.TOTP.Kind == "" || request.TOTP.Kind == UpdateTOTPUnchanged
	if !keyPassphraseUnchanged && request.KeyPassphrase.Kind != UpdateKeyPassphraseSetDedicated {
		return SaveResult{}, ErrUnknownUpdateKeyPhrase
	}
	if !totpUnchanged && request.TOTP.Kind != UpdateTOTPSaved && request.TOTP.Kind != UpdateTOTPRebind && request.TOTP.Kind != UpdateTOTPRemove {
		return SaveResult{}, ErrUnknownUpdateTOTP
	}

	// Plan before inspecting policy so a stale base remains a conflict rather
	// than being masked by the authentication state of newer disk contents.
	assignments, err := s.routeAssignments()
	if err != nil {
		return SaveResult{}, err
	}
	s.saveMutex.Lock()
	prepared, changed, confirmed, err := s.reviewConnectionUpdate(inventory, request, assignments)
	s.saveMutex.Unlock()
	if err != nil {
		return SaveResult{}, err
	}

	passwordCleanup := prepared.explicitIdentityFile && passwordUnchanged
	if passwordUnchanged && keyPassphraseUnchanged && totpUnchanged && !passwordCleanup && len(confirmed) == 0 {
		if !changed {
			return SaveResult{}, ErrNoConnectionUpdate
		}
		s.saveMutex.Lock()
		defer s.saveMutex.Unlock()
		prepared, changed, err = s.planConnectionUpdate(inventory, request)
		if err != nil {
			return SaveResult{}, err
		}
		if !changed {
			return SaveResult{}, ErrNoConnectionUpdate
		}
		result, err := s.commitPlannedRequest(prepared, s.requestFor(prepared))
		if err != nil {
			return SaveResult{}, err
		}
		return s.connectionUpdateResult(result, prepared), nil
	}
	vault := s.vault
	if vault == nil {
		return SaveResult{}, secret.ErrNoVault
	}
	mutation := secret.ConnectionSecretsMutation{}
	if passwordCleanup {
		mutation.Password = &secret.PasswordMutation{
			Kind: secret.PasswordMutationRemove, Alias: request.Identity.Alias,
		}
	} else if !passwordUnchanged {
		passwordMutation, err := passwordMutationForUpdate(request, prepared.authenticationBinding)
		if err != nil {
			return SaveResult{}, err
		}
		mutation.Password = &passwordMutation
	}
	var verification *keys.PassphraseVerification
	if !keyPassphraseUnchanged {
		if s.keyPassphrases == nil {
			return SaveResult{}, ErrInvalidIdentityFile
		}
		verified, err := s.keyPassphrases.VerifyPassphrase(
			request.KeyPassphrase.KeyID, []byte(request.KeyPassphrase.Passphrase),
		)
		if err != nil {
			return SaveResult{}, err
		}
		verification = &verified
		mutation.KeyPassphrase = &secret.KeyPassphraseMutation{
			RelativePath: verified.RelativePath,
			Passphrase:   request.KeyPassphrase.Passphrase,
		}
	}
	if !totpUnchanged {
		mutation.TOTP = &secret.TOTPMutation{
			Kind:       secret.TOTPMutationKind(request.TOTP.Kind),
			Alias:      request.Identity.Alias,
			Credential: request.TOTP.Credential,
			Binding:    prepared.authenticationBinding,
		}
	}

	transition := sealedTransition{secrets: mutation}
	transition.confirmRoutes(confirmed)
	var updated SaveResult
	_, err = s.commitSealed(vault, transition, func(sealed []storage.Change) (storage.Result, error) {
		s.saveMutex.Lock()
		defer s.saveMutex.Unlock()
		prepared, changed, planErr := s.planConnectionUpdate(inventory, request)
		if planErr != nil {
			return storage.Result{}, planErr
		}
		if mutation.Password != nil && mutation.Password.Kind != secret.PasswordMutationRemove &&
			prepared.authenticationBinding != mutation.Password.Binding {
			return storage.Result{}, ErrConnectionChanged
		}
		if mutation.TOTP != nil && mutation.TOTP.Kind != secret.TOTPMutationRemove &&
			prepared.authenticationBinding != mutation.TOTP.Binding {
			return storage.Result{}, ErrConnectionChanged
		}
		if setsIneligiblePassword(prepared, request) {
			return storage.Result{}, ErrPasswordIneligible
		}
		if validationErr := s.validateConnectionKeyPassphrase(prepared, request, verification); validationErr != nil {
			return storage.Result{}, validationErr
		}
		if routeErr := s.verifyConfirmedRoutes(prepared, confirmed); routeErr != nil {
			return storage.Result{}, routeErr
		}
		if len(sealed) == 0 && !changed {
			return storage.Result{}, ErrNoConnectionUpdate
		}
		storageRequest := s.requestFor(prepared)
		var result storage.Result
		var commitErr error
		if len(sealed) == 0 {
			result, commitErr = s.commitPlannedRequest(prepared, storageRequest)
		} else {
			storageRequest.Changes = append(storageRequest.Changes, sealed...)
			result, commitErr = s.commitAtomicPlannedRequest(prepared, storageRequest)
		}
		if commitErr != nil {
			return storage.Result{}, commitErr
		}
		updated = s.connectionUpdateResult(result, prepared)
		return result, nil
	})
	if err != nil {
		return SaveResult{}, err
	}
	return updated, nil
}

// reviewConnectionUpdate は、基本設定の保存を計画し、行き先が変わる割り当てを答えと照らす。
//
// この接続先のパスワードと TOTP は、要求が値か割り当てを変えるとき（消す、別のものにする、結び直す）と、
// 秘密鍵を選んでパスワードの割り当てが消えるときは、その変更が決めるので一覧に入れない。
func (s *Service) reviewConnectionUpdate(
	inventory *keys.Inventory, request UpdateConnectionRequest, assignments []routeAssignment,
) (planned, bool, []AuthenticationRouteChange, error) {
	prepared, changed, err := s.planConnectionUpdate(inventory, request)
	if err != nil {
		return planned{}, false, nil, err
	}
	if setsIneligiblePassword(prepared, request) {
		return planned{}, false, nil, ErrPasswordIneligible
	}
	decided := map[AuthenticationRouteUse]bool{
		RouteUsePassword: prepared.explicitIdentityFile ||
			(request.Password.Kind != "" && request.Password.Kind != UpdatePasswordUnchanged),
		RouteUseTOTP: request.TOTP.Kind != "" && request.TOTP.Kind != UpdateTOTPUnchanged,
	}
	open := slices.DeleteFunc(slices.Clone(assignments), func(assignment routeAssignment) bool {
		return assignment.alias == request.Identity.Alias && decided[assignment.use]
	})
	confirmed, err := routeReview{assignments: open, answer: request.AuthenticationRoutes}.confirmed(s, prepared)
	return prepared, changed, confirmed, err
}

func (s *Service) validateConnectionKeyPassphrase(
	prepared planned,
	request UpdateConnectionRequest,
	verification *keys.PassphraseVerification,
) error {
	if verification == nil {
		return nil
	}
	if verification.KeyID != request.KeyPassphrase.KeyID {
		return ErrInvalidIdentityFile
	}
	absolute, err := AbsolutePath(s.workspace.Root(), request.Identity.Path)
	if err != nil {
		return err
	}
	contents := []byte(request.Base)
	for _, change := range prepared.changes {
		if filepath.Clean(change.Path) == filepath.Clean(absolute) {
			contents = change.Contents
			break
		}
	}
	file := config.Parse(contents)
	block, ok := FindHostBlock(file, request.Identity.Alias)
	if !ok {
		return ErrInvalidIdentityFile
	}
	identityFiles := make([]string, 0, 1)
	for index := block.Start; index < block.End && index < len(file.Lines); index++ {
		line := file.Lines[index]
		if line.Kind != config.LineDirective || !strings.EqualFold(line.Keyword, "IdentityFile") {
			continue
		}
		values := line.Values()
		if len(values) != 1 {
			return ErrInvalidIdentityFile
		}
		identityFiles = append(identityFiles, values[0])
	}
	want := "~/.ssh/" + filepath.ToSlash(verification.RelativePath)
	if len(identityFiles) != 1 || identityFiles[0] != want {
		return ErrInvalidIdentityFile
	}
	return s.keyPassphrases.RevalidatePassphrase(*verification)
}

func passwordMutationForUpdate(request UpdateConnectionRequest, binding string) (secret.PasswordMutation, error) {
	kind := secret.PasswordMutationKind("")
	switch request.Password.Kind {
	case UpdatePasswordDedicated:
		kind = secret.PasswordMutationDedicated
	case UpdatePasswordSaved:
		kind = secret.PasswordMutationSaved
	case UpdatePasswordNewShared:
		kind = secret.PasswordMutationNewShared
	case UpdatePasswordRebind:
		kind = secret.PasswordMutationRebind
	case UpdatePasswordRemove:
		kind = secret.PasswordMutationRemove
	default:
		return secret.PasswordMutation{}, ErrUnknownUpdatePassword
	}
	return secret.PasswordMutation{
		Kind: kind, Alias: request.Identity.Alias,
		Credential: request.Password.Credential, Password: request.Password.Password,
		Binding: binding,
	}, nil
}

func (s *Service) connectionUpdateResult(result storage.Result, prepared planned) SaveResult {
	vaultPath := filepath.Clean(filepath.Join(s.workspace.Root(), filepath.FromSlash(secret.WorkspacePath)))
	written := make([]string, 0, len(result.Written))
	for _, path := range result.Written {
		if filepath.Clean(path) == vaultPath {
			continue
		}
		written = append(written, s.displayPath(path))
	}
	return SaveResult{TransactionID: result.ID, Written: written, Preview: prepared.preview, UndoSeconds: s.undoSecondsFor(prepared.operation)}
}

// setsIneligiblePassword は、パスワードを使えない接続にパスワードを設定しようとして
// いるかを返す。IdentityFile を直接書いた接続と、PasswordAuthentication を切った接続は
// パスワードを使えない。保存済みのパスワードを消すことは、どの接続でもできる。
func setsIneligiblePassword(prepared planned, request UpdateConnectionRequest) bool {
	switch request.Password.Kind {
	case "", UpdatePasswordUnchanged, UpdatePasswordRemove:
		return false
	}
	return prepared.explicitIdentityFile || prepared.passwordAuthenticationOff
}

// planConnectionUpdate は、設定ファイルの編集と VPN の付け替えを 1 つのトランザクションに組み立てる。
// 認証情報の結び付けの値は、付け替えたあとの VPN で作る。先に VPN だけを保存すると、保存済みのパスワードは
// ユーザーが確かめ直すまで停止中になるためである。
func (s *Service) planConnectionUpdate(inventory *keys.Inventory, request UpdateConnectionRequest) (planned, bool, error) {
	stored, precondition, err := s.metadata.Load()
	if err != nil {
		return planned{}, false, err
	}
	metadata, vpnChanged, err := withConnectionVPN(stored, request.Identity, request.VPN)
	if err != nil {
		return planned{}, false, err
	}
	prepared, fieldsChanged, err := s.planConnectionFields(inventory, request, metadata)
	if err != nil || !vpnChanged {
		return prepared, fieldsChanged, err
	}
	if err := s.metadata.EnsureDirectory(); err != nil {
		return planned{}, false, err
	}
	change, err := s.metadata.Change(metadata, precondition)
	if err != nil {
		return planned{}, false, err
	}
	if err := s.addChange(&prepared, change); err != nil {
		return planned{}, false, err
	}
	return prepared, true, nil
}

// planConnectionFields は、設定ファイルの編集を組み立てる。metadata は、この保存のあとの metadata で、
// 結び付けの値に入れる VPN プロファイルを読むためだけに使う。
func (s *Service) planConnectionFields(inventory *keys.Inventory, request UpdateConnectionRequest, metadata Metadata) (planned, bool, error) {
	if err := ValidateAlias(request.Identity.Alias); err != nil {
		return planned{}, false, err
	}
	graph, err := s.resolve()
	if err != nil {
		return planned{}, false, err
	}
	absolute, err := AbsolutePath(s.workspace.Root(), request.Identity.Path)
	if err != nil {
		return planned{}, false, err
	}
	if _, err := s.workspace.ResolveForWrite(absolute); err != nil {
		return planned{}, false, err
	}
	node, reached := graph.Nodes[absolute]
	if !reached || node.File == nil {
		return planned{}, false, ErrHostNotFound
	}
	if !node.Editable {
		return planned{}, false, ErrNotEditable
	}
	if _, ok := FindHostBlock(node.File, request.Identity.Alias); !ok {
		return planned{}, false, ErrHostNotFound
	}
	base := []byte(request.Base)
	current := node.File.Render()
	if !bytes.Equal(base, current) {
		return planned{}, false, &ConflictError{Report: BuildConflictReport(
			request.Identity.Path, base, current, base,
		)}
	}
	file := config.Parse(base)
	block, ok := FindHostBlock(file, request.Identity.Alias)
	if !ok {
		return planned{}, false, ErrHostNotFound
	}

	edits := make([]FieldEdit, 0, 5)
	appendEdit := func(keyword string, action ConnectionChangeAction, values []string) error {
		edit, changed, editErr := connectionFieldEdit(file, block, keyword, action, values)
		if editErr != nil {
			return editErr
		}
		if changed {
			edits = append(edits, edit)
		}
		return nil
	}
	if request.HostName != nil {
		if request.HostName.Action == ConnectionChangeSet {
			if err := validate.Hostname(request.HostName.Value); err != nil {
				return planned{}, false, err
			}
		}
		if err := appendEdit("HostName", request.HostName.Action, []string{request.HostName.Value}); err != nil {
			return planned{}, false, err
		}
	}
	if request.User != nil {
		if request.User.Action == ConnectionChangeSet {
			if request.User.Value == "" {
				return planned{}, false, ErrInvalidConnectionUser
			}
			if err := validateConnectionUser(request.User.Value); err != nil {
				return planned{}, false, err
			}
		}
		if err := appendEdit("User", request.User.Action, []string{request.User.Value}); err != nil {
			return planned{}, false, err
		}
	}
	if request.Port != nil {
		if request.Port.Action == ConnectionChangeSet {
			if err := validate.Port(request.Port.Value); err != nil {
				return planned{}, false, err
			}
		}
		if err := appendEdit("Port", request.Port.Action, []string{strconv.Itoa(request.Port.Value)}); err != nil {
			return planned{}, false, err
		}
	}
	if request.ProxyJump != nil {
		if request.ProxyJump.Action == ConnectionChangeSet {
			if err := validateProxyJump(request.Identity.Alias, request.ProxyJump.Value); err != nil {
				return planned{}, false, err
			}
		}
		if err := appendEdit("ProxyJump", request.ProxyJump.Action, []string{request.ProxyJump.Value}); err != nil {
			return planned{}, false, err
		}
	}
	if request.IdentityFile != nil {
		value := ""
		if request.IdentityFile.Action == ConnectionChangeSet {
			value, err = s.identityFileForCreate(inventory, request.IdentityFile.KeyID)
			if err != nil {
				return planned{}, false, err
			}
		}
		if err := appendEdit("IdentityFile", request.IdentityFile.Action, []string{value}); err != nil {
			return planned{}, false, err
		}
	}

	if len(edits) == 0 {
		prepared := planned{
			operation: "connection.update", base: map[string][]byte{filepath.Clean(absolute): base},
			baseline: diagnosticBaseline(graph), preview: SavePreview{Operation: "connection.update", Diffs: []FileDiff{}},
		}
		_, prepared.explicitIdentityFile = directIdentityFile(file, block)
		_, prepared.passwordAuthenticationOff = passwordAuthenticationDisabled(
			effective.Resolve(graph, request.Identity.Alias, s.localFacts()))
		prepared.authenticationBinding, err = s.passwordBindingForGraph(graph, metadata, request.Identity.Alias)
		if err != nil {
			return planned{}, false, err
		}
		return prepared, false, s.verifyConnectionUpdateBase(absolute, request.Identity.Path, base, base)
	}
	if err := ApplyFieldEdits(file, block, edits); err != nil {
		return planned{}, false, err
	}
	updated := file.Render()
	if err := s.verifyConnectionUpdateBase(absolute, request.Identity.Path, base, updated); err != nil {
		return planned{}, false, err
	}
	prepared := planned{
		operation: "connection.update",
		changes: []storage.Change{{
			Path: absolute, Contents: updated,
			Precondition: storage.Precondition{Exists: true, Digest: storage.Digest(base)},
		}},
		base:     map[string][]byte{filepath.Clean(absolute): base},
		baseline: diagnosticBaseline(graph),
		preview: SavePreview{
			Operation: "connection.update",
			Diffs:     []FileDiff{BuildFileDiff(request.Identity.Path, base, updated)},
		},
	}
	after, err := s.resolveWith(map[string][]byte{filepath.Clean(absolute): updated})
	if err != nil {
		return planned{}, false, err
	}
	// 直したブロックの値は、そのブロックのどの接続名にも効く。
	prepared.preview.Effective = s.effectivePreview(graph, after, appendUnrenamed(nil, concreteAliases(block.Patterns)...))
	updatedBlock, ok := FindHostBlock(file, request.Identity.Alias)
	if !ok {
		return planned{}, false, ErrHostNotFound
	}
	_, prepared.explicitIdentityFile = directIdentityFile(file, updatedBlock)
	_, prepared.passwordAuthenticationOff = passwordAuthenticationDisabled(
		effective.Resolve(after, request.Identity.Alias, s.localFacts()))
	prepared.authenticationBinding, err = s.passwordBindingForGraph(after, metadata, request.Identity.Alias)
	if err != nil {
		return planned{}, false, err
	}
	return prepared, true, nil
}

func (s *Service) verifyConnectionUpdateBase(absolute, relative string, base, updated []byte) error {
	disk, exists, err := s.readFile(absolute)
	if err != nil {
		return err
	}
	if !exists || !bytes.Equal(base, disk) {
		return &ConflictError{Report: BuildConflictReport(relative, base, disk, updated)}
	}
	return nil
}

func connectionFieldEdit(
	file *config.File,
	block config.Block,
	keyword string,
	action ConnectionChangeAction,
	values []string,
) (FieldEdit, bool, error) {
	if action != ConnectionChangeSet && action != ConnectionChangeInherit {
		return FieldEdit{}, false, ErrUnknownConnectionChange
	}
	lines := make([]int, 0, 1)
	for index := block.Start; index < block.End && index < len(file.Lines); index++ {
		line := file.Lines[index]
		if line.Kind == config.LineDirective && strings.EqualFold(line.Keyword, keyword) {
			lines = append(lines, index+1)
		}
	}
	if len(lines) > 1 {
		return FieldEdit{}, false, ErrComplexConnectionField
	}
	if action == ConnectionChangeInherit {
		if len(lines) == 0 {
			return FieldEdit{}, false, nil
		}
		return FieldEdit{Action: ActionRemove, Line: lines[0]}, true, nil
	}
	if len(lines) == 0 {
		return FieldEdit{Action: ActionAdd, Keyword: keyword, Values: values}, true, nil
	}
	if slices.Equal(file.Lines[lines[0]-1].Values(), values) {
		return FieldEdit{}, false, nil
	}
	return FieldEdit{Action: ActionSet, Line: lines[0], Values: values}, true, nil
}
