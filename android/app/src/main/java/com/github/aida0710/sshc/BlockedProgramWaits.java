package com.github.aida0710.sshc;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * プログラムの待ち（OSC 7501 の blocked）のうち、終わっていないものと、それを知らせたか、見たかを持つ。通知を出すのは
 * BlockedProgramWatcher で、ここは、いつどれを知らせるかだけを決める。
 *
 * 待ちが始まったことはエンジンのスレッドから、アプリが見えなくなったことは UI スレッドから、見たことは Web 画面の
 * スレッドから届く。見えているかどうかも同じ lock の中に持つので、見えなくなる瞬間に始まった待ちも、begin か
 * appHidden のどちらかが必ず知らせる。
 */
final class BlockedProgramWaits {
    /** 1 つの待ち。 */
    static final class Wait {
        final String tag;
        /** 待ちが始まった時刻。同じセッションの次の待ちと見分ける。 */
        final String changedAt;
        final String heading;
        final String body;

        Wait(String tag, String changedAt, String heading, String body) {
            this.tag = tag;
            this.changedAt = changedAt;
            this.heading = heading;
            this.body = body;
        }
    }

    /**
     * アプリを離れるこれだけ前から画面に出ていた待ちだけを、見たものとして扱う。これより短いと、出たことに気づく前に
     * ホームへ戻る操作を始めている。
     */
    static final long SEEN_BEFORE_LEAVING_MS = 1_000;

    private enum App { SHOWN, LEAVING, HIDDEN }

    private static final long NOT_SEEN = -1;

    private static final class Held {
        final Wait wait;
        boolean announced;
        long seenAt = NOT_SEEN;

        Held(Wait wait) {
            this.wait = wait;
        }
    }

    private final Map<String, Held> held = new LinkedHashMap<>();
    // サービスは画面より先に動きうるので、画面が出るまでは見えていない。
    private App app = App.HIDDEN;
    private long leftAt;

    /** 待ちが始まった。今すぐ知らせるなら true を返す。見えている間に始まった待ちは、見えなくなるときに決める。 */
    synchronized boolean begin(Wait wait) {
        Held known = held.get(wait.tag);
        if (known != null && known.wait.changedAt.equals(wait.changedAt)) return false;
        Held begun = new Held(wait);
        held.put(wait.tag, begun);
        begun.announced = app == App.HIDDEN;
        return begun.announced;
    }

    synchronized void end(String tag) {
        held.remove(tag);
    }

    /**
     * Web 画面が、待っているセッションをユーザーに見せている。now は OS の起動からの時刻。
     *
     * アプリを離れ始めてから見えなくなるまでの 1〜3 秒は数えない。Web 画面はそのあいだも表示中のつもりでいるが、
     * ユーザーはもうホームやほかのアプリへ移っている。
     */
    synchronized void seen(String tag, long now) {
        Held known = held.get(tag);
        if (app == App.SHOWN && known != null && known.seenAt == NOT_SEEN) known.seenAt = now;
    }

    synchronized void appShown() {
        app = App.SHOWN;
    }

    /** アプリを離れ始めた（onPause）。ダイアログを重ねただけのときは、appHidden の前に appShown が来る。 */
    synchronized void appLeaving(long now) {
        app = App.LEAVING;
        leftAt = now;
    }

    /** アプリが見えなくなった。まだ知らせていない、見てもいない待ちを、知らせたことにして返す。 */
    synchronized List<Wait> appHidden() {
        app = App.HIDDEN;
        List<Wait> unseen = new ArrayList<>();
        for (Held known : held.values()) {
            boolean seen = known.seenAt != NOT_SEEN && leftAt - known.seenAt >= SEEN_BEFORE_LEAVING_MS;
            if (known.announced || seen) continue;
            known.announced = true;
            unseen.add(known.wait);
        }
        return unseen;
    }
}
