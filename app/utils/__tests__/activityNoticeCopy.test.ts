import { describe, expect, it } from "vitest";
import { noticeCountLine, noticeReadLine, noticeStamp, noticeArrivedLine, NOTICE_KIND_LABEL } from "../activityNoticeCopy";

describe("activityNoticeCopy (MA2 D5)", () => {
  it("stamps in CDMX, whatever the runner's zone", () => {
    expect(noticeStamp("2026-12-14T16:02:00.000Z")).toBe("14 dic, 10:02");
    expect(noticeStamp("2026-12-15T05:30:00.000Z")).toBe("14 dic, 23:30");
    expect(noticeStamp("nope")).toBe("");
  });

  it("labels tap, mark, read without time and unread apart", () => {
    const base = { createdAt: "2026-12-14T15:30:00.000Z" };
    expect(noticeArrivedLine({ ...base, read: false, readAt: null, readBy: null })).toBe("Llegó el 14 dic, 09:30");
    expect(noticeReadLine({ ...base, read: true, readAt: "2026-12-14T16:02:00.000Z", readBy: "tap" })).toBe("Leído el 14 dic, 10:02");
    expect(noticeReadLine({ ...base, read: true, readAt: "2026-12-14T16:02:00.000Z", readBy: "mark" })).toBe("Marcado como leído el 14 dic, 10:02");
    expect(noticeReadLine({ ...base, read: true, readAt: null, readBy: null })).toBe("Leído (sin hora)");
    expect(noticeReadLine({ ...base, read: false, readAt: null, readBy: null })).toBe("Sin leer");
  });

  it("counts and kinds", () => {
    expect(noticeCountLine(3, 5)).toBe("3 de 5 leídos (últimos 60 días)");
    expect(noticeCountLine(0, 1)).toBe("0 de 1 leído (últimos 60 días)");
    expect(NOTICE_KIND_LABEL.setlist).toBe("Setlist");
  });
});
