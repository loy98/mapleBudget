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
  expect(await (await notify("INSERT")).text()).toBe("notified:admin");
  expect(send).toHaveBeenCalledTimes(1);
  expect(mail()).toEqual({
    from: "test", to: "admin@example.invalid",
    subject: "[MVP 계산기] 새 문의", text: "새 문의가 접수되었습니다.",
  });
});

it.each([undefined, null, "privacy-v1", "privacy-v2"])("기존 회신 주소와 동의 버전(%s)에 관계없이 답변을 발송하지 않는다", async (version) => {
  for (const user_id of [null, "member-id"]) {
    const row = { ...record, user_id, consent_version: version };
    const result = await notify("UPDATE", row, { ...row, reply: null });
    expect(result.status).toBe(200);
    expect(await result.text()).toBe("ignored");
  }
  expect(send).not.toHaveBeenCalled();
});

it("답변 변경이 없거나 문의가 삭제될 때도 발송하지 않는다", async () => {
  await notify("UPDATE", { ...record, email: null });
  await notify("UPDATE", record, record);
  await notify("DELETE", null, record);
  expect(send).not.toHaveBeenCalled();
});

it("메일 발송 예외를 로그에 노출하지 않는다", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    send.mockRejectedValueOnce(new Error(record.email));
    expect(await (await notify("INSERT")).text()).toBe("mail-failed");
    expect(log).toHaveBeenCalledWith("[feedback-notify] 메일 발송 실패");
  } finally {
    log.mockRestore();
  }
});
