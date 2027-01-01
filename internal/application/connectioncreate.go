package application

import (
	"errors"
	"io/fs"
	"path"
	"path/filepath"
	"slices"
	"strconv"
	"unicode"

	"sshc/internal/config"
	"sshc/internal/effective"
	"sshc/internal/keys"
	"sshc/internal/platform/nativepath"
	"sshc/internal/secret"
	"sshc/internal/storage"
	"sshc/internal/validate"
)

var (
	ErrInvalidConnectionUser       = errors.New("user contains whitespace or control characters")
	ErrInvalidIdentityFile         = errors.New("identity file must name an inventoried private key")
	ErrConnectionDestinationExists = errors.New("the connection destination file already exists")
	ErrUnknownCreateAuthentication = errors.New("unknown connection authentication kind")
	ErrConnectionChanged           = errors.New("connection authentication destination changed while saving")
	// ErrInvalidProxyJump は、踏み台に使えない値を渡したことを表す。sshc が読めない書き方と、
	// その接続自身を経由する値がこれに当たる。
	ErrInvalidProxyJump = errors.New("the jump host is not a usable ProxyJump value")
)

// CreateAuthenticationKind identifies the one source of authentication a new
// connection uses. Passwords are written only to the encrypted vault; private
// keys are represented in ssh_config by an IdentityFile directive. A connection
// that asks on connecting has neither, so the terminal asks for the password.
type CreateAuthenticationKind string

const (
	CreateAuthenticationDedicatedPassword CreateAuthenticationKind = "dedicated_password"
	CreateAuthenticationSavedPassword     CreateAuthenticationKind = "saved_password"
	CreateAuthenticationNewSharedPassword CreateAuthenticationKind = "new_shared_password"
	CreateAuthenticationIdentityFile      CreateAuthenticationKind = "identity_file"
	CreateAuthenticationAskOnConnect      CreateAuthenticationKind = "ask_on_connect"
)

type CreateAuthentication struct {
	Kind       CreateAuthenticationKind `json:"kind"`
	Password   string                   `json:"password,omitempty"`
	Credential string                   `json:"credential,omitempty"`
	KeyID      string                   `json:"keyId,omitempty"`
}

type CreateConnectionRequest struct {
	Alias    string `json:"alias"`
	Group    string `json:"group,omitempty"`
	HostName string `json:"hostName"`
	User     string `json:"user,omitempty"`
	Port     *int   `json:"port,omitempty"`
	// ProxyJump は、経由する接続先（ProxyJump の値）である。グループの既定の踏み台を受け継がずに直接つなぐときは none、
	// 空なら行を書かない。
	ProxyJump string `json:"proxyJump,omitempty"`
	// VPN は、この接続を通す VPN プロファイルの名前である。空なら VPN を使わない。
	VPN            string               `json:"vpn,omitempty"`
	Authentication CreateAuthentication `json:"authentication"`
	// AuthenticationRoutes は、行き先が変わる割り当ての一覧を見せた確認への答えである。作る名前を踏み台にしている
	// 接続先は、作ると行き先が変わる。
	AuthenticationRoutes *AuthenticationRouteConfirmation `json:"authenticationRoutes,omitempty"`
}

type CreateConnectionResult struct {
	TransactionID string       `json:"transactionId"`
	Identity      HostIdentity `json:"identity"`
	Preview       SavePreview  `json:"preview"`
}

