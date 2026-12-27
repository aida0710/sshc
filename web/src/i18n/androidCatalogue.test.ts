import { describe, expect, it } from "vitest";
import { androidCatalogue } from "./androidCatalogue";
import { locales, type Locale } from "./locale";
import { messages } from "./messages";
import { shownMachineValues, wordedCatalogue } from "./shownMachineWording";

// Shown only where the Android app does not go: it asks for its own keys (terminal.androidNotifications*,
// terminal.androidNotificationSoundHint).
const browserOnlyKeys = new Set(["terminal.browserNotificationsDefault", "terminal.browserNotificationsGranted", "terminal.notificationSoundHint"]);

// androidWording は、Android のアプリの画面に出る文である。runTarget は選んでいるリモートセッションの接続名で、null は
// 電話の sshcエンジンを表示している間。
function androidWording(locale: Locale, runTarget: string | null) {
  const templates = androidCatalogue(locale, { showingThisDevice: runTarget === null });
  return wordedCatalogue(templates, shownMachineValues(locale, { runTarget, inAndroidApp: true }));
}

describe("the Android app's wording", () => {
  it("has a word for every key of the catalogue, in both languages", () => {
    for (const locale of locales) {
      expect(Object.keys(androidWording(locale, null)).sort()).toEqual(Object.keys(messages[locale]).sort());
    }
  });

  it("calls the phone a device and never speaks of a tab or a browser of its own", () => {
    const stray = Object.entries(androidWording("ja", null))
      .filter(([key, text]) => !browserOnlyKeys.has(key) && /このマシン|このブラウザ|このタブ/u.test(text));
    expect(stray).toEqual([]);
    const strayEnglish = Object.entries(androidWording("en", null))
      .filter(([key, text]) => !browserOnlyKeys.has(key) && /\b[Tt]his (?:machine|browser)\b|this tab is in the background/u.test(text));
    expect(strayEnglish).toEqual([]);
  });

  it("calls the machine of the phone's own engine this device while that engine is shown", () => {
    expect(androidWording("ja", null)["sync.push"]).toBe("このデバイスの設定を送信");
    expect(androidWording("ja", null)["settings.scopeThisMachine"]).toBe("このデバイスだけ");
    expect(androidWording("en", null)["sync.push"]).toBe("Push this device's settings");
    expect(androidWording("en", null)["sync.neverSynced"]).toBe("This device has not synced yet.");
  });

  it("names the machine of a remote session's engine by its connection name, as it is another PC", () => {
    expect(androidWording("ja", "bastion")["sync.push"]).toBe("bastionの設定を送信");
    expect(androidWording("ja", "bastion")["settings.scopeThisMachine"]).toBe("bastionだけ");
    expect(androidWording("en", "bastion")["sync.neverSynced"]).toBe("bastion has not synced yet.");
    expect(androidWording("ja", "bastion")["sftp.local.engine"]).toBe(messages.ja["sftp.local.engine"]);
    expect(androidWording("ja", "bastion")["vpn.description"]).toContain("bastionのルーティングとDNSは変わりません");
  });

  it("leaves no mark for the machine's name in any message, whichever engine is shown", () => {
    for (const locale of locales) {
      for (const runTarget of [null, "bastion"]) {
        expect(Object.entries(androidWording(locale, runTarget)).filter(([, text]) => /\{(?:shown|client)Machine\}/iu.test(text))).toEqual([]);
      }
    }
  });

  it("calls the phone this device beside a remote session's engine too, and the browser the app, whichever is shown", () => {
    expect(androidWording("ja", "bastion")["runTarget.thisMachineNote"]).toBe("このデバイス");
    expect(androidWording("ja", "bastion")["engineInfo.versionDiffers"]).toContain("このデバイス");
    expect(androidWording("ja", "bastion")["settings.tabClientCaption"]).toBe("このデバイス");
    expect(androidWording("en", "bastion")["runTarget.thisMachineNote"]).toBe("this device");
    expect(androidWording("en", "bastion")["runTarget.thisMachineOlderHeading"]).toBe("This device’s sshc is too old to work with {alias}");
    expect(androidWording("ja", "bastion")["sftp.previewMediaUnsupported"]).toContain("このデバイス");
  });

  it("calls the files beside the app those of this device, not the engine's", () => {
    expect(androidWording("ja", null)["sftp.local.engine"]).toBe("このデバイス");
    expect(androidWording("en", null)["sftp.local.engine"]).toBe("This device");
  });

  it("says that Android notifies about a waiting program, where a browser's wording says the browser does", () => {
    expect(messages.ja["terminal.noticeNotificationPermissionBody"]).toContain("ブラウザの通知");
    expect(androidWording("ja", null)["terminal.noticeNotificationPermissionBody"]).toContain("Androidの通知");
    expect(messages.en["terminal.noticeNotificationPermissionBody"]).toContain("your browser notifies");
    expect(androidWording("en", null)["terminal.noticeNotificationPermissionBody"]).toContain("Android notifies");
  });

  it("does not send a person to a command line they do not have", () => {
    expect(androidWording("ja", null)["shell.sessionEnded"]).not.toContain("ターミナルでsshc");
    expect(androidWording("ja", null)["shell.bootstrapFailed"]).not.toContain("ターミナルでsshc");
    expect(androidWording("en", null)["shell.sessionEnded"]).not.toContain("run sshc");
    expect(androidWording("en", null)["shell.bootstrapFailed"]).not.toContain("Run sshc");
    for (const key of ["refusal.internal_error", "sftp.problem.spoolUnavailable"] as const) {
      expect(androidWording("ja", null)[key]).not.toContain("sshc logs");
      expect(androidWording("en", null)[key]).not.toContain("sshc logs");
    }
  });

  it("names the remote session's machine as the place to read the log of its engine", () => {
    for (const key of ["refusal.internal_error", "sftp.problem.spoolUnavailable"] as const) {
      expect(androidWording("ja", "bastion")[key]).toContain("bastionでsshc logsを実行");
      expect(androidWording("en", "bastion")[key]).toContain("Run sshc logs on bastion");
    }
  });

  it("does not speak of an agent or an engine when closing every connection", () => {
    expect(androidWording("ja", null)["desktop.closeAllNote"]).not.toMatch(/ssh-agent|エンジン/u);
    expect(androidWording("en", null)["desktop.closeAllNote"]).not.toMatch(/agent|engine/iu);
  });

  it("keeps a browser's wording as it is", () => {
    expect(messages.ja["settings.languageBrowser"]).toBe("ブラウザに合わせる");
    expect(androidWording("ja", null)["settings.languageBrowser"]).toBe("デバイスに合わせる");
  });
});
