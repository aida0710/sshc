package com.github.aida0710.sshc;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Before;
import org.junit.Test;

import java.util.Collections;

public final class BlockedProgramWaitsTest {
    private static final BlockedProgramWaits.Wait WAIT = waitSince("2026-12-08T09:00:00Z");

    private final BlockedProgramWaits waits = new BlockedProgramWaits();

    private static BlockedProgramWaits.Wait waitSince(String changedAt) {
        return new BlockedProgramWaits.Wait("sshc-terminal-one", changedAt, "r100（Claude Code）", "許可待ち · approve Bash");
    }

    @Before
    public void theAppIsOnScreen() {
        waits.appShown();
    }

    @Test
    public void aWaitThatBeginsWhileTheAppIsHiddenIsAnnouncedAtOnce() {
        waits.appHidden();
        assertTrue(waits.begin(WAIT));
    }

    @Test
    public void aWaitNobodySawIsAnnouncedWhenTheAppGoesOutOfSight() {
        assertFalse(waits.begin(WAIT));
        waits.appLeaving(5_000);
        assertEquals(Collections.singletonList(WAIT), waits.appHidden());
    }

    @Test
    public void aWaitThatBeginsBetweenGoingHomeAndTheAppGoingOutOfSightIsAnnounced() {
        waits.appLeaving(5_000);
        assertFalse(waits.begin(WAIT));
        // Web 画面は、見えなくなるまで「見ている」と答える。
        waits.seen(WAIT.tag, 5_500);
        assertEquals(Collections.singletonList(WAIT), waits.appHidden());
    }

    @Test
    public void aWaitThatCameUpJustBeforeGoingHomeIsAnnounced() {
        waits.begin(WAIT);
        waits.seen(WAIT.tag, 5_000);
        waits.appLeaving(5_300);
        assertEquals(Collections.singletonList(WAIT), waits.appHidden());
    }

    @Test
    public void aWaitThePersonSawIsNotAnnouncedOnLeaving() {
        waits.begin(WAIT);
        waits.seen(WAIT.tag, 5_000);
        // 続けて見ているあいだ、Web 画面は何度も知らせる。
        waits.seen(WAIT.tag, 8_000);
        waits.appLeaving(8_100);
        assertTrue(waits.appHidden().isEmpty());
    }

    @Test
    public void aDialogOverTheAppIsNotLeavingIt() {
        waits.begin(WAIT);
        waits.appLeaving(5_000);
        waits.appShown();
        waits.seen(WAIT.tag, 6_000);
        waits.appLeaving(9_000);
        assertTrue(waits.appHidden().isEmpty());
    }

    @Test
    public void oneWaitIsAnnouncedOnceHoweverManyTimesThePersonComesAndGoes() {
        waits.appHidden();
        assertTrue(waits.begin(WAIT));
        assertFalse(waits.begin(waitSince(WAIT.changedAt)));
        waits.appShown();
        waits.appLeaving(5_000);
        assertTrue(waits.appHidden().isEmpty());
    }

    @Test
    public void theNextWaitOfTheSameSessionIsAnnounced() {
        waits.appHidden();
        waits.begin(WAIT);
        // 待ちが終わってすぐ次が始まると、終わったことは届かないことがある（mobile の blockedProgramQueue）。
        assertTrue(waits.begin(waitSince("2026-12-08T09:05:00Z")));
        waits.end(WAIT.tag);
        assertTrue(waits.begin(waitSince("2026-12-08T09:10:00Z")));
    }

    @Test
    public void aWaitThatEndedIsNotAnnouncedOnLeaving() {
        waits.begin(WAIT);
        waits.end(WAIT.tag);
        waits.appLeaving(5_000);
        assertTrue(waits.appHidden().isEmpty());
    }
}
