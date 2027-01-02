package com.github.aida0710.sshc;

import android.view.HapticFeedbackConstants;
import android.webkit.JavascriptInterface;

import java.io.IOException;
import java.io.OutputStream;
import java.util.Base64;

/** 信頼済みloopback UIとAndroid固有機能をつなぐ最小のbridge。 */
final class NativeBridge {
    interface Host {
        void chooseSaveDestination(String requestId, String suggestedName, String mimeType);
        void notifyTransfer(String status);
        /** barColour は 0xFFrrggbb。 */
        void setAppearance(String appearance, int barColour);
        /** "granted"、"denied"、"default" のいずれか。 */
        String notificationPermission();
        void requestNotificationPermission();
        void showNotification(String tag, String title, String body);
        /** Web 画面が、待っているセッションをユーザーに見せている。 */
        void programWaitSeen(String tag);
        /** tag の通知を取り下げる。Web 画面がそのセッションを見せたか、閉じたとき。 */
        void cancelNotification(String tag);
        /** 押されたまま Web 画面が受け取っていない通知の tag。無ければ空文字。 */
        String takeOpenedNotification();
        void chooseFolder(String requestId);
        /** 選んだフォルダの一覧（JSON）。無ければ空文字。 */
        String takeChosenFolder(String requestId);
        void releaseChosenFolder();
        /** constant は HapticFeedbackConstants の値。 */
        void performHapticFeedback(int constant);
        /** Web 画面が最初の画面を中身まで描いた。起動のスプラッシュをやめてよい。 */
        void firstScreenShown();
        /** taken が false のとき、戻るは Android が受ける（PageBackCallback）。 */
        void setBackTakenByPage(boolean taken);
        /** 画面の角の丸みの WebView への入り込み（ScreenCorners の JSON）。 */
        String screenCorners();
    }

    /** ユーザーが選んだ保存先。開くと前の内容が消えるので、書き込む内容が届くまで開かない。 */
    interface SaveDestination {
        OutputStream open() throws IOException;
    }

    /** 振動の種類が無いときの hapticFeedbackConstant の値。 */
    static final int NO_HAPTIC_FEEDBACK = -1;

    // 通知に載せる文字数の上限。プログラムが送る本文を際限なく Android へ渡さない。
    static final int MAX_NOTIFICATION_TITLE = 200;
    static final int MAX_NOTIFICATION_BODY = 2000;

    private final Host host;
    private String saveRequestId;
    private SaveDestination saveDestination;
    // 最初の書き込みで saveDestination を開くまで null。
    private OutputStream saveOutput;

    NativeBridge(Host host) {
        this.host = host;
    }

    /** Androidのdocument pickerを開く。空文字は受付済み、それ以外は安定した失敗code。 */
    @JavascriptInterface
    public String chooseSave(String requestId, String suggestedName, String mimeType) {
        if (!validRequestId(requestId)) return "invalid_request";
        host.chooseSaveDestination(requestId, safeFileName(suggestedName), safeMimeType(mimeType));
        return "";
    }

    /** 選択済みdestinationへ1 chunkを書き込む。 */
    @JavascriptInterface
    public synchronized String writeSaveChunk(String requestId, String encoded) {
        if (!requestId.equals(saveRequestId)) return "save_not_ready";
        byte[] chunk;
        try {
            chunk = Base64.getDecoder().decode(encoded);
        } catch (IllegalArgumentException error) {
            return "invalid_chunk";
        }
        try {
            openedSaveOutput().write(chunk);
            return "";
        } catch (IOException | RuntimeException error) {
            closeSave();
            return "save_write_failed";
        }
    }

    /** 保存を完了し、document providerへflushする。空の内容ならchunkは届かないので、ここで保存先を開いて空にする。 */
    @JavascriptInterface
    public synchronized String finishSave(String requestId) {
        if (!requestId.equals(saveRequestId)) return "save_not_ready";
        try {
            openedSaveOutput().close();
            // 閉じ終えたものを、closeSave にもう一度閉じさせない。
            saveOutput = null;
            closeSave();
            return "";
        } catch (IOException | RuntimeException error) {
            closeSave();
            return "save_finish_failed";
        }
    }