// CreateConnection creates a complete Host block and, for password modes, the
// matching vault assignment in the same journalled storage transaction.
func (s *Service) CreateConnection(
	inventory *keys.Inventory,
	request CreateConnectionRequest,
) (CreateConnectionResult, error) {
	if err := validateCreateConnectionRequest(request); err != nil {
		return CreateConnectionResult{}, err
	}
	var identity HostIdentity
	commit := reviewedCommit{
		answer: request.AuthenticationRoutes,
		plan: func() (planned, error) {
			prepared, created, err := s.planCreateConnection(inventory, request)
			identity = created
			return prepared, err
		},
	}
	if request.Authentication.storesPassword() {
		if err := s.requireUnlockedVault(); err != nil {
			return CreateConnectionResult{}, err
		}
		commit.decided = func(assignment routeAssignment) bool {
			return assignment.alias == request.Alias && assignment.use == RouteUsePassword
		}
		commit.sealed = func(prepared planned) sealedTransition {
			mutation := passwordMutationForCreate(request, prepared.authenticationBinding)
			return sealedTransition{secrets: secret.ConnectionSecretsMutation{Password: &mutation}}
		}
		commit.unchanged = func(first, replanned planned) error {
			if replanned.authenticationBinding != first.authenticationBinding {
				return ErrConnectionChanged
			}
			return nil
		}
	}
	prepared, result, err := s.commitReviewed(commit)
	if err != nil {
		return CreateConnectionResult{}, err
	}
	return CreateConnectionResult{TransactionID: result.ID, Identity: identity, Preview: prepared.preview}, nil
}

// storesPassword は、作る接続先のパスワードを Vault に書く指定かを返す。
func (authentication CreateAuthentication) storesPassword() bool {
	switch authentication.Kind {
	case CreateAuthenticationDedicatedPassword, CreateAuthenticationSavedPassword, CreateAuthenticationNewSharedPassword:
		return true
	default:
		return false
	}
}

// requireUnlockedVault は、Vault に書ける状態でなければ、その理由を返す。
func (s *Service) requireUnlockedVault() error {
	if s.vault == nil {
		return secret.ErrNoVault
	}
	exists, err := s.vault.Exists()
	if err != nil {
		return err
	}
	if !exists {
		return secret.ErrNoVault
	}
	if !s.vault.Unlocked() {
		return secret.ErrLocked
	}
	return nil
}

func validateCreateConnectionRequest(request CreateConnectionRequest) error {
	if err := ValidateNewAlias(request.Alias); err != nil {
		return err
	}
	if err := validate.Hostname(request.HostName); err != nil {
		return err
	}
	if err := validateConnectionUser(request.User); err != nil {
		return err
	}
	port := 22
	if request.Port != nil {
		port = *request.Port
	}
	if err := validate.Port(port); err != nil {
		return err
	}
	if request.ProxyJump != "" {
		if err := validateProxyJump(request.Alias, request.ProxyJump); err != nil {
			return err
		}
	}
	switch request.Authentication.Kind {
	case CreateAuthenticationDedicatedPassword,
		CreateAuthenticationSavedPassword,
		CreateAuthenticationNewSharedPassword,
		CreateAuthenticationIdentityFile,
		CreateAuthenticationAskOnConnect:
		return nil
	default:
		return ErrUnknownCreateAuthentication
	}
}

func validateConnectionUser(user string) error {
	if user == "" {
		return nil
	}
	for _, character := range user {
		if unicode.IsSpace(character) || unicode.IsControl(character) {
			return ErrInvalidConnectionUser
		}
	}
	return nil
}

func passwordMutationForCreate(request CreateConnectionRequest, binding string) secret.PasswordMutation {
	kind := secret.PasswordMutationDedicated
	switch request.Authentication.Kind {
	case CreateAuthenticationSavedPassword:
		kind = secret.PasswordMutationSaved
	case CreateAuthenticationNewSharedPassword:
		kind = secret.PasswordMutationNewShared
	}
	return secret.PasswordMutation{
		Kind:       kind,
		Alias:      request.Alias,
		Credential: request.Authentication.Credential,
		Password:   request.Authentication.Password,
		Binding:    binding,
	}
}

