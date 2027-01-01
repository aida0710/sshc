import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CreateConnectionDraft } from "../connections/createConnectionDraft";
import { useSectionHandoffs } from "./useSectionHandoffs";

function connectionDraft(alias: string): CreateConnectionDraft {
  return {
    alias, group: "", hostName: "", user: "", port: "", proxyJump: "", vpn: "",
    authentication: "identity_file", savedCredential: "", newCredential: "", keyId: "",
  };
}

// handoffsOn は、runTarget を選んでいる画面から始め、rerender でリモートセッションを切り替える。
function handoffsOn(runTarget: string | null) {
  return renderHook(
    (shown: { runTarget: string | null }) => useSectionHandoffs({ ...shown, navigate: vi.fn(), navigateLocation: vi.fn() }),
    { initialProps: { runTarget } },
  );
}

describe("useSectionHandoffs", () => {
  it("sends a config line to Config and forgets it once Config has taken it", () => {
    const navigateLocation = vi.fn();
    const { result } = renderHook(() => useSectionHandoffs({ runTarget: null, navigate: vi.fn(), navigateLocation }));

    act(() => result.current.openFile("conf.d/10-home.conf", 2));
    expect(navigateLocation).toHaveBeenCalledWith("/config?file=conf.d%2F10-home.conf");
    const target = result.current.fileTarget;
    expect(target).toMatchObject({ path: "conf.d/10-home.conf", line: 2 });

    act(() => result.current.consumeFileTarget(target?.request ?? -1));
    expect(result.current.fileTarget).toBeNull();
  });

  it("keeps a newer config line when an older one is reported as taken", () => {
    const { result } = renderHook(() => useSectionHandoffs({ runTarget: null, navigate: vi.fn(), navigateLocation: vi.fn() }));

    act(() => result.current.openFile("config", 1));
    const older = result.current.fileTarget?.request ?? -1;
    act(() => result.current.openFile("conf.d/10-home.conf", 5));
    act(() => result.current.consumeFileTarget(older));

    expect(result.current.fileTarget).toMatchObject({ path: "conf.d/10-home.conf", line: 5 });
  });

  it("forgets a remote path once Files has taken it", () => {
    const navigate = vi.fn();
    const { result } = renderHook(() => useSectionHandoffs({ runTarget: null, navigate, navigateLocation: vi.fn() }));

    act(() => result.current.openRemotePath("edge", "/var/log/app.log", "browse"));
    expect(navigate).toHaveBeenCalledWith("Files");
    const target = result.current.sftpTarget;
    expect(target).toMatchObject({ alias: "edge", path: "/var/log/app.log", action: "browse" });

    act(() => result.current.consumeSftpTarget(target?.request ?? -1));
    expect(result.current.sftpTarget).toBeNull();
  });

  it("鍵を作りに行くあいだにリモートセッションを切り替えると、作りかけの接続を渡さず、戻ると渡す", () => {
    const { result, rerender } = handoffsOn(null);
    act(() => result.current.setConnectionDraft(connectionDraft("pelican")));

    rerender({ runTarget: "r100" });
    expect(result.current.connectionDraft).toBeNull();

    rerender({ runTarget: null });
    expect(result.current.connectionDraft).toMatchObject({ alias: "pelican" });
  });

  it("切り替えた先で作りかけの接続を閉じても、元のマシンの作りかけは残る", () => {
    const { result, rerender } = handoffsOn("r100");
    act(() => result.current.setConnectionDraft(connectionDraft("pelican")));

    rerender({ runTarget: "mirage" });
    act(() => result.current.setConnectionDraft(connectionDraft("dunlin")));
    act(() => result.current.setConnectionDraft(null));
    expect(result.current.connectionDraft).toBeNull();

    rerender({ runTarget: "r100" });
    expect(result.current.connectionDraft).toMatchObject({ alias: "pelican" });
  });

  it("作った鍵は、作ったマシンの画面にだけ渡す", () => {
    const { result, rerender } = handoffsOn(null);
    act(() => result.current.assignGeneratedKey({ privateKeyId: "key-new", privateRelativePath: "id_new" }));
    act(() => result.current.installGeneratedKey({ publicRelativePath: "id_new.pub" }));

    rerender({ runTarget: "r100" });
    expect(result.current.connectionKey).toBeNull();
    expect(result.current.publicKey).toBeNull();

    rerender({ runTarget: null });
    expect(result.current.connectionKey).toMatchObject({ privateRelativePath: "id_new" });
    expect(result.current.publicKey).toMatchObject({ publicRelativePath: "id_new.pub" });
  });
});
