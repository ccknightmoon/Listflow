import { describe, expect, it } from "vitest";
import { buildReport, firstOfMonthUtc, levelFor, usageAdmins, usageLimits, warningLines } from "./storage-usage";

const MB = 1024 * 1024;
const limits = usageLimits({});

describe("storage + download warnings", () => {
  it("free-plan limits by default, overridable", () => {
    expect(limits).toEqual({ storageBytes: 1024 * MB, downloadBytes: 5 * 1024 * MB });
    expect(usageLimits({ STORAGE_LIMIT_MB: "102400", DOWNLOAD_LIMIT_GB: "250" }).downloadBytes).toBe(250 * 1024 * MB);
  });

  it("levels", () => {
    expect(levelFor(0.5, 0.75, 0.9)).toBe("ok");
    expect(levelFor(0.75, 0.75, 0.9)).toBe("warn");
    expect(levelFor(0.95, 0.75, 0.9)).toBe("full");
  });

  it("downloads = eBay proxy + AI reads; photos sent to eBay counted apart", () => {
    const r = buildReport(410 * MB, [
      { kind: "ebay_proxy", bytes: 2000 * MB, files: 2000 },
      { kind: "ai", bytes: 1200 * MB, files: 750 },
      { kind: "ebay_upload", bytes: 900 * MB, files: 1000 },
    ], limits, "2026-12-01");
    expect(r.storage.level).toBe("ok");
    expect(r.downloads.bytes).toBe(3200 * MB);
    expect(r.downloads.level).toBe("warn");
    expect(r.sentToEbay).toEqual({ files: 1000, bytes: 900 * MB });
    expect(warningLines(r)).toHaveLength(1);
    expect(warningLines(r)[0]).toMatch(/downloads this month are about 63%/);
  });

  it("storage warning in plain words; nothing when all is fine", () => {
    const r = buildReport(800 * MB, [], limits, "2026-12-01");
    expect(warningLines(r)[0]).toMatch(/^Photo storage is 78% full \(800 MB of 1\.0 GB\)/);
    expect(warningLines(buildReport(100 * MB, [], limits, "2026-12-01"))).toEqual([]);
  });

  it("month start and admins", () => {
    expect(firstOfMonthUtc(Date.UTC(2026, 11, 13, 22))).toBe("2026-12-01");
    expect(usageAdmins({ ADMIN_USER_IDS: "6c0e7bd3-3668-4990-b8a4-70d9f6a1ac61, junk" })).toEqual(["6c0e7bd3-3668-4990-b8a4-70d9f6a1ac61"]);
  });
});
