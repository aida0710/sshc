import { useEngineApis } from "../shell/engineApis";
import { useEffect, useState, type FormEvent } from "react";
import { failureCode } from "../api/client";
import {
  type ConfigApi,
  type Overview,
  type CreateConnectionAuthentication,
  type CreateConnectionRequest,
  type CreateConnectionResponse,
} from "../api/config";
import type { Credential } from "../api/credentials";
import type { PasswordVaultStatus } from "../api/vault";
import type { VPNProfile } from "../api/vpn";
import { useTranslate } from "../i18n/context";
import { selectablePrivateKeys, type KeyItem, type KeysApi } from "../keys/api";
import { meetsMasterPasswordMinimum } from "../secrets/masterPasswordLength";
import { isValidHostName } from "../rules/rules";
import { typedNameProblemMessage } from "../ui/nameProblemMessage";
import { connectionAliasFromHostName, uniqueConnectionAlias } from "./connectionAliasFromHost";
import { authenticationNeedsVault, noProxyJump, type CreateConnectionAuthenticationKind, type CreateConnectionDraft } from "./createConnectionDraft";
import { groupDefaultValue } from "./groupDefaults";
import { createConnectionFieldErrors } from "./createConnectionValidation";
import { type ConnectionSecretsApi } from "./secretsApi";
import { openVaultCredentials, readVaultCredentials } from "./vaultCredentials";

export type CreateConnectionFormOptions = {
  config?: Pick<ConfigApi, "createConnection">;
  keys?: Pick<KeysApi, "inventory">;
  secrets?: Pick<ConnectionSecretsApi, "passwordVault" | "credentials" | "initialiseVault" | "unlockVault">;
  initialDraft?: CreateConnectionDraft | undefined;
  // startingGroup は、何も入れていない新しい接続先が最初に入るグループである。一覧をグループで絞り込んでいるあいだに
  // 追加を始めると、そのグループになる。持ち越した下書き（initialDraft）があれば、そちらのグループを使う。
  startingGroup?: string | undefined;
  groups: Overview["groups"];
  // aliases are the connections that exist: the names already taken, and the ones to go through.
  aliases?: readonly string[] | undefined;
  // vpnProfiles は、新しい接続先を通せるVPNプロファイルである。
  vpnProfiles?: readonly VPNProfile[] | undefined;
  onCreated: (result: CreateConnectionResponse) => void;
};

type TouchedField = "alias" | "hostName" | "user" | "port";

const noAliases: readonly string[] = [];
const noVPNProfiles: readonly VPNProfile[] = [];

function optional(value: string): string | undefined {
  return value === "" ? undefined : value;
}

