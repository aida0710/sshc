// 同じブラウザのタブどうしで、Vault をロックしたこと・ロックを解除したことを知らせる。

const vaultLockChannelName = "sshc.vault-lock.v1";
const vaultLockedMessage = "locked";
const vaultUnlockedMessage = "unlocked";

export function announceVaultLocked(): void {
  announce(vaultLockedMessage);
}

// announceVaultUnlocked は、エンジンに確かめるきっかけだけを渡す。受けたタブは、この知らせだけでは開かない。
export function announceVaultUnlocked(): void {
  announce(vaultUnlockedMessage);
}

function announce(message: string): void {
  if (typeof BroadcastChannel === "undefined") return;
  try {
    const channel = new BroadcastChannel(vaultLockChannelName);
    channel.postMessage(message);
    channel.close();
  } catch {
    // Polling remains the fallback when BroadcastChannel is unavailable or denied.
  }
}

export function observeVaultLocked(onLocked: () => void): () => void {
  return observe(vaultLockedMessage, onLocked);
}

export function observeVaultUnlocked(onUnlocked: () => void): () => void {
  return observe(vaultUnlockedMessage, onUnlocked);
}

function observe(message: string, onMessage: () => void): () => void {
  if (typeof BroadcastChannel === "undefined") return () => undefined;
  try {
    const channel = new BroadcastChannel(vaultLockChannelName);
    const receive = (event: MessageEvent<unknown>) => {
      if (event.data === message) onMessage();
    };
    channel.addEventListener("message", receive);
    return () => {
      channel.removeEventListener("message", receive);
      channel.close();
    };
  } catch {
    return () => undefined;
  }
}
