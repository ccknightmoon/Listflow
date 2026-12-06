// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { backupAction, clearEditBackup, EDIT_BACKUP_MAX_AGE_MS, readEditBackup, writeEditBackup } from "./edit-backup";

const NOW = Date.parse("2026-12-06T22:00:00Z");
const b = (over = {}) => ({ payload: { title: "New title" }, base: "v1", sig: "s1", at: NOW - 1000, ...over });

beforeEach(() => localStorage.clear());

describe("draft editor: unsaved edits kept on the device", () => {
  it("round-trips and clears", () => {
    writeEditBackup("d1", b());
    expect(readEditBackup("d1")?.payload).toEqual({ title: "New title" });
    clearEditBackup("d1");
    expect(readEditBackup("d1")).toBeNull();
  });
  it("a finished save never clears a newer edit", () => {
    writeEditBackup("d1", b({ sig: "s2" }));
    clearEditBackup("d1", "s1");
    expect(readEditBackup("d1")?.sig).toBe("s2");
    clearEditBackup("d1", "s2");
    expect(readEditBackup("d1")).toBeNull();
  });
  it("applied only on top of the same server version", () => {
    expect(backupAction(b(), "v1", false, NOW)).toBe("apply");
    expect(backupAction(b(), "v2", false, NOW)).toBe("drop"); // changed elsewhere since: server wins
    expect(backupAction(b(), "v1", true, NOW)).toBe("drop"); // live listing
    expect(backupAction(b({ at: NOW - EDIT_BACKUP_MAX_AGE_MS - 1 }), "v1", false, NOW)).toBe("drop");
    expect(backupAction(null, "v1", false, NOW)).toBe("none");
  });
  it("garbage in storage is ignored", () => {
    localStorage.setItem("listflow-edit-d1", "{not json");
    expect(readEditBackup("d1")).toBeNull();
  });
});
