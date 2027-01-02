// 生成物である。手で編集しない。
//
// 出どころは internal/httpserver/remote_engine_forwards.go で、配っているのは cmd/rulegen である。
// 変えるならあちらを変えて make generate を走らせること。

// リモートセッションの操作のうち、ファイルの中身を運ぶもの。path は /api/v1/engines/<実行先の ID> のあとの、ルートの型である。
export const forwardedFileRoutes = [
  { method: "GET", path: "/sftp/local/text" },
  { method: "PUT", path: "/sftp/local/text" },
  { method: "GET", path: "/sftp/local/preview" },
  { method: "GET", path: "/sftp/local/thumbnail" },
  { method: "GET", path: "/sftp/local/download" },
  { method: "GET", path: "/sftp/:alias/preview" },
  { method: "GET", path: "/sftp/:alias/thumbnail" },
  { method: "GET", path: "/sftp/:alias/text" },
  { method: "PUT", path: "/sftp/:alias/text" },
  { method: "GET", path: "/sftp/:alias/download" },
  { method: "GET", path: "/sftp/:alias/archive" },
  { method: "PATCH", path: "/sftp/:alias/uploads/:id" },
  { method: "GET", path: "/terminal/sessions/:id/conversation/images/:image" },
  { method: "POST", path: "/terminal/sessions/:id/conversation/images" },
  { method: "POST", path: "/terminal/backgrounds" },
  { method: "GET", path: "/terminal/backgrounds/:name" },
] as const;
