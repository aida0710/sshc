// unattendedRequest は、ユーザーの操作ではなく、画面が自分で続ける通信（一覧や設定の定期的な読み直し、切れた
// ターミナルのつなぎ直しなど）に渡すオプションである。
//
// エンジンに届かないだけなら、次の回でまた試すので、共通の失敗の知らせは出さない。切れていることは、ターミナルの上の
// 知らせやリモートセッションの断りが言う。共通の知らせは閉じるまで残るので、つながったあとも画面の上をふさぐ。
export const unattendedRequest = { locallyHandledCodes: ["network_request_failed"] } as const;
