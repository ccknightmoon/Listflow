import { describe, expect, it } from "vitest";
import { buildBatchRows, hideKeysFor, rowLine, skuRangeText, type RowDraft, type RowJob, type RowSession } from "./batch-rows";

// Sel's real batches on Dec 16, 2026 (ids shortened). Every expected line
// below was checked against the database by hand.
const D = (id: string, sku: string | null, listed = true, extra: Partial<RowDraft> = {}): RowDraft => ({ id, sku, listed, scheduled: false, lot: false, held: false, ...extra });
const J = (batch_id: string, kind: string, status: string, created_at: string, draft_id: string | null, input_draft: string | null = null): RowJob => ({ batch_id, kind, status, created_at, draft_id, input_draft });

function realData() {
  const drafts: RowDraft[] = [];
  const jobs: RowJob[] = [];
  // Dec 11: 9 drafts never listed (157, 1955 + 7 without a SKU).
  const dec11 = ["157", "1955", null, null, null, null, null, null, null];
  dec11.forEach((sku, i) => { drafts.push(D(`e${i}`, sku, false)); jobs.push(J("B11", "analyze", "done", "2026-12-11T23:24:43Z", `e${i}`)); });
  // Dec 12: two listing runs (phone batch gone): 11 items, all listed; the
  // second run re-sent 5 of the first run's failures.
  const dec12 = ["1751", "1752", "1753", "1754", "1755", "1756", "1757", "1758", "1759", "1760", "13335"];
  dec12.forEach((sku, i) => { drafts.push(D(`t${i}`, sku)); jobs.push(J("R12a", "publish", i % 3 ? "done" : "dead", "2026-12-12T19:33:16Z", i % 3 ? `t${i}` : null, `t${i}`)); });
  [0, 2, 3, 6, 7].forEach((i) => jobs.push(J("R12b", "publish", "done", "2026-12-13T02:18:05Z", `t${i}`, `t${i}`)));
  // Dec 13: server batch 1762-1767, all listed; its phone copy points at it.
  ["1762", "1763", "1764", "1765", "1766", "1767"].forEach((sku, i) => { drafts.push(D(`w${i}`, sku)); jobs.push(J("B13", "analyze", "done", "2026-12-13T23:32:48Z", `w${i}`)); if (i % 2) jobs.push(J("B13", "publish", "done", "2026-12-13T23:55:11Z", `w${i}`, `w${i}`)); });
  // Dec 14: server batch 1768-1777; 1771 not listed; a jacket draft deleted
  // after its listing failed; one analysis with no draft (look split).
  ["1768", "1769", "1770", "1771", "1772", "1773", "1774", "1775", "1776", "1777"].forEach((sku, i) => { drafts.push(D(`j${i}`, sku, sku !== "1771")); jobs.push(J("B14", "analyze", "done", "2026-12-14T22:13:05Z", `j${i}`)); });
  jobs.push(J("B14", "group", "done", "2026-12-14T20:34:44Z", null));
  jobs.push(J("B14", "analyze", "done", "2026-12-14T22:13:05Z", null));
  jobs.push(J("B14", "publish", "dead", "2026-12-15T03:45:20Z", null, "gone-jacket"));
  // Dec 15: phone batch 1778-1787 + 13336, closed, listed by a run on Dec 16.
  const dec15 = ["1778", "1779", "1780", "1781", "1782", "1783", "1784", "1785", "1786", "1787", "13336"];
  dec15.forEach((sku, i) => { drafts.push(D(`p${i}`, sku)); if (sku !== "1784") jobs.push(J("R16", "publish", "done", "2026-12-16T00:55:20Z", `p${i}`, `p${i}`)); });
  const sessions: RowSession[] = [
    { id: "S15", createdAt: "2026-12-15T18:32:54Z", closed: true, draftIds: dec15.map((_, i) => `p${i}`), serverBatchId: null, photoCount: 0, itemCount: 11, handedOff: 0, line: "", cover: null },
    { id: "S13", createdAt: "2026-12-13T23:32:05Z", closed: false, draftIds: [], serverBatchId: "B13", photoCount: 74, itemCount: 6, handedOff: 6, line: "", cover: null },
    { id: "S14a", createdAt: "2026-12-14T07:17:28Z", closed: false, draftIds: [], serverBatchId: null, photoCount: 25, itemCount: 2, handedOff: 0, line: "2 items to check", cover: null },
    { id: "S14b", createdAt: "2026-12-14T06:23:59Z", closed: false, draftIds: [], serverBatchId: null, photoCount: 58, itemCount: 0, handedOff: 0, line: "58 photos", cover: null },
  ];
  return { jobs, drafts: new Map(drafts.map((d) => [d.id, d])), sessions };
}