    /** ContentResolver は、保存先を開けないとき null を返すことも、RuntimeException を投げることもある。 */
    private OutputStream openedSaveOutput() throws IOException {
        if (saveOutput == null) saveOutput = saveDestination.open();
        if (saveOutput == null) throw new IOException("the save destination could not be opened");
        return saveOutput;
    }

    @JavascriptInterface
    public synchronized void cancelSave(String requestId) {
        if (requestId.equals(saveRequestId)) closeSave();
    }

    /** Web画面を離れていても分かる転送結果をAndroid通知へ渡す。 */
    @JavascriptInterface
    public void notifyTransfer(String status) {
        if ("completed".equals(status) || "failed".equals(status)) host.notifyTransfer(status);
    }

    /**
     * Web UIとsystem barの明暗と色を一致させる。barColour はWebの上のバーの色（#rrggbb）。
     * テーマごとに違うので、Android側に色の表を持たずWebから受け取る。
     */
    @JavascriptInterface
    public void setAppearance(String appearance, String barColour) {
        if (!"light".equals(appearance) && !"dark".equals(appearance)) return;
        if (barColour == null || !barColour.matches("#[0-9a-fA-F]{6}")) return;
        host.setAppearance(appearance, 0xFF000000 | Integer.parseInt(barColour.substring(1), 16));
    }

    /** Android の通知の許可の状態。ブラウザの Notification.permission と同じ 3 つの値を返す。 */
    @JavascriptInterface
    public String notificationPermission() {
        return host.notificationPermission();
    }

    /**
     * 押された通知の tag を 1 度だけ返す。Web 画面は起動したときと
     * sshc-android-notification-opened イベントを受けたときに呼ぶ。
     * 画面を読み込み直しても、アプリを開き直しても、押された通知を取りこぼさない。
     */
    @JavascriptInterface
    public String takeOpenedNotification() {
        return host.takeOpenedNotification();
    }

    /**
     * Android のフォルダの選択画面を開く。空文字は受付済み、それ以外は安定した失敗 code。
     * 結果は sshc-android-folder イベントで知らせ、一覧は takeChosenFolder で受け取る。
     */
    @JavascriptInterface
    public String chooseFolder(String requestId) {
        if (!validRequestId(requestId)) return "invalid_request";
        host.chooseFolder(requestId);
        return "";
    }

    @JavascriptInterface
    public String takeChosenFolder(String requestId) {
        if (!validRequestId(requestId)) return "";
        return host.takeChosenFolder(requestId);
    }

    /** 選んだフォルダのファイルを読み終えたら、渡すのをやめる。 */
    @JavascriptInterface
    public void releaseChosenFolder() {
        host.releaseChosenFolder();
    }

    /** 通知の許可を求める。結果は sshc-android-notification-permission イベントで Web 画面へ返る。 */
    @JavascriptInterface
    public void requestNotificationPermission() {
        host.requestNotificationPermission();
    }

    /** 空文字は表示した、それ以外は安定した失敗 code。同じ tag の通知は置き換わる。 */
    @JavascriptInterface
    public String showNotification(String tag, String title, String body) {
        if (!validNotificationTag(tag)) return "invalid_notification";
        if (!"granted".equals(host.notificationPermission())) return "notifications_blocked";
        host.showNotification(tag, limitText(title, MAX_NOTIFICATION_TITLE), limitText(body, MAX_NOTIFICATION_BODY));
        return "";
    }

    /**
     * tag のセッションでプログラムがユーザーを待っていて、Web 画面がそれを見せていることを知らせる。
     * 見ていない待ちだけを、アプリを離れるときに通知する（BlockedProgramWaits）。
     */
    @JavascriptInterface
    public void programWaitSeen(String tag) {
        if (!validNotificationTag(tag)) return;
        host.programWaitSeen(tag);
    }

