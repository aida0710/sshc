import { describe, expect, it } from "vitest";
import { androidCatalogue } from "./androidCatalogue";
import { locales } from "./locale";
import { messages } from "./messages";

// Shown only where the Android app does not go: it asks for its own keys (terminal.androidNotifications*,
// terminal.androidNotificationSoundHint).
const browserOnlyKeys = new Set(["terminal.browserNotificationsDefault", "terminal.browserNotificationsGranted", "terminal.notificationSoundHint"]);

// thisDevice は、電話の sshcエンジンを表示している間。remoteEngine は、リモートセッションを選んでいる間。
const thisDevice = { showingThisDevice: true };
const remoteEngine = { showingThisDevice: false };

describe("the Android app's wording", () => {
  it("has a word for every key of the catalogue, in both languages", () => {
    for (const locale of locales) {
      expect(Object.keys(androidCatalogue(locale, thisDevice)).sort()).toEqual(Object.keys(messages[locale]).sort());
    }
  });

  it("calls the phone a device and never speaks of a tab or a browser of its own", () => {
    const stray = Object.entries(androidCatalogue("ja", thisDevice))
      .filter(([key, text]) => !browserOnlyKeys.has(key) && /このマシン|このブラウザ|このタブ/u.test(text));
    expect(stray).toEqual([]);
    const strayEnglish = Object.entries(androidCatalogue("en", thisDevice))
      .filter(([key, text]) => !browserOnlyKeys.has(key) && /\b[Tt]his (?:machine|browser)\b|this tab is in the background/u.test(text));
    expect(strayEnglish).toEqual([]);
  });

  it("keeps calling the machine of a remote session's engine this machine, as it is another PC", () => {
    expect(androidCatalogue("ja", remoteEngine)["sync.push"]).toBe(messages.ja["sync.push"]);
    expect(androidCatalogue("ja", remoteEngine)["settings.thisMachine"]).toBe("このマシン");
    expect(androidCatalogue("en", remoteEngine)["settings.thisMachine"]).toBe(messages.en["settings.thisMachine"]);
    expect(androidCatalogue("ja", remoteEngine)["sftp.local.engine"]).toBe(messages.ja["sftp.local.engine"]);
    expect(androidCatalogue("ja", remoteEngine)["vpn.description"]).toBe(messages.ja["vpn.description"]);
  });

  it("calls the phone's own engine this device beside a remote session's, and the browser the app, whichever is shown", () => {
    expect(androidCatalogue("ja", remoteEngine)["runTarget.thisMachineNote"]).toBe("このデバイス");
    expect(androidCatalogue("ja", remoteEngine)["engineInfo.versionDiffers"]).toContain("このデバイス");
    expect(androidCatalogue("en", remoteEngine)["runTarget.thisMachineNote"]).toBe("this device");
    expect(androidCatalogue("ja", remoteEngine)["sftp.previewMediaUnsupported"]).toContain("このデバイス");
  });

  it("calls the files beside the app those of this device, not the engine's", () => {
    expect(androidCatalogue("ja", thisDevice)["sftp.local.engine"]).toBe("このデバイス");
    expect(androidCatalogue("en", thisDevice)["sftp.local.engine"]).toBe("This device");
  });

  it("rewords what the catalogue says of this machine", () => {
    expect(androidCatalogue("ja", thisDevice)["settings.thisMachine"]).toBe("このデバイス");
    expect(androidCatalogue("en", thisDevice)["settings.thisMachine"]).toBe("This device");
  });

  it("says that Android notifies about a waiting program, where a browser's wording says the browser does", () => {
    expect(messages.ja["terminal.noticeNotificationPermissionBody"]).toContain("ブラウザの通知");
    expect(androidCatalogue("ja", thisDevice)["terminal.noticeNotificationPermissionBody"]).toContain("Androidの通知");
    expect(messages.en["terminal.noticeNotificationPermissionBody"]).toContain("your browser notifies");
    expect(androidCatalogue("en", thisDevice)["terminal.noticeNotificationPermissionBody"]).toContain("Android notifies");
  });

  it("does not send a person to a command line they do not have", () => {
    expect(androidCatalogue("ja", thisDevice)["shell.sessionEnded"]).not.toContain("ターミナルでsshc");
    expect(androidCatalogue("ja", thisDevice)["shell.bootstrapFailed"]).not.toContain("ターミナルでsshc");
    expect(androidCatalogue("en", thisDevice)["shell.sessionEnded"]).not.toContain("run sshc");
    expect(androidCatalogue("en", thisDevice)["shell.bootstrapFailed"]).not.toContain("Run sshc");
  });

  it("does not speak of an agent or an engine when closing every connection", () => {
    expect(androidCatalogue("ja", thisDevice)["desktop.closeAllNote"]).not.toMatch(/ssh-agent|エンジン/u);
    expect(androidCatalogue("en", thisDevice)["desktop.closeAllNote"]).not.toMatch(/agent|engine/iu);
  });

  it("keeps a browser's wording as it is", () => {
    expect(messages.ja["settings.languageBrowser"]).toBe("ブラウザに合わせる");
    expect(androidCatalogue("ja", thisDevice)["settings.languageBrowser"]).toBe("デバイスに合わせる");
  });
});
