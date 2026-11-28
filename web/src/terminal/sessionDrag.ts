// Sidebar sessions can be dropped into a workspace or onto a terminal pane.
// The drop target decides whether to move the session or split the view.
export const sessionDragMimeType = "application/x-sshc-session";

// paneDragMimeType は、ほかのペインと並んだペインを、見出しをつかんで動かすドラッグに載せる種類である。
// ペインは、これが載っていれば入れ替えか移動にし、セッションだけが載っていれば新しいペインとして分割する。
export const paneDragMimeType = "application/x-sshc-split-view-pane";
