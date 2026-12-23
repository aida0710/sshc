---
title: Split view
description: Keep multiple splits of up to four panes and switch between them in the sidebar.
---

# Split view

Arrange SSH and local shell sessions in up to four panes. You can choose sessions from any workspace on the selected sshc engine.

## Arrange sessions

1. Open sessions.
2. Drag a session from the sidebar to the top, bottom, left, or right of a terminal.
3. Drop it in the highlighted area to add a pane there.

You can also choose **Show in split view on the right** or **Show in split view below** from the **…** menu in a terminal heading, then pick the session to add. On a tablet, you can also long-press a session's row in the sidebar to add that session. **New session** opens a new pane with a duplicate of the session, a local shell or another connection; with no other session to add, the menu goes straight to that choice. These actions split the selected pane.

Adding a pane evens out the panes in the same row (or column, when added below). A side where some pane would drop below its minimum size (wide enough for its heading's buttons, tall enough for its heading and one row of the terminal) cannot take another pane, and that menu item is unavailable.

Assign keys to **Split right** and **Split below** under **Settings → Keyboard shortcuts** to open the same choice from the keyboard (they have no default keys).

Dropping a session's sidebar row onto a workspace in the sidebar still moves its workspace membership, and leaves it in its split.

## Switch between splits

Splitting a session displayed on its own creates a split under **Split views**, above **Workspaces** in the sidebar. Splits are named **Split 1**, **Split 2**, and so on, in creation order. Numbers are not reused after a split is dissolved. You can keep up to eight splits, with up to four panes each. Splitting within a displayed split adds a pane to it.

Select a split's row to return to its arrangement. The small map at the row's left shows how its panes are arranged, and the number at its right is how many sessions it holds. Beneath the row, each session in the split has its own row: a status dot and its name, with the destination under the name. Selecting one opens the split with that pane focused. In the workspace tree, a session in a split shows a small map with its own pane highlighted.

Selecting a session in a split in the sidebar opens its split and focuses that pane. Selecting a session in no split shows it alone while keeping every split available under **Split views**.

A session can belong to only one split. Adding it to another split removes it from the original one. If only one pane remains, the original split dissolves. Workspace membership does not change.

## Operate panes

| Action | How |
| --- | --- |
| Resize | Drag a divider, or focus it and use the arrow keys. Ratios range from 10% to 90%, and no pane gets smaller than its heading and one row of the terminal, or narrower than its heading's buttons. Narrowing the window keeps this size too, as long as every pane fits |
| Swap or move | Drag a pane by the name in its heading onto the middle of another pane to swap them, or near one of its edges to move the pane beside that edge. On a touch screen, the heading does not drag, so that its name can be selected. A session's row under **Split views** in the sidebar can also be dragged onto a pane's edge to move it there. You can also choose **…** → **Move pane** in one pane's heading, then **…** → **Swap with this pane** in the other's |
| Focus one pane | Choose **…** → **Focus pane** in its heading. While it is focused, select **Exit focus** in its heading or press Esc to restore the split |
| Remove from split view | Select the **×** in its heading (named “Remove *session name* from split view”), or **Remove from split view** in the terminal's **…** menu. On a tablet, long-pressing the session's row in the sidebar offers it too. The session keeps running and remains in the sidebar. At mobile widths, use the terminal's **…** menu |
| Drag out to the sidebar | Drag the pane by the name in its heading, or its session's row under **Split views**, onto the sidebar. Dropped on another workspace, the session also moves to that workspace; dropped on a session of its own workspace, it also goes just before that session. Dropped back on the **Split views** list, nothing changes |
| Select another pane | Click the pane or select its session in the sidebar. Within the terminal, Ctrl+Alt+Left/Right also moves between panes |

The selected pane has a colored border. Choose **…** → **Dissolve** on a split's row to remove that split (on a computer, the **×** that appears on the row under the pointer, or right-click the row → **Dissolve**), or remove sessions from it until only one remains. Neither action closes the sessions themselves. When a session exits or is deleted, its pane is removed, even from a split that is not displayed. Splits with fewer than two remaining panes dissolve.

## Mobile and persistence

Mobile widths show one pane at a time. If you narrow the window during split view, switch panes using the session names at the top. The sidebar still lets you switch between splits. Widening the window restores the split.

Splits and arrangements are not saved to the server or browser storage. Reloading the browser tab clears split view. Switching the remote session's engine does not: each engine's splits are remembered, and switching back shows them as they were.

See [Workspaces](./workspace) for grouping sessions in the sidebar.
