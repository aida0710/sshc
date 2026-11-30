import type { ConfigApi } from "../api/config";
import type { Section } from "../routing/sectionRoute";
import { useDeclaredConfig } from "./useDeclaredConfig";

// useDeclaredConfigs は、画面が扱う sshc エンジン（shown）の SSH の設定と、このマシン（thisMachine）の SSH の設定を読む。
// このマシンを選んでいる間は shown に thisMachine を渡し、どちらも同じ1つの読み取りになる。
//
// このマシンのものは、リモートセッションを選んでいる間も読み続ける。選んだときに読み始めると、読み終わるまで
// リモートセッションの枠が、前に読んだ古い色（初めてなら色なし）で描かれるためである。
export function useDeclaredConfigs({ enabled, section, thisMachine, shown }: {
  enabled: boolean;
  section: Section | null;
  thisMachine: Pick<ConfigApi, "overview">;
  shown: Pick<ConfigApi, "overview">;
}) {
  const remoteSession = shown !== thisMachine;
  const declaredHere = useDeclaredConfig(enabled, section, thisMachine);
  const declaredThere = useDeclaredConfig(enabled && remoteSession, section, shown);
  return { shown: remoteSession ? declaredThere : declaredHere, thisMachine: declaredHere };
}