func (s *Service) planCreateConnection(
	inventory *keys.Inventory,
	request CreateConnectionRequest,
) (planned, HostIdentity, error) {
	graph, err := s.resolve()
	if err != nil {
		return planned{}, HostIdentity{}, err
	}
	if err := refuseTakenAlias(graph, "", request.Alias); err != nil {
		return planned{}, HostIdentity{}, err
	}

	port, err := s.portForCreate(request)
	if err != nil {
		return planned{}, HostIdentity{}, err
	}
	identityFile := ""
	if request.Authentication.Kind == CreateAuthenticationIdentityFile {
		identityFile, err = s.identityFileForCreate(inventory, request.Authentication.KeyID)
		if err != nil {
			return planned{}, HostIdentity{}, err
		}
	}
	values := hostBlockValues{
		alias: request.Alias, hostName: request.HostName, user: request.User, port: port,
		proxyJump: request.ProxyJump, identityFile: identityFile,
	}
	block, err := createHostBlock(values, "\n")
	if err != nil {
		return planned{}, HostIdentity{}, err
	}

	relative := entryFileName
	absolute := s.entryPath
	var previous []byte
	var exists bool
	var directories []string
	if request.Group != "" {
		if !slices.Contains(s.declaredGroups(graph), request.Group) {
			return planned{}, HostIdentity{}, ErrGroupNotDeclared
		}
		relative = path.Join(GroupDirectory(request.Group), GroupFileName(request.Alias))
		absolute = filepath.Join(s.workspace.Root(), filepath.FromSlash(relative))
		previous, exists, err = s.readFile(absolute)
		if err != nil {
			return planned{}, HostIdentity{}, err
		}
		if exists {
			return planned{}, HostIdentity{}, ErrConnectionDestinationExists
		}
		directories = []string{filepath.Dir(absolute)}
	} else {
		previous, exists, err = s.readFile(absolute)
		if err != nil {
			return planned{}, HostIdentity{}, err
		}
		file := config.Parse(previous)
		block, err = createHostBlock(values, dominantEnding(file))
		if err != nil {
			return planned{}, HostIdentity{}, err
		}
		insertConnectionBlock(file, block.Lines)
		block = file
	}
	updated := block.Render()

	precondition := preconditionFor(previous, exists)
	cleaned := filepath.Clean(absolute)
	prepared := planned{
		operation:   "connection.create",
		changes:     []storage.Change{{Path: absolute, Contents: updated, Precondition: precondition}},
		directories: directories,
		base:        map[string][]byte{cleaned: previous},
		baseline:    diagnosticBaseline(graph),
		preview: SavePreview{
			Operation: "connection.create",
			Diffs:     []FileDiff{BuildFileDiff(relative, diskOrNil(previous, exists), updated)},
		},
	}

	identity := HostIdentity{Path: relative, Alias: request.Alias}
	metadata, err := s.stageCreatedConnectionMetadata(&prepared, identity, request.VPN)
	if err != nil {
		return planned{}, HostIdentity{}, err
	}
	after, err := s.refreshGroupSettings(&prepared, metadata)
	if err != nil {
		return planned{}, HostIdentity{}, err
	}
	prepared.preview.Effective = s.effectivePreview(graph, after, []previewAlias{unrenamed(request.Alias)})
	prepared.authenticationBinding, err = s.passwordBindingForGraph(after, metadata, request.Alias)
	if err != nil {
		return planned{}, HostIdentity{}, err
	}
	return prepared, identity, nil
}

