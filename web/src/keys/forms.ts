import { useCallback, useState } from "react";
import type { Credential } from "../api/credentials";
import type { KeyItem } from "./api";
import type { PassphraseChangeField, PassphraseChangeProblems } from "./passphraseChangeProblems";
import type { Folder, ListFilter, MoveOutcome } from "./organizer";
import { useInputLostOnLock } from "../routing/useDraftAcrossLock";


export function useStoredPhrases() {
  const [phrases, setPhrases] = useState<Credential[]>([]);
  const [dedicatedPhrasePaths, setDedicatedPhrasePaths] = useState<string[]>([]);
  const [chosenPhrase, setChosenPhrase] = useState("");
  const reset = useCallback(() => {
    setChosenPhrase("");
    setPhrases([]);
    setDedicatedPhrasePaths([]);
  }, []);
  return {
    phrases, setPhrases,
    dedicatedPhrasePaths, setDedicatedPhrasePaths,
    chosenPhrase, setChosenPhrase,
    reset,
  };
}

export function usePassphraseForm() {
  const [changingPassphrase, setChangingPassphrase] = useState<KeyItem | null>(null);
  const [currentPassphrase, setCurrentPassphrase] = useState("");
  const [newPassphrase, setNewPassphrase] = useState("");
  const [removePassphrase, setRemovePassphrase] = useState(false);
  const [problems, setProblems] = useState<PassphraseChangeProblems>({});
  // clearProblem は、直し始めた欄の問題を下げる。
  const clearProblem = useCallback((field: PassphraseChangeField) => {
    setProblems((current) => ({ ...current, [field]: undefined }));
  }, []);
  useInputLostOnLock(currentPassphrase !== "" || newPassphrase !== "");
  const close = useCallback(() => {
    setCurrentPassphrase("");
    setNewPassphrase("");
    setRemovePassphrase(false);
    setProblems({});
    setChangingPassphrase(null);
  }, []);
  return {
    changingPassphrase, setChangingPassphrase,
    currentPassphrase, setCurrentPassphrase,
    newPassphrase, setNewPassphrase,
    removePassphrase, setRemovePassphrase,
    problems, setProblems, clearProblem,
    close,
  };
}

export function useAgentForm(storedPhrases: { reset: () => void }) {
  const [registering, setRegistering] = useState<KeyItem | null>(null);
  const [agentPassphrase, setAgentPassphrase] = useState("");
  const [agentLifetime, setAgentLifetime] = useState(0);
  useInputLostOnLock(agentPassphrase !== "");
  const close = useCallback(() => {
    setAgentPassphrase("");
    setAgentLifetime(0);
    storedPhrases.reset();
    setRegistering(null);
  }, [storedPhrases]);
  return {
    registering, setRegistering,
    agentPassphrase, setAgentPassphrase,
    agentLifetime, setAgentLifetime,
    close,
  };
}

export function useStoredPassphraseForm(storedPhrases: { reset: () => void }) {
  const [managingPassphrase, setManagingPassphrase] = useState<KeyItem | null>(null);
  const [storedPhraseName, setStoredPhraseName] = useState("");
  const [storedPhraseSecret, setStoredPhraseSecret] = useState("");
  useInputLostOnLock(storedPhraseSecret !== "");
  const close = useCallback(() => {
    setStoredPhraseName("");
    setStoredPhraseSecret("");
    storedPhrases.reset();
    setManagingPassphrase(null);
  }, [storedPhrases]);
  return {
    managingPassphrase, setManagingPassphrase,
    storedPhraseName, setStoredPhraseName,
    storedPhraseSecret, setStoredPhraseSecret,
    close,
  };
}

export function useRelocateForm() {
  const [relocating, setRelocating] = useState<KeyItem | null>(null);
  const [newName, setNewName] = useState("");
  const [newGroup, setNewGroup] = useState("");
  // nameProblem は、入力した名前を使用できない理由の文（使用できれば ""）。
  const [nameProblem, setNameProblem] = useState("");
  const close = useCallback(() => {
    setNewName("");
    setNewGroup("");
    setNameProblem("");
    setRelocating(null);
  }, []);
  return {
    relocating, setRelocating,
    newName, setNewName,
    newGroup, setNewGroup,
    nameProblem, setNameProblem,
    close,
  };
}

export function useGenerationForm() {
  // chosenVariant は、選んだ鍵の種類（アルゴリズムとビット数）の選択肢の値。空はまだ選んでいないこと。
  const [chosenVariant, setChosenVariant] = useState("");
  const [fileName, setFileName] = useState("");
  const [comment, setComment] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [unencrypted, setUnencrypted] = useState(false);
  const [createGroup, setCreateGroup] = useState("");
  useInputLostOnLock(fileName !== "" || passphrase !== "");
  return {
    chosenVariant, setChosenVariant,
    createGroup, setCreateGroup,
    fileName, setFileName,
    comment, setComment,
    passphrase, setPassphrase,
    unencrypted, setUnencrypted,
  };
}

export function useOrganiser() {
  const [folder, setFolder] = useState<Folder>({ kind: "all" });
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  // ドラッグしている鍵。ドラッグしていなければ null。
  const [dragged, setDragged] = useState<ReadonlySet<string> | null>(null);
  const [moveOutcome, setMoveOutcome] = useState<MoveOutcome | null>(null);
  const [moveTarget, setMoveTarget] = useState("");
  const [listFilter, setListFilter] = useState<ListFilter>("keys");
  const [keyQuery, setKeyQuery] = useState("");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  return {
    folder, setFolder,
    chosen, setChosen,
    dragged, setDragged,
    moveOutcome, setMoveOutcome,
    moveTarget, setMoveTarget,
    listFilter, setListFilter,
    keyQuery, setKeyQuery,
    selectedKey, setSelectedKey,
  };
}
