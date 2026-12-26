package app.movway.tv;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class SkipPlanTest {
    private static final long HOUR = 3_600_000;

    @Test
    public void aPressIsTenSeconds() {
        SkipPlan plan = new SkipPlan();
        assertTrue(plan.press(1, 0, 60_000, HOUR, 0));
        assertEquals(70_000, plan.target());
        assertEquals("+10 s", plan.amount());
    }

    @Test
    public void quickPressesAddUpFromWhereTheRunBegan() {
        SkipPlan plan = new SkipPlan();
        plan.press(1, 0, 60_000, HOUR, 0);
        // The film has not moved yet, so its own position must not be used again.
        plan.press(1, 0, 60_100, HOUR, 50);
        plan.press(1, 0, 60_200, HOUR, 100);
        assertEquals(90_000, plan.target());
        plan.press(-1, 0, 60_300, HOUR, 150);
        assertEquals("+20 s", plan.amount());
    }

    @Test
    public void aHeldKeyIsPacedAndSpeedsUp() {
        SkipPlan plan = new SkipPlan();
        plan.press(1, 0, 0, HOUR, 0);
        assertFalse(plan.press(1, 1, 0, HOUR, 50));
        assertTrue(plan.press(1, 2, 0, HOUR, 140));
        assertEquals(20_000, plan.target());
        assertTrue(SkipPlan.stepMs(20) > SkipPlan.stepMs(2));
        assertTrue(SkipPlan.stepMs(60) > SkipPlan.stepMs(20));
    }

    @Test
    public void staysInsideTheFilm() {
        SkipPlan plan = new SkipPlan();
        plan.press(-1, 0, 4_000, HOUR, 0);
        assertEquals(0, plan.target());
        plan.finish();
        plan.press(1, 0, HOUR - 12_000, HOUR, 0);
        assertEquals(HOUR - 5_000, plan.target());
    }

    @Test
    public void rightNeverGoesBackwardsAtTheVeryEnd() {
        SkipPlan plan = new SkipPlan();
        plan.press(1, 0, HOUR - 2_000, HOUR, 0);
        assertEquals(HOUR - 2_000, plan.target());
    }

    @Test
    public void worksBeforeTheLengthIsKnown() {
        SkipPlan plan = new SkipPlan();
        plan.press(1, 0, 0, -1, 0);
        assertEquals(10_000, plan.target());
    }

    @Test
    public void finishingEndsTheRun() {
        SkipPlan plan = new SkipPlan();
        plan.press(1, 0, 0, HOUR, 0);
        assertEquals(10_000, plan.finish());
        assertFalse(plan.isOpen());
        plan.press(1, 0, 500_000, HOUR, 5_000);
        assertEquals(510_000, plan.target());
    }

    @Test
    public void saysAmountsAndTimesPlainly() {
        SkipPlan plan = new SkipPlan();
        for (int i = 0; i < 8; i++) plan.press(-1, 0, 200_000, HOUR, i);
        assertEquals("\u22121 min 20 s", plan.amount());
        assertEquals("2:09", SkipPlan.clock(129_000));
        assertEquals("1:02:09", SkipPlan.clock(3_729_000));
        assertEquals("0:00", SkipPlan.clock(-5));
    }
}
