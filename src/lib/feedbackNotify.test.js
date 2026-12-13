import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

let handle;
const send = vi.fn();
const record = {
  id: 12, consent_version: "privacy-v2", email: "contact@example.invalid", user_id: "member-id", message: "문의 원문",
  category: "비공개 분류", user_agent: "브라우저 정보", reply: "운영자 답변", attachments: ["파일명"],
};

beforeAll(async () => {
  vi.stubGlobal("Deno", {
    env: { get: (key) => key === "FEEDBACK_NOTIFY_TO" ? "admin@example.invalid" : "test" },
    serve: (fn) => { handle = fn; },
  });
  vi.stubGlobal("fetch", send);
  await import("../../supabase/functions/feedback-notify/index.ts");
});
beforeEach(() => send.mockReset().mockResolvedValue({ ok: true }));
afterAll(() => vi.unstubAllGlobals());

function notify(type, row = record, previous = null) {
  return handle(new Request("https://example.invalid", {
    method: "POST",
    headers: { "x-webhook-secret": "test" },
    body: JSON.stringify({ type, table: "feedback", record: row, old_record: previous }),
  }));
}

const mail = () => JSON.parse(send.mock.calls[0][1].body);

it("운영자에게 접수 사실만 보낸다", async () => {
  await notify("INSERT");
  expect(mail()).toEqual({
    from: "test", to: "admin@example.invalid",
    subject: "[MVP 계산기] 새 문의", text: "새 문의가 접수되었습니다.",
  });
});

it("회원에게 앱 조회를 안내하고 게스트에게는 답변만 보낸다", async () => {
  await notify("UPDATE");
  expect(mail().text).toContain("내 문의");
  expect(mail().text).not.toContain(record.reply);
  expect(mail().text).not.toContain(record.message);
  send.mockClear();
  await notify("UPDATE", { ...record, user_id: null });
  expect(mail().text).toBe(record.reply);
});

it("현행 테이블에서는 회신 신청을 유지하면서 문의 원문을 제외한다", async () => {
  const { consent_version, ...current } = record;
  await notify("UPDATE", current);
  expect(mail().text).toContain("내 문의");
  expect(mail().text).not.toContain(current.message);
  send.mockClear();
  await notify("UPDATE", { ...current, user_id: null });
  expect(mail().text).toBe(current.reply);
  send.mockClear();
  await notify("UPDATE", { ...current, email: null });
  expect(send).not.toHaveBeenCalled();
});

it.each([null, "privacy-v1"])("동의 버전 열이 있고 동의가 없거나 버전이 다르면 회신하지 않는다", async (version) => {
  for (const user_id of [null, "member-id"]) {
    await notify("UPDATE", { ...record, user_id, consent_version: version });
  }
  expect(send).not.toHaveBeenCalled();
});

it("회신 주소가 없거나 답변이 그대로면 발송하지 않는다", async () => {
  await notify("UPDATE", { ...record, email: null });
  await notify("UPDATE", record, record);
  expect(send).not.toHaveBeenCalled();
});

it("메일 발송 예외를 로그에 노출하지 않는다", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    send.mockRejectedValueOnce(new Error(record.email));
    expect(await (await notify("UPDATE")).text()).toBe("mail-failed");
    expect(log).toHaveBeenCalledWith("[feedback-notify] 메일 발송 실패");
  } finally {
    log.mockRestore();
  }
});