// portForCreate は、作る接続先の Host ブロックに書くポートを返す。ポートが空欄で、グループか親のグループに既定のポートが
// あるか、`Host *` や Match に書いた Port が接続先に効くなら、空を返す。接続先のファイルは groups.sshc.conf より先に読まれ、
// 作るブロックは `Host *` や Match の上に入る（insertConnectionBlock）ので、22 を書くと、どちらの Port も効かない。
func (s *Service) portForCreate(request CreateConnectionRequest) (string, error) {
	if request.Port != nil {
		return strconv.Itoa(*request.Port), nil
	}
	metadata, _, err := s.metadata.Load()
	if err != nil {
		return "", err
	}
	if hasGroupDefault(metadata, request.Group, "Port") {
		return "", nil
	}
	entry, _, err := s.readFile(s.entryPath)
	if err != nil {
		return "", err
	}
	// `Match host` は HostName で決まるので、ポートのほかを書いたブロックを入れた設定で確かめる。
	file := config.Parse(entry)
	block, err := createHostBlock(hostBlockValues{
		alias: request.Alias, hostName: request.HostName, user: request.User,
	}, dominantEnding(file))
	if err != nil {
		return "", err
	}
	insertConnectionBlock(file, block.Lines)
	graph, err := s.resolveOverlay(map[string][]byte{filepath.Clean(s.entryPath): file.Render()}, nil)
	if err != nil {
		return "", err
	}
	resolution := effective.Resolve(graph, request.Alias, s.localFacts())
	writesPort := func(accepted effective.Accepted) bool { return config.EqualKeyword(accepted.Keyword, "Port") }
	if slices.ContainsFunc(resolution.Accepted, writesPort) {
		return "", nil
	}
	return effective.DefaultPort, nil
}

// hostBlockValues は、新しい接続の Host ブロックに書く値である。
type hostBlockValues struct {
	alias    string
	hostName string
	// user が空なら、User の行を書かない。
	user string
	// port が空なら、Port の行を書かない。
	port string
	// proxyJump が空なら、ProxyJump の行を書かない。
	proxyJump string
	// identityFile が空なら、IdentityFile の行を書かない。
	identityFile string
}

// createHostBlock は、values から Host ブロックを作る。行の終わりは ending にそろえる。
func createHostBlock(values hostBlockValues, ending string) (*config.File, error) {
	lines := make([]config.Line, 0, 6)
	appendLine := func(indent, keyword string, arguments ...string) error {
		line, err := buildLine(indent, keyword, arguments, ending)
		if err != nil {
			return err
		}
		lines = append(lines, line)
		return nil
	}
	if err := appendLine("", "Host", values.alias); err != nil {
		return nil, err
	}
	if err := appendLine("\t", "HostName", values.hostName); err != nil {
		return nil, err
	}
	if values.user != "" {
		if err := appendLine("\t", "User", values.user); err != nil {
			return nil, err
		}
	}
	if values.port != "" {
		if err := appendLine("\t", "Port", values.port); err != nil {
			return nil, err
		}
	}
	if values.proxyJump != "" {
		if err := appendLine("\t", "ProxyJump", values.proxyJump); err != nil {
			return nil, err
		}
	}
	if values.identityFile != "" {
		if err := appendLine("\t", "IdentityFile", values.identityFile); err != nil {
			return nil, err
		}
	}
	return &config.File{Lines: lines}, nil
}

func (s *Service) identityFileForCreate(inventory *keys.Inventory, keyID string) (string, error) {
	if inventory == nil {
		return "", ErrInvalidIdentityFile
	}
	item, ok := inventory.Find(keyID)
	if !ok || item.Kind != keys.KindPrivateKey {
		return "", ErrInvalidIdentityFile
	}
	nativeRelative := filepath.FromSlash(item.RelativePath)
	if filepath.IsAbs(nativeRelative) {
		return "", ErrInvalidIdentityFile
	}
	absolute := filepath.Join(s.workspace.Root(), nativeRelative)
	relative, ok := nativepath.RelativeSlash(s.workspace.Root(), absolute)
	if !ok {
		return "", ErrInvalidIdentityFile
	}
	if _, err := s.workspace.ResolveForWrite(absolute); err != nil {
		return "", ErrInvalidIdentityFile
	}
	info, err := s.workspace.FileSystem().Lstat(absolute)
	if err != nil || info.Mode()&fs.ModeSymlink != 0 || !info.Mode().IsRegular() {
		return "", ErrInvalidIdentityFile
	}
	return "~/.ssh/" + relative, nil
}
