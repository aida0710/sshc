import type {
  HostDetail,
  UpdateConnectionKeyPassphrase,
  UpdateConnectionPassword,
  UpdateConnectionRequest,
  UpdateConnectionTOTP,
} from "../api/config";
import type { KeyItem } from "../keys/api";
import type { GeneratedPrivateKeyHandoff } from "../keys/workflow";
import { formatValues, isValidHostName } from "../rules/rules";
import { directIdentityFields, isConcreteIdentityValue } from "./authenticationPolicy";
import { deriveBasicField, type BasicFieldState, type BasicKeyword } from "./basicFields";
import type { Translate } from "../i18n/context";
import type { ConnectionSecretsModel, KeyOptionsStatus } from "./useConnectionSecrets";
import { meetsMasterPasswordMinimum } from "../secrets/masterPasswordLength";
import { typedNameProblemMessage } from "../ui/nameProblemMessage";

export type PasswordAction = UpdateConnectionPassword["kind"];
export type TOTPAction = UpdateConnectionTOTP["kind"];

export type DraftField = {
  state: BasicFieldState;
  value: string;
  inherit: boolean;
  // typed says the user has typed into the field since it was read. A field that inherits its value shows it
  // only as the placeholder, so what is typed stays shown even when it happens to equal the inherited value.
  typed: boolean;
};

function initialField(detail: HostDetail, keyword: BasicKeyword): DraftField {
  const state = deriveBasicField(detail, keyword);
  return { state, value: state.value, inherit: false, typed: false };
}

// inheritsValue says the connection writes no value of its own and uses the inherited or default one: after
// "go back" removed a written value (inherit), or while nothing has been typed into a field that has none.
export function inheritsValue(field: DraftField): boolean {
  return field.inherit || (field.state.origin !== "direct" && !field.typed);
}

// typedValue puts what was typed into the field. Emptying it goes back to writing no value of its own.
export function typedValue(field: DraftField, value: string): DraftField {
  if (value !== "") return { ...field, value, inherit: false, typed: true };
  return resetValue(field);
}

// resetValue is "go back": stop writing the connection's own value and use the inherited or default one.
export function resetValue(field: DraftField): DraftField {
  return field.state.origin === "direct"
    ? { ...field, value: "", inherit: true, typed: false }
    : { ...field, value: field.state.value, inherit: false, typed: false };
}

// How the configured IdentityFile maps onto the key list: one known key
// that can be swapped, one path the list does not know, or several files
// that the basic form leaves to the advanced editor.
export type KeyState = "loading" | "editable" | "custom" | "complex";
export const customKeyId = "__custom__";

export type KeySelection = {
  keyState: KeyState;
  customKey: string;
  initialKey: string;
  // What the select shows before the user touches it.
  initialSelected: string;
  // The generated key the page asked to stage is the one already configured.
  preferredAlreadyApplied: boolean;
};

function keyConfigValue(key: KeyItem): string {
  return `~/.ssh/${key.relativePath}`;
}

export function keySelectionOf(
  detail: HostDetail,
  { identities, available, preferredKey }: { identities: KeyItem[]; available: boolean; preferredKey: GeneratedPrivateKeyHandoff | null },
): KeySelection {
  const preferred = preferredKey === null
    ? undefined
    : identities.find((candidate) =>
        candidate.id === preferredKey.privateKeyId && candidate.relativePath === preferredKey.privateRelativePath);
  const direct = directIdentityFields(detail).filter((field) => field.values.some(isConcreteIdentityValue));
  if (direct.length > 1) {
    return { keyState: "complex", customKey: "", initialKey: "", initialSelected: "", preferredAlreadyApplied: false };
  }
  if (direct.length === 1) {
    const configured = formatValues(direct[0]!.values) ?? "";
    const matched = identities.find((candidate) => keyConfigValue(candidate) === configured);
    if (!available || matched === undefined) {
      return { keyState: "custom", customKey: configured, initialKey: customKeyId, initialSelected: customKeyId, preferredAlreadyApplied: false };
    }
    return {
      keyState: "editable",
      customKey: "",
      initialKey: matched.id,
      initialSelected: preferred?.id ?? matched.id,
      preferredAlreadyApplied: preferred?.id === matched.id,
    };
  }
  return {
    keyState: available ? "editable" : "loading",
    customKey: "",
    initialKey: "",
    initialSelected: available ? preferred?.id ?? "" : "",
    preferredAlreadyApplied: false,
  };
}