// useCreateConnectionForm は、新しい接続の欄の値と、認証の選択肢の読み込み、Vault を開くこと、作成の要求を持つ。
// 欄の見た目は CreateConnectionPane が持つ。
export function useCreateConnectionForm({
  config: configOverride,
  keys: keysOverride,
  secrets: secretsOverride,
  initialDraft,
  startingGroup = "",
  groups,
  aliases = noAliases,
  vpnProfiles = noVPNProfiles,
  onCreated,
}: CreateConnectionFormOptions) {
  const t = useTranslate();
  const engineApis = useEngineApis();
  const config = configOverride ?? engineApis.config;
  const keys = keysOverride ?? engineApis.keys;
  const secrets = secretsOverride ?? engineApis.secrets;
  const [alias, setAlias] = useState(initialDraft?.alias ?? "");
  const [group, setGroup] = useState(initialDraft?.group ?? startingGroup);
  const [hostName, setHostName] = useState(initialDraft?.hostName ?? "");
  const [user, setUser] = useState(initialDraft?.user ?? "");
  const [port, setPort] = useState(initialDraft?.port ?? "");
  const [chosenJump, setProxyJump] = useState(initialDraft?.proxyJump ?? "");
  const [chosenVPN, setVPN] = useState(initialDraft?.vpn ?? "");
  const [authentication, setAuthentication] = useState<CreateConnectionAuthenticationKind>(
    initialDraft?.authentication ?? "dedicated_password",
  );
  const [dedicatedPassword, setDedicatedPassword] = useState("");
  const [savedCredential, setSavedCredential] = useState(initialDraft?.savedCredential ?? "");
  const [newCredential, setNewCredential] = useState(initialDraft?.newCredential ?? "");
  const [newSharedPassword, setNewSharedPassword] = useState("");
  const [keyId, setKeyId] = useState(initialDraft?.keyId ?? "");
  const [privateKeys, setPrivateKeys] = useState<KeyItem[]>([]);
  const [credentials, setCredentials] = useState<Credential[]>([]);
  const [vault, setVault] = useState<PasswordVaultStatus | null>(null);
  const [masterPassword, setMasterPassword] = useState("");
  const [masterConfirmation, setMasterConfirmation] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [vaultBusy, setVaultBusy] = useState(false);
  const [error, setError] = useState("");
  const [touched, setTouched] = useState<Set<TouchedField>>(() => new Set());

  // Passwords leave the form when it closes, when another authentication is chosen, when a prerequisite
  // screen takes over, and when a request lands. A refused request keeps them so that the refusal is fixed
  // without retyping, as the lock screen and the VPN profile form do.
  function clearSecrets() {
    setDedicatedPassword("");
    setNewSharedPassword("");
    setMasterPassword("");
    setMasterConfirmation("");
  }

  useEffect(() => {
    let active = true;
    void Promise.all([readVaultCredentials(secrets), keys.inventory()])
      .then(([{ status, listed }, inventory]) => {
        if (!active) return;
        const passwordCredentials = listed.filter((credential) => credential.kind === "password");
        const identities = selectablePrivateKeys(inventory);
        setVault(status);
        setCredentials(passwordCredentials);
        setSavedCredential((current) =>
          passwordCredentials.some((credential) => credential.name === current)
            ? current
            : passwordCredentials[0]?.name ?? "",
        );
        setPrivateKeys(identities);
        // 鍵が複数あるときは選ばずに始める。どれかを選んでおくと、気付かずに関係の無い鍵を書いてしまう。
        const onlyKeyId = identities.length === 1 ? identities[0]!.id : "";
        setKeyId((current) => identities.some((identity) => identity.id === current) ? current : onlyKeyId);
        if (initialDraft === undefined && identities.length > 0) setAuthentication("identity_file");
        setLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setError(t("conn.createOptionsFailed"));
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [initialDraft, keys, secrets, t]);

  // suggestedAlias is the name the connection gets when the field stays empty.
  const suggestedAlias = alias === "" && isValidHostName(hostName)
    ? uniqueConnectionAlias(connectionAliasFromHostName(hostName), aliases)
    : "";
  const fieldErrors = createConnectionFieldErrors(t, { alias, hostName, user, port }, suggestedAlias);
  const newAlias = alias === "" ? suggestedAlias : alias;
  const defaultJump = group === "" ? "" : groupDefaultValue(groups, group, "ProxyJump");
  const jumpCandidates = [...new Set(aliases)].filter((candidate) => candidate !== newAlias);
  // 選んだあとで一覧に出せなくなったもの（新しい接続先がその名前になった、外せる踏み台がグループに無い）は、選んで
  // いないものとして扱い、一覧に出ているとおりに送る。直接打った行き先は、途中で新しい接続先の名前と同じになっても
  // （pelican-gw を打つ途中の pelican）、打ったまま残す。そのまま送れば、sshc エンジンが断る。
  const jumpNameTaken = chosenJump === newAlias && aliases.includes(chosenJump);
  const proxyJump = jumpNameTaken || (chosenJump === noProxyJump && defaultJump === "") ? "" : chosenJump;
  // 選んだあとで消えたプロファイルも同じく、選んでいないものとして扱う。
  const vpn = vpnProfiles.some((profile) => profile.name === chosenVPN) ? chosenVPN : "";
  // 双方向制御文字は、入力の途中だから出る誤りではないので、欄から離れるのを待たずに理由を出す。
  const newCredentialError = typedNameProblemMessage(t, "credential", newCredential);
  const authenticationReady = (() => {
    switch (authentication) {
      case "dedicated_password": return dedicatedPassword !== "";
      case "saved_password": return savedCredential !== "";
      case "new_shared_password": return newCredential !== "" && newCredentialError === "" && newSharedPassword !== "";
      case "identity_file": return privateKeys.length > 0;
      case "ask_on_connect": return true;
    }
  })();
  const vaultReady = !authenticationNeedsVault(authentication) || vault?.unlocked === true;
  const fieldsValid = Object.values(fieldErrors).every((message) => message === "");
  const canSubmit = !loading && !busy && vaultReady && fieldsValid && authenticationReady;
  const canOpenVault = vault !== null && meetsMasterPasswordMinimum(masterPassword, vault.minPassphraseLength) &&
    (vault.exists || masterConfirmation === masterPassword);
  // 何かを入れたら下書きとみなし、ほかの接続を開くときや画面を離れるときに捨ててよいかを確かめる。
  // 最初から入っているグループは、ユーザーが入れたものではないので数えない。
  const dirty = group !== startingGroup
    || [alias, hostName, user, port, chosenJump, dedicatedPassword, newCredential, newSharedPassword].some((value) => value !== "");

  const secretsTyped = [dedicatedPassword, newSharedPassword, masterPassword, masterConfirmation].some((value) => value !== "");

  // まだ作成できない理由。欄の下の帯に出す。離れた欄の問題は、その欄の下に出すのでここでは出さない。
  const disabledReason = (() => {
    if (canSubmit || busy) return "";
    if (loading) return t("conn.createLoadingOptions");
    for (const field of ["alias", "hostName", "user", "port"] as const) {
      if (fieldErrors[field] !== "") return touched.has(field) ? "" : fieldErrors[field];
    }
    if (!vaultReady) return t("conn.createNeedVault");
    switch (authentication) {
      case "dedicated_password": return t("conn.createNeedConnectionPassword");
      case "saved_password": return t("conn.createNeedSavedPassword");
      case "new_shared_password":
        // 保存名の誤りは、その欄の下に出している。
        if (newCredentialError !== "") return "";
        return newCredential === "" ? t("conn.createNeedSavedPasswordName") : t("conn.createNeedNewPassword");
      case "identity_file": return t("conn.createNeedPrivateKey");
      case "ask_on_connect": return "";
    }
  })();

  function touch(field: TouchedField) {
    setTouched((current) => new Set(current).add(field));
  }

  function chooseAuthentication(kind: CreateConnectionAuthenticationKind) {
    clearSecrets();
    setError("");
    setAuthentication(kind);
  }

  function safeDraft(): CreateConnectionDraft {
    return { alias, group, hostName, user, port, proxyJump: chosenJump, vpn: chosenVPN, authentication, savedCredential, newCredential, keyId };
  }

  async function openVault() {
    if (vault === null) return;
    setVaultBusy(true);
    setError("");
    try {
      const { status, listed } = await openVaultCredentials(secrets, vault, masterPassword);
      const passwordCredentials = listed.filter((credential) => credential.kind === "password");
      setVault(status);
      setCredentials(passwordCredentials);
      setSavedCredential(passwordCredentials[0]?.name ?? "");
      setMasterPassword("");
      setMasterConfirmation("");
    } catch {
      setError(t(vault.exists ? "conn.createUnlockFailed" : "conn.createVaultFailed"));
    } finally {
      setVaultBusy(false);
    }
  }

  function requestAuthentication(): CreateConnectionAuthentication {
    switch (authentication) {
      case "dedicated_password":
        return { kind: authentication, password: dedicatedPassword };
      case "saved_password":
        return { kind: authentication, credential: savedCredential };
      case "new_shared_password":
        return { kind: authentication, credential: newCredential, password: newSharedPassword };
      case "identity_file":
        // 鍵を選んでいなければ IdentityFile を書かない。ssh-agent か、グループから継承した鍵で認証する。
        return keyId === "" ? { kind: "ask_on_connect" } : { kind: authentication, keyId };
      case "ask_on_connect":
        return { kind: authentication };
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setTouched(new Set(["alias", "hostName", "user", "port"]));
    if (!canSubmit) return;
    setBusy(true);
    setError("");
    const request: CreateConnectionRequest = { alias: newAlias, group, hostName, authentication: requestAuthentication() };
    const selectedUser = optional(user);
    if (selectedUser !== undefined) request.user = selectedUser;
    if (port !== "") request.port = Number(port);
    const selectedJump = optional(proxyJump);
    if (selectedJump !== undefined) request.proxyJump = selectedJump;
    if (vpn !== "") request.vpn = vpn;

    try {
      const result = await config.createConnection(request);
      clearSecrets();
      onCreated(result);
    } catch (caught) {
      switch (failureCode(caught)) {
        case "alias_already_declared": setError(t("conn.createAliasTaken")); break;
        case "group_not_declared": setError(t("conn.createGroupMissing")); break;
        case "identity_file_invalid": setError(t("conn.createKeyInvalid")); break;
        case "unknown_credential": setError(t("conn.createCredentialMissing")); break;
        case "connection_destination_exists": setError(t("conn.createDestinationExists")); break;
        case "proxy_jump_invalid": setError(t("conn.basicJumpInvalid")); break;
        case "authentication_routes_changed": setError(t("refusal.authentication_routes_changed")); break;
        case "alias_unresolvable": setError(t("refusal.alias_unresolvable")); break;
        case "jump_depth_exceeded": setError(t("refusal.jump_depth_exceeded")); break;
        default: setError(t("conn.createFailed"));
      }
    } finally {
      setBusy(false);
    }
  }

  return {
    values: { alias, group, hostName, user, port, proxyJump, vpn, authentication, dedicatedPassword, savedCredential, newCredential, newSharedPassword, keyId, masterPassword, masterConfirmation },
    setAlias, setGroup, setHostName, setUser, setPort, setProxyJump, setVPN,
    setDedicatedPassword, setSavedCredential, setNewCredential, setNewSharedPassword, setKeyId,
    setMasterPassword, setMasterConfirmation,
    privateKeys, credentials, vault,
    loading, busy, vaultBusy, error,
    suggestedAlias, defaultJump, jumpCandidates, fieldErrors, newCredentialError, touched, touch,
    canSubmit, canOpenVault, dirty, secretsTyped, disabledReason,
    chooseAuthentication, clearSecrets, safeDraft, openVault, submit,
    clearError: () => setError(""),
  };
}
