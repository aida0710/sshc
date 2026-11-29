// Package vpnprofile は、VPN プロファイルの作成・更新・改名・削除の手順を持つ。
//
// プロファイルは、metadata.json の設定と Vault のシークレットと、動いているルートの3つに
// またがる。どれか1つだけが変わると、残りが古い名前や古い値を指したまま残る。
// 手順をここに1か所だけ置き、HTTP の handler は入力の検査と応答への変換だけにする。
package vpnprofile

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"

	"sshc/internal/application"
	"sshc/internal/secret"
	"sshc/internal/storage"
	"sshc/internal/vpn"
)

// Configuration は、metadata.json の VPN プロファイルを読み、変更を計画して書く。
// *application.Service が満たす。
type Configuration interface {
	StoredVPNProfile(name string) (application.VPNProfile, error)
	PlanVPNProfileCreate(profile application.VPNProfile) (application.VPNProfileChange, error)
	PlanVPNProfileUpdate(profile application.VPNProfile) (application.VPNProfileChange, error)
	PlanVPNProfileRename(from, to string) (application.VPNProfileChange, error)
	PlanVPNProfileRemove(name string) (application.VPNProfileChange, error)
	CommitVPNProfileChange(change application.VPNProfileChange, vaultChange *storage.Change) (application.SaveResult, error)
}

// Vault は、プロファイルのシークレットを持つ。*secret.Service が満たす。
type Vault interface {
	Exists() (bool, error)
	Unlocked() bool
	VPNSecrets(profile string) (string, error)
	WithVPNSecretsTransaction(
		mutation secret.VPNSecretsMutation,
		commit func(vaultChange *storage.Change) (storage.Result, error),
	) (storage.Result, error)
}

// Routes は、動いているルートを止め、その名前の記録を捨てる。*vpn.Manager が満たす。
type Routes interface {
	Forget(ctx context.Context, name string) error
}

// Dependencies は、Service が使う3つの持ち主である。
type Dependencies struct {
	Configuration Configuration
	Vault         Vault
	Routes        Routes
}

// Service は、プロファイルの手順を持つ。状態を持たないので、同じ持ち主から
// 複数作ってよい。書き込みの整合は、metadata の前提（precondition）と Vault の
// 書き手の直列化が守る。保存済みのシークレットに重ねる更新は、重ねる元のシークレットを直列にした
// あとで読む（secret.VPNSecretsRewrite）。
type Service struct {
	configuration Configuration
	vault         Vault
	routes        Routes
}

// New は、Service を組む。
func New(dependencies Dependencies) *Service {
	return &Service{
		configuration: dependencies.Configuration,
		vault:         dependencies.Vault,
		routes:        dependencies.Routes,
	}
}

// Create は、新しいプロファイルを、シークレットと一緒に1回の書き込みで作る。
//
// 同じ名前のシークレットが Vault に残っていても、必ず送られたもので置き換える。作り直した
// プロファイルに、前のプロファイルのシークレットを黙って引き継がせない。
func (s *Service) Create(profile application.VPNProfile, secrets vpn.SecretsDocument) error {
	change, err := s.configuration.PlanVPNProfileCreate(profile)
	if err != nil {
		return err
	}
	return s.writeSecrets(change, secretsToWrite{profile: profile, secrets: secrets.Secrets()})
}

// Update は、保存済みのプロファイルを置き換える。
//
// シークレットは、送られた項目だけを保存済みのものに重ねる。空の項目は保存済みの値を残す。
// 設定だけを直すときに、シークレットを入れ直させないためである。方式を変えた場合は、
// 前の方式のシークレットを捨てる。sent が nil ならシークレットは送られていない。
//
// 重ねる元のシークレットは、Vault の書き手と直列にしてから読む。同じプロファイルの保存が2つ
// 重なっても（パスワードだけと、事前共有鍵だけ）、どちらの変更も残る。
func (s *Service) Update(profile application.VPNProfile, sent *vpn.SecretsDocument) error {
	change, err := s.configuration.PlanVPNProfileUpdate(profile)
	if err != nil {
		return err
	}
	return s.commitWithVault(change, secret.VPNSecretsMutation{
		Kind: secret.VPNSecretsRewrite, Profile: profile.Name,
		Rewrite: func(current string, exists bool) (string, error) {
			stored := vpn.Secrets{}
			if exists {
				read, err := vpn.DecodeSecrets(current)
				if err != nil {
					return "", err
				}
				stored = read
			}
			merged := stored.Document()
			if sent != nil {
				merged = overlaySecrets(merged, *sent)
			}
			return encodeOwnSecrets(secretsToWrite{profile: profile, secrets: merged.Secrets()})
		},
	})
}