describe("buildBatchRows on Sel's real batches", () => {
  const { jobs, drafts, sessions } = realData();
  const rows = buildBatchRows(jobs, drafts, sessions);
  const byKey = (k: string) => rows.find((r) => r.key === k)!;

  it("shows one row per photo batch, newest first, and hides listing runs", () => {
    expect(rows.map((r) => r.key)).toEqual(["s:S15", "b:B14", "s:S14a", "s:S14b", "b:B13", "r:R12a", "b:B11"]);
  });

  it("Dec 15: 11 listed, done", () => {
    expect(byKey("s:S15")).toMatchObject({ section: "done", items: 11, listed: 11, skuRange: "SKU 1778-1787, 13336", line: "11 listed" });
  });

  it("Dec 14: 9 listed, 1771 still to list, deleted jacket not counted", () => {
    expect(byKey("b:B14")).toMatchObject({ section: "needs", items: 10, listed: 9, toList: 1, toListSkus: ["1771"], line: "9 listed · 1 not listed yet (1771)", skuRange: "SKU 1768-1777" });
  });

  it("Dec 13: 6 listed, done, phone copy merged in", () => {
    expect(byKey("b:B13")).toMatchObject({ section: "done", items: 6, listed: 6, line: "6 listed" });
    expect(rows.some((r) => r.key === "s:S13")).toBe(false);
  });

  it("Dec 12: both runs make one row of 11 listed (failed tries listed later count as listed)", () => {
    expect(byKey("r:R12a")).toMatchObject({ kind: "recovered", section: "done", items: 11, listed: 11, line: "11 listed", skuRange: "SKU 1751-1760, 13335" });
    expect(byKey("r:R12a").batchIds.sort()).toEqual(["R12a", "R12b"]);
  });

  it("Dec 11: 9 to list, needs work", () => {
    expect(byKey("b:B11")).toMatchObject({ section: "needs", items: 9, toList: 9, toListSkus: [], line: "9 not listed yet", skuRange: "SKU 157, 1955 +7 no SKU" });
  });

  it("phone batches with photos and nothing made are 'not started'", () => {
    expect(byKey("s:S14a")).toMatchObject({ section: "notStarted", href: "/batch-upload?session=S14a", sessionId: "S14a" });
    expect(byKey("s:S14b").section).toBe("notStarted");
  });

  it("a row's picture is its lowest SKU's draft picture, not the phone batch's old cover", () => {
    const { jobs, drafts, sessions } = realData();
    drafts.set("w0", { ...drafts.get("w0")!, thumbnail: "https://i.ebayimg.com/1762.jpg" });
    drafts.set("w3", { ...drafts.get("w3")!, thumbnail: "https://i.ebayimg.com/1765.jpg" });
    const s13 = sessions.find((s) => s.id === "S13")!;
    s13.cover = "/api/photos/cleaned-up.jpg";
    const r = buildBatchRows(jobs, drafts, sessions).find((x) => x.key === "b:B13")!;
    expect(r.cover).toBe("https://i.ebayimg.com/1762.jpg");
  });

  it("every row's parts add up to its item count", () => {
    for (const r of rows) expect(r.listed + r.scheduled + r.listing + r.toList + r.held + r.stopped + r.unmade).toBe(r.items);
  });
});

