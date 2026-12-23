// EndableRead は、繰り返す読み取り（設定、転送の一覧）である。前の答えを待っているあいだは、次を始めない。
export type EndableRead = {
  start(): Promise<void>;
  // end は、答えを待っている読み取りを終わらせ、次の start がすぐ読み始められるようにする。答えない接続先を離れた
  // ときに、その答えが次の読み取りを止め続けないためである。
  end(): void;
};

// createEndableRead は、read を1つずつ走らせる。read は渡された signal で要求を送り、終わらせられたあと
// （signal.aborted）は何も変えない。
export function createEndableRead(read: (signal: AbortSignal) => Promise<void>): EndableRead {
  let running: AbortController | null = null;
  return {
    async start() {
      if (running !== null) return;
      const controller = new AbortController();
      running = controller;
      try {
        await read(controller.signal);
      } finally {
        if (running === controller) running = null;
      }
    },
    end() {
      running?.abort();
      running = null;
    },
  };
}
