package com.github.aida0710.sshc;

import android.content.Context;
import android.os.SystemClock;
import android.util.Log;

import org.json.JSONException;
import org.json.JSONObject;

import mobile.Mobile;

/**
 * プログラムがユーザーを待っている（OSC 7501 の blocked）ことをエンジンから受け取り、通知にする。リモートセッションの
 * 待ちも、このアプリのエンジンが接続先のエンジンに尋ねて知らせる。
 * アプリが裏にいる間は Web 画面の JavaScript が止まることがあるので、Web 画面を通さない。
 * 通知の tag は Web 画面の通知と同じなので、押すとそのセッションが開き、見れば取り下げられる。
 */
final class BlockedProgramWatcher {
    private static final String TAG = "sshc";

    private static boolean started;

    /**
     * 終わっていない待ち。知らせるかどうかはすべてここで決める。見ていない待ちだけを知らせるので、
     * アプリの画面が見えているか（MainActivity）と、どの待ちを見せたか（Web 画面）もここに集まる。
     */
    private static final BlockedProgramWaits waits = new BlockedProgramWaits();

    private final Context context;
    private final TerminalNotifications notifications;

    private BlockedProgramWatcher(Context context) {
        this.context = context;
        this.notifications = new TerminalNotifications(context);
    }

    /** プロセスで 1 本だけ動かす。エンジンをまたいで同じスレッドが待つので、サービスが作り直されても増やさない。 */
    static synchronized void ensureStarted(Context context) {
        if (started) return;
        started = true;
        // サービスより長く生きるので、アプリの Context で持つ。
        BlockedProgramWatcher watcher = new BlockedProgramWatcher(context.getApplicationContext());
        Thread thread = new Thread(watcher::watch, "sshc-blocked-programs");
        thread.setDaemon(true);
        thread.start();
    }

    static void appShown() {
        waits.appShown();
    }

    static void appLeaving() {
        waits.appLeaving(SystemClock.elapsedRealtime());
    }

    /** アプリが見えなくなった。見えている間に始まって、見ていない待ちを知らせる。 */
    static void appHidden(TerminalNotifications notifications) {
        // 決めてから出すまでに待ちが終わると、終わった待ちの通知が残る。取り下げ（apply）と順番に行う。
        synchronized (waits) {
            for (BlockedProgramWaits.Wait wait : waits.appHidden()) notifications.showBlockedProgram(wait.tag, wait.heading, wait.body);
        }
    }

    /** Web 画面が、待っているセッションをユーザーに見せている。 */
    static void programWaitSeen(String tag) {
        waits.seen(tag, SystemClock.elapsedRealtime());
    }

    private void watch() {
        while (true) {
            try {
                apply(new JSONObject(Mobile.nextBlockedProgramChange()));
            } catch (JSONException error) {
                Log.e(TAG, "the engine sent a blocked program change that could not be read");
            }
        }
    }

    private void apply(JSONObject change) throws JSONException {
        String runTarget = change.getString("runTarget");
        String tag = TerminalNotifications.sessionTag(runTarget, change.getString("sessionId"));
        if (!change.getBoolean("blocked")) {
            synchronized (waits) {
                waits.end(tag);
                notifications.cancel(tag);
            }
            return;
        }
        BlockedProgramWaits.Wait wait = new BlockedProgramWaits.Wait(
                tag,
                change.getString("changedAt"),
                NativeBridge.limitText(
                        headingOf(change.getString("runTargetAlias"), change.getString("sessionAlias"), change.getString("sessionTitle")),
                        NativeBridge.MAX_NOTIFICATION_TITLE),
                NativeBridge.limitText(
                        bodyOf(context.getString(labelOf(change.getString("kind"))), change.getString("said")),
                        NativeBridge.MAX_NOTIFICATION_BODY));
        synchronized (waits) {
            if (waits.begin(wait)) notifications.showBlockedProgram(wait.tag, wait.heading, wait.body);
        }
    }

    /**
     * Web 画面の通知（web の notificationSubject）と同じ形にする。接続名を先頭に置く。セッションの
     * 名前は接続先のプログラムが変えられるので、接続名の無い見出しは sshc 自身の通知を装える。
     * リモートセッション（runTargetAlias が空文字でない）では、その接続名を、そこから接続した先（alias）の前に置く。
     */
    static String headingOf(String runTargetAlias, String alias, String sessionTitle) {
        if (runTargetAlias.isEmpty() && alias.isEmpty()) return sessionTitle;
        String lastConnection = alias.isEmpty() ? runTargetAlias : alias;
        String connections = runTargetAlias.isEmpty() || alias.isEmpty() ? lastConnection : runTargetAlias + " › " + alias;
        return lastConnection.equals(sessionTitle) ? connections : connections + "（" + sessionTitle + "）";
    }

    /** サイドバーのセッションの行（web の programStatusText）と同じ形にする。 */
    static String bodyOf(String label, String said) {
        return said.isEmpty() ? label : label + " · " + said;
    }

    private static int labelOf(String kind) {
        switch (kind) {
            case "permission":
                return R.string.blocked_program_permission;
            case "question":
                return R.string.blocked_program_question;
            case "auth":
                return R.string.blocked_program_auth;
            default:
                return R.string.blocked_program_waiting;
        }
    }
}