// Rename は、プロファイルの名前を変える。設定・シークレット・接続の紐付けを1回で書く。
//
// 動いているルートはコンテナの名前も変わるので、書いたあとで止める。名前の形式、
// 重複、Vault のロックの解除を確かめて断る場合は、使っているルートを落とさない。
func (s *Service) Rename(ctx context.Context, from, to string) error {
	if from == to {
		// 名前が変わらなくても、無い名前の改名は成功にしない。
		_, err := s.configuration.StoredVPNProfile(from)
		return err
	}
	change, err := s.configuration.PlanVPNProfileRename(from, to)
	if err != nil {
		return err
	}
	if err := s.requireUnlockedVault(); err != nil {
		return err
	}
	if err := s.commitWithVault(change, secret.VPNSecretsMutation{
		Kind: secret.VPNSecretsRename, Profile: from, NewName: to,
	}); err != nil {
		return err
	}
	s.forgetRoute(ctx, from)
	return nil
}

// Remove は、プロファイルと、それを指している接続の紐付けと、シークレットを1回で消す。
//
// Vault がロック中なら断る。設定だけを消してシークレットを残すと、同じ名前で作り直した
// ルートがそれを黙って引き継ぎうる。
func (s *Service) Remove(ctx context.Context, name string) error {
	change, err := s.configuration.PlanVPNProfileRemove(name)
	if err != nil {
		return err
	}
	if err := s.requireUnlockedVault(); err != nil {
		return err
	}
	if err := s.commitWithVault(change, secret.VPNSecretsMutation{Kind: secret.VPNSecretsRemove, Profile: name}); err != nil {
		return err
	}
	s.forgetRoute(ctx, name)
	return nil
}

// RouteSource は、name のルートの設定とシークレットを、読むたびに集め直す読み手を返す。ルートの
// 起動（vpn.Manager の Start と Dial）は、起動と停止の鍵を取ってからこれを呼ぶ。削除と
// 改名は書き込みのあとでルートを止めるので、止めたあとに起動する側は、消えた名前を
// 「そのプロファイルは無い」で断られる。
func (s *Service) RouteSource(name string) vpn.RouteSource {
	return func() (vpn.Profile, vpn.Secrets, error) { return s.LoadProfileAndSecrets(name) }
}

// LoadProfileAndSecrets は、保存済みの設定とシークレットを、ルートひとつぶんとして集める。
func (s *Service) LoadProfileAndSecrets(name string) (vpn.Profile, vpn.Secrets, error) {
	stored, err := s.configuration.StoredVPNProfile(name)
	if err != nil {
		return vpn.Profile{}, vpn.Secrets{}, err
	}
	profile, err := stored.Profile()
	if err != nil {
		return vpn.Profile{}, vpn.Secrets{}, err
	}
	record, err := s.vault.VPNSecrets(name)
	if err != nil {
		return vpn.Profile{}, vpn.Secrets{}, err
	}
	secrets, err := vpn.DecodeSecrets(record)
	if err != nil {
		return vpn.Profile{}, vpn.Secrets{}, err
	}
	return profile, secrets, nil
}

// RevealSecrets は、保存済みのシークレットを、プロファイルの方式が使う項目だけ返す。画面は、編集を
// 開いたときにこれをフォームへ入れる。シークレットがまだ無ければ空である。
//
// 呼び手（HTTP の handler）は、確認のトークンを消費してから呼ぶ。Vault がロック中なら
// secret.ErrLocked を返す。
func (s *Service) RevealSecrets(name string) (vpn.SecretsDocument, error) {
	stored, err := s.configuration.StoredVPNProfile(name)
	if err != nil {
		return vpn.SecretsDocument{}, err
	}
	profile, err := stored.Profile()
	if err != nil {
		return vpn.SecretsDocument{}, err
	}
	secrets, err := s.storedSecrets(stored)
	if err != nil {
		return vpn.SecretsDocument{}, err
	}
	return profile.OwnSecrets(secrets).Document(), nil
}

