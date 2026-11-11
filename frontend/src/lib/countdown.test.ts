import { describe, expect, it } from "vitest";
import { VOTE_CUTOFF_MS, acceptingVotes, describeDuration, effectiveStatus, formatRemaining } from "./countdown.ts";

const END = 1_800_000_000; // unix seconds
const at = (secondsBeforeEnd: number) => END * 1000 - secondsBeforeEnd * 1000;

describe("voting countdown", () => {
  it("treats an open election as closed once its end time has passed", () => {
    expect(effectiveStatus("Open", END, at(1))).toBe("Open");
    expect(effectiveStatus("Open", END, at(0))).toBe("Closed");
    expect(effectiveStatus("Setup", null, at(0))).toBe("Setup");
    expect(effectiveStatus("Closed", END, at(100))).toBe("Closed");
  });

  it("stops accepting new votes 30 seconds before the end", () => {
    expect(VOTE_CUTOFF_MS).toBe(30_000);
    expect(acceptingVotes("Open", END, at(31))).toBe(true);
    expect(acceptingVotes("Open", END, at(30))).toBe(false);
    expect(acceptingVotes("Open", END, at(-5))).toBe(false);
    expect(acceptingVotes("Setup", null, at(0))).toBe(false);
  });

  it("formats remaining time compactly", () => {
    expect(formatRemaining(0)).toBe("0s");
    expect(formatRemaining(-1000)).toBe("0s");
    expect(formatRemaining(12_400)).toBe("12s");
    expect(formatRemaining((4 * 60 + 3) * 1000)).toBe("4m 03s");
    expect(formatRemaining((3600 + 5 * 60 + 9) * 1000)).toBe("1h 05m 09s");
    expect(formatRemaining((2 * 86_400 + 3 * 3600 + 5 * 60) * 1000)).toBe("2d 3h 05m");
  });

  it("describes durations in words", () => {
    expect(describeDuration(600)).toBe("10 minutes");
    expect(describeDuration(3600)).toBe("1 hour");
    expect(describeDuration(90_000)).toBe("1 day 1 hour");
  });
});