// keyToSelect は、鍵の欄で選んでおく鍵を返す。Vault をロックしたときに残した下書きの鍵（heldKey）は、今の一覧にある
// ときだけ使う。一覧を読めないまま残した下書きは、どの鍵を選んでいたかを知らないので、保存済みの鍵に戻す。
export function keyToSelect({ keySelection, heldKey, identities, status }: {
  keySelection: KeySelection;
  heldKey: string | undefined;
  identities: KeyItem[];
  status: KeyOptionsStatus;
}): string {
  if (heldKey === undefined || status === "failed") return keySelection.initialSelected;
  const usable = status === "loading" || heldKey === "" || identities.some((candidate) => candidate.id === heldKey);
  return usable ? heldKey : keySelection.initialSelected;
}

// Every value the user can type or pick. Secrets live here too, and are
// wiped whenever the form resets, saves or unmounts.
export type BasicDraft = {
  hostName: DraftField;
  user: DraftField;
  port: DraftField;
  // jump は、経由する接続先（ProxyJump）である。
  jump: DraftField;
  // vpn は、この接続を通すVPNプロファイルの名前である。空はVPNを使わない。
  vpn: string;
  selectedKey: string;
  passwordAction: PasswordAction;
  password: string;
  savedCredential: string;
  newCredential: string;
  newSharedPassword: string;
  confirmRemove: boolean;
  totpAction: TOTPAction;
  savedTOTP: string;
  keyPassphrase: string;
  keyPassphraseConfirmation: string;
  masterPassword: string;
  masterConfirmation: string;
};

export function initialDraft(detail: HostDetail, selectedKey = ""): BasicDraft {
  return {
    hostName: initialField(detail, "HostName"),
    user: initialField(detail, "User"),
    port: initialField(detail, "Port"),
    jump: initialField(detail, "ProxyJump"),
    vpn: detail.metadata.vpn ?? "",
    selectedKey,
    passwordAction: "unchanged",
    password: "",
    savedCredential: "",
    newCredential: "",
    newSharedPassword: "",
    confirmRemove: false,
    totpAction: "unchanged",
    savedTOTP: "",
    keyPassphrase: "",
    keyPassphraseConfirmation: "",
    masterPassword: "",
    masterConfirmation: "",
  };
}

export const clearedPasswordSecrets: Pick<BasicDraft, "password" | "newSharedPassword" | "masterPassword" | "masterConfirmation"> = {
  password: "", newSharedPassword: "", masterPassword: "", masterConfirmation: "",
};
export const clearedKeyPassphrase: Pick<BasicDraft, "keyPassphrase" | "keyPassphraseConfirmation"> = {
  keyPassphrase: "", keyPassphraseConfirmation: "",
};
export const clearedSecrets = { ...clearedPasswordSecrets, ...clearedKeyPassphrase };

// BasicDraftWithoutSecrets は、Vault をロックしているあいだも残してよい下書きである。
export type BasicDraftWithoutSecrets = Omit<BasicDraft, keyof typeof clearedSecrets>;

// withoutSecrets は、下書きからパスワードとパスフレーズを除く。
export function withoutSecrets(draft: BasicDraft): BasicDraftWithoutSecrets {
  const { hostName, user, port, jump, vpn, selectedKey, passwordAction, savedCredential, newCredential, confirmRemove, totpAction, savedTOTP } = draft;
  return { hostName, user, port, jump, vpn, selectedKey, passwordAction, savedCredential, newCredential, confirmRemove, totpAction, savedTOTP };
}