// SecretsEvidence は、シークレットを取り出す確認のトークンを、いま保存されている
// シークレットに結び付ける要約である。トークンを発行したあとにシークレットが書き換わって
// いれば、そのトークンでは取り出せない。
func (s *Service) SecretsEvidence(name string) (string, error) {
	if _, err := s.configuration.StoredVPNProfile(name); err != nil {
		return "", err
	}
	record, err := s.vault.VPNSecrets(name)
	if errors.Is(err, secret.ErrUnknownCredential) {
		record = ""
	} else if err != nil {
		return "", err
	}
	digest := sha256.Sum256([]byte(name + "\x00" + record))
	return hex.EncodeToString(digest[:]), nil
}

// LogRedactions は、ログから伏せるためのシークレットを返す。プロファイルが無ければ断る。
//
// シークレットは伏せるためだけに読む。Vault がロック中でも、シークレットが壊れていても、ログは
// 返せるように空のシークレットを返す。伏せる相手が分からないときは、伏せられる範囲で伏せる。
func (s *Service) LogRedactions(name string) (vpn.Secrets, error) {
	if _, err := s.configuration.StoredVPNProfile(name); err != nil {
		return vpn.Secrets{}, err
	}
	var secrets vpn.Secrets
	if record, err := s.vault.VPNSecrets(name); err == nil {
		secrets, _ = vpn.DecodeSecrets(record)
	}
	return secrets, nil
}

// secretsToWrite は、書き込む前に確かめる設定とシークレットの組である。
type secretsToWrite struct {
	profile application.VPNProfile
	secrets vpn.Secrets
}

// writeSecrets は、方式に合うシークレットだけを残して確かめ、metadata の変更と一緒に書く。
func (s *Service) writeSecrets(change application.VPNProfileChange, written secretsToWrite) error {
	document, err := encodeOwnSecrets(written)
	if err != nil {
		return err
	}
	return s.commitWithVault(change, secret.VPNSecretsMutation{
		Kind: secret.VPNSecretsSet, Profile: written.profile.Name, Document: document,
	})
}

// encodeOwnSecrets は、方式に合うシークレットだけを残して確かめ、Vault の記録の本文にする。
// 方式を変えた場合は、前の方式のシークレットをここで捨てる。
func encodeOwnSecrets(written secretsToWrite) (string, error) {
	profile, err := written.profile.Profile()
	if err != nil {
		return "", err
	}
	own := profile.OwnSecrets(written.secrets)
	if err := profile.ValidateSecrets(own); err != nil {
		return "", err
	}
	return vpn.EncodeSecrets(own)
}

// commitWithVault は、metadata の変更と Vault の変更を、ひとつの storage.Request で書く。
func (s *Service) commitWithVault(change application.VPNProfileChange, mutation secret.VPNSecretsMutation) error {
	_, err := s.vault.WithVPNSecretsTransaction(mutation, func(vaultChange *storage.Change) (storage.Result, error) {
		saved, err := s.configuration.CommitVPNProfileChange(change, vaultChange)
		return storage.Result{ID: saved.TransactionID, Written: saved.Written}, err
	})
	return err
}

// storedSecrets は、保存済みのプロファイルのシークレットを返す。まだ無ければ空である。
func (s *Service) storedSecrets(stored application.VPNProfile) (vpn.Secrets, error) {
	record, err := s.vault.VPNSecrets(stored.Name)
	if errors.Is(err, secret.ErrUnknownCredential) {
		return vpn.Secrets{}, nil
	}
	if err != nil {
		return vpn.Secrets{}, err
	}
	return vpn.DecodeSecrets(record)
}

// requireUnlockedVault は、Vault がロック中なら ErrLocked を返す。
//
// Vault がまだ作られていなければ、動かすシークレットも無いので通す。
func (s *Service) requireUnlockedVault() error {
	if s.vault.Unlocked() {
		return nil
	}
	exists, err := s.vault.Exists()
	if err != nil {
		return err
	}
	if exists {
		return secret.ErrLocked
	}
	return nil
}

// forgetRoute は、設定を書き終えたあとで、古い名前のルートを止め、その名前の記録を捨てる。
//
// 止めるのは書いたあとである。先に止めると、止めてから書くまでのあいだに、
// Terminal の再接続が古い設定でルートを起動し直す。書いたあとなら、ルートの起動は鍵を
// 取ってから設定を読み直すので（RouteSource）、「そのプロファイルは無い」で断られる。
//
// 止められなくても失敗にしない。設定はもう書いてある。Docker が止まっていれば
// コンテナも止まっており、残ったルートは、無操作の停止か、次の engine の起動で片付く。
func (s *Service) forgetRoute(ctx context.Context, name string) {
	_ = s.routes.Forget(ctx, name)
}
