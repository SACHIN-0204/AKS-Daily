import { isWithinWinterWindow, isWinterSeason } from "../utils/season";

describe("winter season window", () => {
    const d = (y, m, day) => new Date(y, m - 1, day);

    test("on from 1 Dec through 15 Jan", () => {
        expect(isWithinWinterWindow(d(2026, 12, 1))).toBe(true);
        expect(isWithinWinterWindow(d(2026, 12, 25))).toBe(true);
        expect(isWithinWinterWindow(d(2027, 1, 1))).toBe(true);
        expect(isWithinWinterWindow(d(2027, 1, 15))).toBe(true);
    });

    test("off the rest of the year", () => {
        expect(isWithinWinterWindow(d(2027, 1, 16))).toBe(false);
        expect(isWithinWinterWindow(d(2026, 7, 10))).toBe(false);
        expect(isWithinWinterWindow(d(2026, 11, 30))).toBe(false);
    });

    test("?snow= override beats the date", () => {
        sessionStorage.clear();
        expect(isWinterSeason(d(2026, 7, 10), "?snow=on")).toBe(true);
        expect(isWinterSeason(d(2026, 12, 25), "?snow=off")).toBe(false);
        // remembered for later navigation (no query string)
        expect(isWinterSeason(d(2026, 12, 25), "")).toBe(false);
        expect(isWinterSeason(d(2026, 12, 25), "?snow=auto")).toBe(true);
        sessionStorage.clear();
    });
});