export function hasSecrets(draft: BasicDraft): boolean {
  return Object.keys(clearedSecrets).some((field) => draft[field as keyof typeof clearedSecrets] !== "");
}

// What a save or a password-action change puts back to "nothing chosen".
export const clearedPasswordChoice: Pick<BasicDraft, "passwordAction" | "confirmRemove" | "newCredential"> = {
  passwordAction: "unchanged", confirmRemove: false, newCredential: "",
};

type FieldChange = { action: "inherit" } | { action: "set"; value: string } | undefined;

// 継承した値に戻す変更は、欄を空にしたか戻したことを表す inherit だけで決める。値の無い行は開いたときから空なので、
// 空かどうかで決めると、開いただけで変更したことになる。
function stringChange(field: DraftField): FieldChange {
  if (!field.state.editable || field.state.origin === "complex") return undefined;
  if (field.inherit) return field.state.origin === "direct" ? { action: "inherit" } : undefined;
  if (field.value === field.state.value) return undefined;
  return { action: "set", value: field.value };
}

// Reads the draft against what the vault and key list say, and answers
// every question the form asks: what changed, what is wrong, what is
// allowed and whether the whole thing can be saved.
export function deriveBasicForm({ detail, draft, keySelection, secrets, t }: {
  detail: HostDetail;
  draft: BasicDraft;
  keySelection: KeySelection;
  secrets: Pick<ConnectionSecretsModel, "privateKeys" | "keyOptionsStatus" | "vault" | "eligibility" | "credentials" | "credentialOptionsStatus" | "loading">;
  t: Translate;
}) {
  const { hostName, user, port, selectedKey } = draft;
  const { keyState, initialKey } = keySelection;
  const { credentials, vault, eligibility, credentialOptionsStatus, keyOptionsStatus, privateKeys } = secrets;
  // A remembered choice is kept only while the vault still lists it.
  const savedCredential = credentials.passwords.some((credential) => credential.name === draft.savedCredential)
    ? draft.savedCredential
    : credentials.passwords[0]?.name ?? "";
  const savedTOTP = credentials.totps.some((credential) => credential.name === draft.savedTOTP)
    ? draft.savedTOTP
    : credentials.totps[0]?.name ?? "";

  const hostNameChange = stringChange(hostName);
  const userChange = stringChange(user);
  const portChange = port.inherit
    ? port.state.origin === "direct" ? { action: "inherit" as const } : undefined
    : port.value === port.state.value
      ? undefined
      : { action: "set" as const, value: Number(port.value) };
  const jumpChange = stringChange(draft.jump);
  const vpnChange = draft.vpn === (detail.metadata.vpn ?? "") ? undefined : draft.vpn;
  const identityFileChange = keyState !== "editable" || selectedKey === initialKey
    ? undefined
    : selectedKey === ""
      ? { action: "inherit" as const }
      : { action: "set" as const, keyId: selectedKey };
  const selectedPrivateKey = privateKeys.find((key) => key.id === selectedKey);
  const draftHasExplicitKey = keyState === "custom" || keyState === "complex" ||
    (keyState === "editable" && selectedKey !== "");
  const passwordCleanup = credentials.assigned && draftHasExplicitKey;
  // 今回の変更で行き先が変わる割り当ては、保存のときに engine が一覧にして尋ねる（useAuthenticationRouteGate）。ここでは、
  // 前の変更で停止したままの割り当てだけを、この保存で使えるように戻すかを尋ねる。
  const confirmPasswordRoute = credentials.assigned && !draftHasExplicitKey && draft.passwordAction === "unchanged" &&
    eligibility?.passwordBinding === "stale";
  const confirmTOTPRoute = credentials.assignedTOTP !== "" && draft.totpAction === "unchanged" &&
    eligibility?.totpBinding === "stale";
  const namedKeyPassphrase = selectedPrivateKey === undefined
    ? undefined
    : credentials.keyPassphrases.find((credential) => credential.uses.includes(selectedPrivateKey.relativePath));
  const dedicatedKeyPassphrase = selectedPrivateKey !== undefined &&
    (vault?.dedicatedKeyPassphrases ?? []).includes(selectedPrivateKey.relativePath);
  const keyPassphraseStorageState = dedicatedKeyPassphrase
    ? "dedicated"
    : namedKeyPassphrase === undefined
      ? "none"
      : `named:${namedKeyPassphrase.name}`;
  const otherNamedKeyUses = namedKeyPassphrase === undefined || selectedPrivateKey === undefined
    ? []
    : namedKeyPassphrase.uses.filter((subject) => subject !== selectedPrivateKey.relativePath);

  // 誤りを見るのは、今回書く値だけにする。sshc エンジンも要求に入れた欄だけを確かめる。触っていない値（「%h」を含む
  // HostName や、2回書いてある項目など）まで見ると、この欄では直せない値のために、ほかの欄も保存できなくなる。
  const hostError = hostNameChange?.action !== "set"
    ? ""
    : hostNameChange.value === ""
      ? t("conn.createHostRequired")
      : isValidHostName(hostNameChange.value)
        ? ""
        : t("conn.createHostInvalid");
  const userError = userChange?.action === "set" && /[\s\p{Cc}]/u.test(userChange.value) ? t("conn.createUserInvalid") : "";
  const portError = portChange?.action !== "set" || (/^\d+$/.test(port.value) && portChange.value >= 1 && portChange.value <= 65535)
    ? ""
    : t("conn.createPortInvalid");
  const newCredentialError = draft.passwordAction === "new_shared_password" ? typedNameProblemMessage(t, "credential", draft.newCredential) : "";

  const passwordChange = ((): UpdateConnectionPassword => {
    if (passwordCleanup) return { kind: "remove" };
    switch (draft.passwordAction) {
      case "dedicated_password":
        return draft.password === "" ? { kind: "unchanged" } : { kind: "dedicated_password", password: draft.password };
      case "saved_password":
        return savedCredential === "" ? { kind: "unchanged" } : { kind: "saved_password", credential: savedCredential };
      case "new_shared_password":
        return draft.newCredential === "" || draft.newSharedPassword === ""
          ? { kind: "unchanged" }
          : { kind: "new_shared_password", credential: draft.newCredential, password: draft.newSharedPassword };
      case "remove":
        return draft.confirmRemove && credentials.assigned ? { kind: "remove" } : { kind: "unchanged" };
      case "confirm_route":
        return { kind: "confirm_route" };
      case "unchanged":
        return confirmPasswordRoute ? { kind: "confirm_route" } : { kind: "unchanged" };
    }
  })();
  const keyPassphraseChange: UpdateConnectionKeyPassphrase =
    selectedPrivateKey !== undefined && selectedPrivateKey.encrypted && draft.keyPassphrase !== ""
      ? { kind: "set_dedicated", keyId: selectedPrivateKey.id, passphrase: draft.keyPassphrase }
      : { kind: "unchanged" };
  const totpChange: UpdateConnectionTOTP = draft.totpAction === "saved_totp"
    ? savedTOTP === ""
      ? { kind: "unchanged" }
      : { kind: "saved_totp", credential: savedTOTP }
    : draft.totpAction === "remove"
      ? { kind: "remove" }
      : draft.totpAction === "confirm_route" || confirmTOTPRoute
        ? { kind: "confirm_route" }
        : { kind: "unchanged" };
  const changesPassword = passwordChange.kind !== "unchanged";
  const changesTOTP = totpChange.kind !== "unchanged";
  const hasKeyPassphraseDraft = draft.keyPassphrase !== "" || draft.keyPassphraseConfirmation !== "";
  const keyPassphraseValid = !hasKeyPassphraseDraft ||
    (draft.keyPassphrase !== "" && draft.keyPassphrase === draft.keyPassphraseConfirmation);
  const nonIdentityBlockers = (eligibility?.blockers ?? []).filter((notice) => notice.code !== "identity_file_configured");
  const passwordWarnings = (eligibility?.warnings ?? []).filter((notice) => notice.code !== "identity_file_configured");
  const passwordAllowed = passwordChange.kind === "remove" || passwordChange.kind === "unchanged" ||
    (!draftHasExplicitKey && nonIdentityBlockers.length === 0);
  // edited は、ユーザーが欄を変えたか。停止中の割り当てを使えるように戻すだけの保存（confirmPasswordRoute・
  // confirmTOTPRoute）と、鍵を指定した接続先に残っているパスワードの割り当てを外すだけの保存（passwordCleanup）は、
  // 開いただけで保存できる状態になるが、変えてはいないので数えない。
  const edited = hostNameChange !== undefined || userChange !== undefined || portChange !== undefined ||
    jumpChange !== undefined || vpnChange !== undefined || identityFileChange !== undefined || hasKeyPassphraseDraft ||
    (changesPassword && !confirmPasswordRoute && !passwordCleanup) || (changesTOTP && !confirmTOTPRoute);
  const dirty = edited || changesPassword || changesTOTP;
  const vaultOpen = vault?.unlocked === true && credentialOptionsStatus === "ready";
  const passwordResourcesReady = vaultOpen && eligibility !== null;
  const keyPassphraseResourcesReady = vaultOpen && keyOptionsStatus === "ready";
  const totpResourcesReady = vaultOpen;
  const vaultAllowsConfig = vault === null || vault.unlocked;
  const valid = hostError === "" && userError === "" && portError === "" && newCredentialError === "" && passwordAllowed && keyPassphraseValid &&
    (!changesPassword || passwordResourcesReady) &&
    (!hasKeyPassphraseDraft || keyPassphraseResourcesReady) &&
    (!changesTOTP || totpResourcesReady);
  const needsVault = (changesPassword && !passwordResourcesReady) ||
    (hasKeyPassphraseDraft && !keyPassphraseResourcesReady) ||
    (changesTOTP && !totpResourcesReady);
  const canOpenVault = vault !== null && meetsMasterPasswordMinimum(draft.masterPassword, vault.minPassphraseLength) &&
    (vault.exists || draft.masterConfirmation === draft.masterPassword);

  function request(): UpdateConnectionRequest {
    const built: UpdateConnectionRequest = {
      identity: detail.form.entry.identity,
      base: detail.file.contents,
      password: passwordChange,
      keyPassphrase: keyPassphraseChange,
      totp: totpChange,
    };
    if (hostNameChange !== undefined) built.hostName = hostNameChange;
    if (userChange !== undefined) built.user = userChange;
    if (portChange !== undefined) built.port = portChange;
    if (identityFileChange !== undefined) built.identityFile = identityFileChange;
    if (jumpChange !== undefined) built.proxyJump = jumpChange;
    if (vpnChange !== undefined) built.vpn = vpnChange;
    return built;
  }

  return {
    savedCredential,
    savedTOTP,
    identityFileChange,
    selectedPrivateKey,
    draftHasExplicitKey,
    passwordCleanup,
    confirmPasswordRoute,
    confirmTOTPRoute,
    namedKeyPassphrase,
    dedicatedKeyPassphrase,
    keyPassphraseStorageState,
    otherNamedKeyUses,
    hostError,
    userError,
    portError,
    newCredentialError,
    passwordChange,
    keyPassphraseChange,
    changesPassword,
    changesTOTP,
    hasKeyPassphraseDraft,
    keyPassphraseValid,
    passwordBlockers: nonIdentityBlockers,
    passwordWarnings,
    passwordAllowed,
    dirty,
    edited,
    valid,
    needsVault,
    vaultAllowsConfig,
    canOpenVault,
    request,
  };
}

export type BasicFormDerived = ReturnType<typeof deriveBasicForm>;