describe("buildBatchRows rules", () => {
  it("an item listing right now keeps the batch in needs work", () => {
    const rows = buildBatchRows(
      [J("B", "analyze", "done", "2026-12-16T00:00:00Z", "a"), J("R", "publish", "running", "2026-12-16T01:00:00Z", null, "a")],
      new Map([["a", D("a", "1", false)]]), [],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ section: "needs", listing: 1, running: true, line: "1 listing now" });
  });

  it("held, scheduled, stopped and lot pieces", () => {
    const rows = buildBatchRows(
      [
        J("B", "analyze", "done", "2026-12-16T00:00:00Z", "a"), J("B", "analyze", "done", "2026-12-16T00:00:00Z", "b"),
        J("B", "analyze", "done", "2026-12-16T00:00:00Z", "c"), J("B", "analyze", "dead", "2026-12-16T00:00:00Z", null),
      ],
      new Map([["a", D("a", "1", false, { held: true })], ["b", D("b", "2", false, { scheduled: true })], ["c", D("c", "3", false, { lot: true })]]), [],
    );
    expect(rows[0]).toMatchObject({ items: 3, held: 1, scheduled: 1, stopped: 1, line: "1 scheduled · 1 needs a photo check · 1 photo set didn't become an item" });
  });

  it("price-only batches are not photo batches", () => {
    expect(buildBatchRows([J("P", "price", "done", "2026-12-16T00:00:00Z", "a")], new Map([["a", D("a", "1")]]), [])).toEqual([]);
  });

  it("an open phone batch with items not made yet", () => {
    const rows = buildBatchRows([], new Map([["a", D("a", "5")]]), [
      { id: "S", createdAt: "2026-12-16T00:00:00Z", closed: false, draftIds: ["a"], serverBatchId: null, photoCount: 20, itemCount: 3, handedOff: 0, line: "", cover: null },
    ]);
    expect(rows[0]).toMatchObject({ section: "needs", items: 3, listed: 1, unmade: 2, href: "/batch-upload?session=S", line: "1 listed · 2 not made into drafts yet" });
  });
});

describe("skuRangeText / rowLine", () => {
  it("joins runs", () => {
    expect(skuRangeText(["3", "1", "2", "7", null])).toBe("SKU 1-3, 7 +1 no SKU");
    expect(skuRangeText([null])).toBeNull();
    expect(skuRangeText(["1", "3", "5", "7", "9"])).toBe("SKU 1, 3, 5, …");
  });
  it("empty", () => {
    expect(rowLine({ listed: 0, scheduled: 0, listing: 0, toList: 0, toListSkus: [], held: 0, stopped: 0, unmade: 0, running: false, items: 0 })).toBe("Nothing left in it");
  });
});

describe("removing batches from the list (Dec 18, Sel)", () => {
  const { jobs, drafts, sessions } = realData();

  it("Dec 14 row knows its unlisted draft (1771) and every key it's saved under", () => {
    const r = buildBatchRows(jobs, drafts, sessions).find((x) => x.key === "b:B14")!;
    expect(r.openDraftIds).toEqual(["j3"]);
    expect(r.hidden).toBe(false);
    expect(hideKeysFor(r)).toEqual(["b:B14"]);
  });

  it("a removed batch comes back hidden; others untouched", () => {
    const rows = buildBatchRows(jobs, drafts, sessions, new Set(["b:B14"]));
    expect(rows.find((x) => x.key === "b:B14")!.hidden).toBe(true);
    expect(rows.filter((x) => x.hidden).map((x) => x.key)).toEqual(["b:B14"]);
  });

  it("a phone batch removed under its own key stays removed after merging into its server batch", () => {
    const rows = buildBatchRows(jobs, drafts, sessions, new Set(["s:S13"]));
    expect(rows.find((x) => x.key === "b:B13")).toMatchObject({ aliases: ["s:S13"], hidden: true });
  });

  it("never hides a batch that is working right now", () => {
    const more = [...jobs, J("B14", "publish", "running", "2026-12-18T00:00:00Z", null, "j3")];
    const r = buildBatchRows(more, drafts, sessions, new Set(["b:B14"])).find((x) => x.key === "b:B14")!;
    expect(r).toMatchObject({ listing: 1, hidden: false });
  });

  it("held drafts count as unlisted too; listed / scheduled ones never do", () => {
    const d = new Map([["a", D("a", "1")], ["b", D("b", "2", false, { held: true })], ["c", D("c", "3", false, { scheduled: true })], ["e", D("e", "4", false)]]);
    const r = buildBatchRows(["a", "b", "c", "e"].map((id) => J("X", "analyze", "done", "2026-12-18T00:00:00Z", id)), d, [])[0];
    expect(r.openDraftIds.sort()).toEqual(["b", "e"]);
  });
});