    /** tag の通知を取り下げる。出していなければ何も起きない。 */
    @JavascriptInterface
    public void cancelNotification(String tag) {
        if (!validNotificationTag(tag)) return;
        host.cancelNotification(tag);
    }

    /**
     * 触って分かる反応（振動）を鳴らす。種類は Web 画面の HapticFeedback（web/src/android/haptics.ts）。
     * システムの振動の設定に従わせるため、Vibrator ではなく View の performHapticFeedback で鳴らす。
     */
    @JavascriptInterface
    public void performHapticFeedback(String feedback) {
        int constant = hapticFeedbackConstant(feedback);
        if (constant != NO_HAPTIC_FEEDBACK) host.performHapticFeedback(constant);
    }

    /** 戻るを Web 画面が受けるかどうかを知らせる。Home の一番上やロック画面で何も開いていないとき false。 */
    @JavascriptInterface
    public void setBackTakenByPage(boolean taken) {
        host.setBackTakenByPage(taken);
    }

    /**
     * 画面の角の丸みが WebView の四隅にどれだけ入り込んでいるか（ScreenCorners の JSON）。Web 画面は
     * 起動したときと、sshc-android-screen-corners イベントを受けたとき（回転、キーボードの開閉）に読む。
     */
    @JavascriptInterface
    public String screenCorners() {
        return host.screenCorners();
    }

    /** 最初の画面を中身まで描いたことを知らせる。Web 画面はページを読み込むたびに 1 回呼ぶ。 */
    @JavascriptInterface
    public void firstScreenShown() {
        host.firstScreenShown();
    }

    /** keyPress はキーボードのキーと同じ反応。長押しの反応は、ページが長押しを受けたときに WebView が自分で鳴らす。 */
    static int hapticFeedbackConstant(String feedback) {
        if ("keyPress".equals(feedback)) return HapticFeedbackConstants.KEYBOARD_TAP;
        return NO_HAPTIC_FEEDBACK;
    }

    /**
     * requestId の保存先を受け取る。ページは保存を1件ずつ行うので、残っている前の保存は、ページが
     * 読み込み直されるなどして続きの来ないもの。閉じて置き換える。
     */
    synchronized void acceptSaveDestination(String requestId, SaveDestination destination) {
        closeSave();
        saveRequestId = requestId;
        saveDestination = destination;
    }

    synchronized void close() {
        closeSave();
    }

    private void closeSave() {
        if (saveOutput != null) {
            try {
                saveOutput.close();
            } catch (IOException ignored) {
            }
        }
        saveOutput = null;
        saveDestination = null;
        saveRequestId = null;
    }

    static boolean validRequestId(String value) {
        return value != null && value.matches("[A-Za-z0-9_-]{8,96}");
    }

    /** リモートセッションのセッションの tag は、リモートセッションの ID（英数字と . _ -。64 文字まで）を @ のあとに持つ。 */
    static boolean validNotificationTag(String value) {
        return value != null && value.matches("[A-Za-z0-9_-]{1,128}(@[A-Za-z0-9._-]{1,64})?");
    }

    static String limitText(String value, int limit) {
        if (value == null) return "";
        String visible = value.replaceAll("[\\p{Cntrl}&&[^\n]]", " ").trim();
        return visible.length() <= limit ? visible : visible.substring(0, limit);
    }

    static String safeFileName(String value) {
        if (value == null) return "download";
        String safe = value.replaceAll("[\\\\/\\p{Cntrl}]", "_").trim();
        if (safe.isEmpty()) return "download";
        return safe.length() <= 160 ? safe : safe.substring(0, 160);
    }

    static String safeMimeType(String value) {
        if (value != null && value.matches("[A-Za-z0-9!#$&^_.+-]+/[A-Za-z0-9!#$&^_.+-]+")) return value;
        return "application/octet-stream";
    }
}
