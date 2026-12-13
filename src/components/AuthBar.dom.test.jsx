// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { createRoot } from "react-dom/client";
import { act, StrictMode } from "react";
import { getToasts, __resetToasts, flushQueuedToast } from "../lib/toast.js";
import ToastHost from "./ui/Toast.jsx";

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom 의 location.reload 는 "Not implemented" 를 던진다. 로그아웃 성공 경로가 이걸 부르므로 대체한다.
  const loc = { ...window.location, reload: vi.fn() };
  Object.defineProperty(window, "location", { value: loc, writable: true, configurable: true });
});

const signOut = vi.fn();
const deleteAccount = vi.fn();
const signInWithGoogle = vi.fn();
const signInWithEmail = vi.fn();
const exportAll = vi.fn();
vi.mock("../lib/storage.js", () => ({ exportAll: (...a) => exportAll(...a) }));
vi.mock("../lib/cloud.js", () => ({
  cloudEnabled: true,
  signOut: (...a) => signOut(...a),
  deleteAccount: (...a) => deleteAccount(...a),
  signInWithGoogle: (...a) => signInWithGoogle(...a),
  signInWithEmail: (...a) => signInWithEmail(...a),
}));

const { default: AuthBar } = await import("./AuthBar.jsx");

const SESSION_A = { user: { id: "user-a", email: "a@example.com" } };
const SESSION_B = { user: { id: "user-b", email: "b@example.com" } };

let container = null;
let root = null;
const render = async (props) => {
  await act(async () => { root.render(<AuthBar syncState="saved" {...props} />); });
};
const click = async (text) => {
  const btn = [...container.querySelectorAll("button")].find((b) => b.textContent.trim() === text);
  if (!btn) throw new Error(`버튼 없음: ${text} (있는 것: ${[...container.querySelectorAll("button")].map((b) => b.textContent.trim()).join(" / ")})`);
  await act(async () => { btn.click(); });
};
const hasText = (t) => container.textContent.includes(t);
const typeInput = async (selector, value) => {
  const input = container.querySelector(selector);
  const setter = Object.getOwnPropertyDescriptor(input.constructor.prototype, "value").set;
  setter.call(input, value);
  await act(async () => { input.dispatchEvent(new Event("input", { bubbles: true })); });
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-12T23:59:00+09:00"));
  signOut.mockResolvedValue({ error: null });
  deleteAccount.mockResolvedValue({ error: null });
  signInWithEmail.mockResolvedValue({ error: null });
  signInWithGoogle.mockResolvedValue({ error: null });
  window.location.hash = "";
  window.location.search = "";
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  flushQueuedToast();
  __resetToasts();
});

it("로그인 전에 개인정보처리방침과 이용약관 링크를 제공한다", async () => {
  await render({ session: null });
  await click("로그인");
  for (const href of ["/privacy", "/privacy#transfer", "/terms"]) {
    expect(container.querySelector(`a[href="${href}"][target="_blank"][rel="noopener noreferrer"]`)).toBeTruthy();
  }
});

it("시행 전 열어 둔 로그인 창도 시행 시각부터 두 인증 방식에 연령 확인을 요구한다", async () => {
  await render({ session: null });
  await click("로그인");
  await typeInput(".emailrow input", "example@example.invalid");
  expect(container.querySelector('[name="loginAge"]')).toBeNull();
  Date.now.mockReturnValue(Date.parse("2027-01-13T00:00:00+09:00"));
  await act(async () => window.dispatchEvent(new Event("focus")));
  await click("보내기");
  await click("Google로 계속");
  expect(signInWithEmail).not.toHaveBeenCalled();
  expect(signInWithGoogle).not.toHaveBeenCalled();
  await act(async () => container.querySelector('[name="loginAge"]').click());
  await click("Google로 계속");
  expect(signInWithGoogle).toHaveBeenCalledOnce();
  await click("로그인");
  await click("로그인");
  expect(container.querySelector('[name="loginAge"]').checked).toBe(false);
});

describe("AuthBar 로그인", () => {
  const typeEmail = (value) => typeInput(".emailrow input", value);
  const sent = () => hasText("운영자 Gmail에서 보낸 링크를 눌러 주세요");
  beforeEach(async () => {
    await render({ session: null });
    await click("로그인");
  });

  it("Gmail 발송 사본 보관과 로그인 링크의 유효 시간을 구분해 안내한다", async () => {
    const status = () => container.querySelector('[role="status"]').textContent;
    const validity = "로그인 링크는 발급 후 최대 1시간 동안 유효해요.";
    expect(hasText("운영자 Gmail")).toBe(true);
    expect(hasText("발송 사본은 링크 만료와 별개로 보관")).toBe(true);
    expect(status()).toBe(validity);
    await typeEmail("example@example.invalid");
    await click("보내기");
    expect(status()).toContain("운영자 Gmail에서 보낸 링크");
    expect(status()).toContain(validity);
    await typeEmail("edited@example.invalid");
    expect(status()).toBe(validity);
  });

  it("메일 주소를 바꾸거나 재전송에 실패하면 이전 전송 안내가 사라진다", async () => {
    await typeEmail(" a@example.com ");
    await click("보내기");
    expect(signInWithEmail).toHaveBeenCalledWith("a@example.com");
    expect(sent()).toBe(true);
    await typeEmail("b@example.com");
    expect(sent()).toBe(false);
    await click("보내기");
    expect(sent()).toBe(true);
    signInWithEmail.mockResolvedValueOnce({ error: new Error("detail") });
    await click("보내기");
    expect(sent()).toBe(false);
    expect(getToasts()[0].message).toContain("메일을 보내지 못했어요");
  });

  it("발송 중 주소를 고치면 이전 전송 응답이 도착해도 성공 안내를 띄우지 않는다", async () => {
    let finish;
    signInWithEmail.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await typeEmail("a@example.com");
    await click("보내기");
    await typeEmail("b@example.com");
    await click("보내기");
    await click("Google로 계속");
    expect(signInWithEmail).toHaveBeenCalledTimes(1);
    expect(signInWithGoogle).not.toHaveBeenCalled();
    await act(async () => finish({ error: null }));
    expect(sent()).toBe(false);
    await click("보내기");
    expect(signInWithEmail).toHaveBeenLastCalledWith("b@example.com");
    expect(sent()).toBe(true);
  });

  it("발송 중 예외를 알리고 재시도할 수 있다", async () => {
    signInWithEmail.mockRejectedValueOnce(new Error("detail"));
    await typeEmail("a@example.com");
    await click("보내기");
    expect(getToasts()[0].message).toContain("다시 시도");
    expect(getToasts()[0].message).not.toContain("detail");
    expect(sent()).toBe(false);
    await click("보내기");
    expect(sent()).toBe(true);
  });

  it("Google 로그인 시작 실패와 예외를 알리고 재시도할 수 있다", async () => {
    signInWithGoogle.mockResolvedValueOnce({ error: new Error("detail") }).mockRejectedValueOnce(new Error("detail"));
    await click("Google로 계속");
    await click("Google로 계속");
    await click("Google로 계속");
    expect(signInWithGoogle).toHaveBeenCalledTimes(3);
    expect(getToasts()).toHaveLength(2);
    for (const t of getToasts()) {
      expect(t.message).toContain("Google 로그인");
      expect(t.message).not.toContain("detail");
    }
  });
});

describe("로그인 복귀", () => {
  it.each([
    ["#error=access_denied&error_description=detail", "?tab=log", "취소", "?tab=log"],
    ["#error=access_denied&error_code=otp_expired&error_description=detail", "", "만료", ""],
    ["#help", "?error=unknown&error_description=detail&tab=log", "다시 시도", "?tab=log#help"],
  ])("오류를 한 번만 안내하고 다른 주소 정보는 유지한다 (%s)", async (hash, search, expected, rest) => {
    window.location.hash = hash;
    window.location.search = search;
    const replace = vi.spyOn(window.history, "replaceState").mockImplementation(() => {});
    await act(async () => { root.render(<StrictMode><AuthBar session={null} /><ToastHost /></StrictMode>); });
    expect(hasText("Google로 계속")).toBe(true);
    expect(hasText(expected)).toBe(true);
    expect(getToasts()).toHaveLength(1);
    expect(getToasts()[0].message).toContain(expected);
    expect(getToasts()[0].message).not.toContain("detail");
    expect(replace).toHaveBeenCalledWith(window.history.state, "", window.location.pathname + rest);
  });

  it("오류가 없는 일반 주소에서는 아무 동작도 하지 않는다", async () => {
    window.location.hash = "#help";
    const replace = vi.spyOn(window.history, "replaceState");
    await render({ session: null });
    expect(replace).not.toHaveBeenCalled();
    expect(hasText("Google로 계속")).toBe(false);
    expect(getToasts()).toEqual([]);
  });
});

// 로그아웃은 이 기기의 계정 데이터를 지운다 → 디바운스 대기 중인 편집은 지우기 전에 올려야 한다.
describe("AuthBar 로그아웃 — 지우기 전에 플러시", () => {
  it("동기화 준비 전에는 완료로 표시하지 않고, 저장 확인이 안 되면 결정을 기다린다", async () => {
    await render({ session: SESSION_A, syncState: "idle", flushPendingUpload: async () => ({ ok: false }) });
    expect(hasText("동기화됨")).toBe(false);
    await click("로그아웃");
    expect(hasText("아직 저장되지 않은 변경이 있어요")).toBe(true);
    expect(signOut).not.toHaveBeenCalled();
  });

  it("signOut 보다 flushPendingUpload 를 먼저 부른다", async () => {
    const order = [];
    const flushPendingUpload = vi.fn(async () => { order.push("flush"); return { ok: true }; });
    signOut.mockImplementation(async () => { order.push("signOut"); return { error: null }; });

    await render({ session: SESSION_A, flushPendingUpload });
    await click("로그아웃");

    expect(order).toEqual(["flush", "signOut"]);
  });

  it("플러시가 실패하면 바로 로그아웃하지 않고 확인을 받는다 — '취소'면 로그아웃하지 않는다", async () => {
    const flushPendingUpload = vi.fn(async () => ({ ok: false }));
    await render({ session: SESSION_A, flushPendingUpload });
    await click("로그아웃");

    expect(signOut).not.toHaveBeenCalled();
    expect(hasText("아직 저장되지 않은 변경이 있어요")).toBe(true);

    await click("취소 (다시 시도)");
    expect(signOut).not.toHaveBeenCalled();
    expect(hasText("아직 저장되지 않은 변경이 있어요")).toBe(false);
    flushPendingUpload.mockResolvedValueOnce({ ok: true });
    await click("로그아웃");
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it("로그아웃 응답 전까지 중복 요청을 막고 오류·예외 뒤에는 재시도할 수 있다", async () => {
    let finish;
    signOut.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
      .mockRejectedValueOnce(new Error("detail"));
    const flushPendingUpload = vi.fn(async () => ({ ok: true }));
    await render({ session: SESSION_A, flushPendingUpload });
    const button = container.querySelector("button");
    await act(async () => { button.click(); button.click(); });
    expect(button.disabled).toBe(true);
    await act(async () => { button.click(); });
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(flushPendingUpload).toHaveBeenCalledTimes(1);
    await act(async () => finish({ error: new Error("detail") }));
    expect(button.disabled).toBe(false);
    await click("로그아웃");
    expect(getToasts()).toHaveLength(2);
    expect(window.location.reload).not.toHaveBeenCalled();
    await click("로그아웃");
    expect(window.location.reload).toHaveBeenCalledTimes(1);
  });

  it("'그래도 로그아웃'을 고르면 로그아웃한다", async () => {
    const flushPendingUpload = vi.fn(async () => ({ ok: false }));
    await render({ session: SESSION_A, flushPendingUpload });
    await click("로그아웃");
    await click("그래도 로그아웃");

    expect(signOut).toHaveBeenCalledTimes(1);
  });

  // Codex 지적: resolver 를 해소하지 않으면 logout() 이 await 에 갇히고, 그 continuation 이 나중에 살아나
  // **다른 계정을** 로그아웃시킨다. 모달이 떠 있는 동안 계정이 바뀌면 대기 중 선택을 취소로 해소해야 한다.
  it("확인 모달이 떠 있는 동안 계정이 바뀌면, 그 로그아웃 요청은 무효가 된다", async () => {
    const flushPendingUpload = vi.fn(async () => ({ ok: false }));
    await render({ session: SESSION_A, flushPendingUpload });
    await click("로그아웃");
    expect(hasText("아직 저장되지 않은 변경이 있어요")).toBe(true);

    // 다른 탭에서 로그아웃 → 다른 계정으로 로그인. 같은 AuthBar 인스턴스가 살아 있다.
    await render({ session: SESSION_B, flushPendingUpload });

    expect(hasText("아직 저장되지 않은 변경이 있어요")).toBe(false); // 모달은 닫혔다
    expect(signOut).not.toHaveBeenCalled();                          // B 를 로그아웃시키지 않았다
  });

  it("확인 모달이 떠 있는 채로 언마운트되면 대기 중 프로미스가 해소된다(누수 없음)", async () => {
    const flushPendingUpload = vi.fn(async () => ({ ok: false }));
    await render({ session: SESSION_A, flushPendingUpload });
    await click("로그아웃");
    expect(hasText("아직 저장되지 않은 변경이 있어요")).toBe(true);

    await act(async () => root.unmount());
    root = createRoot(container); // afterEach 의 unmount 가 던지지 않도록 다시 만든다
    expect(signOut).not.toHaveBeenCalled();
  });

  // 플러시를 기다리는 동안 다른 탭이 로그아웃/재로그인하면, 이 로그아웃 요청은 옛 계정을 대상으로 한 것이므로 무효다.
  it("플러시를 기다리는 동안 계정이 바뀌면 로그아웃하지 않는다", async () => {
    let release;
    const flushPendingUpload = vi.fn(() => new Promise((r) => { release = () => r({ ok: true }); }));
    await render({ session: SESSION_A, flushPendingUpload });

    const btn = [...container.querySelectorAll("button")].find((b) => b.textContent.trim() === "로그아웃");
    await act(async () => { btn.click(); });        // 플러시 시작(아직 안 끝남)
    await render({ session: SESSION_B, flushPendingUpload }); // 그 사이 계정이 B 로 바뀐다
    await act(async () => { release(); });          // 이제 플러시가 끝난다

    expect(signOut).not.toHaveBeenCalled();         // B 를 로그아웃시키면 안 된다
  });

  it("플러시가 던져도 로그아웃이 조용히 진행되지 않는다(확인을 받는다)", async () => {
    const flushPendingUpload = vi.fn(async () => { throw new Error("boom"); });
    await render({ session: SESSION_A, flushPendingUpload });
    await click("로그아웃");

    expect(signOut).not.toHaveBeenCalled();
    expect(hasText("아직 저장되지 않은 변경이 있어요")).toBe(true);
  });
});

// 계정 삭제(탈퇴)는 되돌릴 수 없다 → 확인 단어를 받기 전에는 절대 실행되지 않아야 한다.
describe("AuthBar 계정 삭제", () => {
  const typeConfirm = (value) => typeInput(".fb-input", value);
  const deleteBtn = () =>
    [...container.querySelectorAll("button")].filter((b) => b.textContent.trim() === "계정 삭제").pop();

  it("로그인 상태에서만 버튼이 보인다", async () => {
    await render({ session: null, flushPendingUpload: vi.fn() });
    expect(hasText("계정 삭제")).toBe(false);
    await render({ session: SESSION_A, flushPendingUpload: vi.fn() });
    expect(hasText("계정 삭제")).toBe(true);
  });

  it("확인 단어를 넣기 전에는 삭제 버튼이 잠겨 있다", async () => {
    await render({ session: SESSION_A, flushPendingUpload: vi.fn() });
    await click("계정 삭제");
    expect(hasText("계정을 삭제할까요?")).toBe(true);
    expect(hasText("회신 이메일")).toBe(true);
    expect(hasText("오류 기록")).toBe(true);
    expect(hasText("계정 연결을 끊고")).toBe(true);
    expect(deleteBtn().disabled).toBe(true);

    await typeConfirm("삭제하지마");          // 비슷한 말로는 안 열린다
    expect(deleteBtn().disabled).toBe(true);

    await typeConfirm("삭제");
    expect(deleteBtn().disabled).toBe(false);
    expect(deleteAccount).not.toHaveBeenCalled(); // 여기까지 아무것도 지우지 않았다
  });

  it.each([SESSION_B, null])("다른 계정 또는 게스트로 바뀌면 삭제 확인을 폐기한다 (%j)", async (session) => {
    await render({ session: SESSION_A });
    await click("계정 삭제");
    await typeConfirm("삭제");
    await render({ session: { ...SESSION_A } });
    expect(deleteBtn().disabled).toBe(false);
    await render({ session });
    expect(hasText("계정을 삭제할까요?")).toBe(false);
    await render({ session: SESSION_A });
    expect(hasText("계정을 삭제할까요?")).toBe(false);
    await click("계정 삭제");
    expect(container.querySelector(".fb-input").value).toBe("");
    expect(deleteBtn().disabled).toBe(true);
    expect(deleteAccount).not.toHaveBeenCalled();
  });

  it("삭제 연속 클릭은 한 번만 보내고 이후 전환한 계정의 화면은 보존한다", async () => {
    let finish;
    deleteAccount.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    await render({ session: SESSION_A });
    await click("계정 삭제");
    await typeConfirm("삭제");
    const confirm = deleteBtn();
    await act(async () => { confirm.click(); confirm.click(); });
    expect(deleteAccount).toHaveBeenCalledTimes(1);
    expect(deleteAccount).toHaveBeenCalledWith(SESSION_A.user.id, expect.any(Function), false);
    await render({ session: SESSION_B });
    await act(async () => { finish({ error: null, cleanupPending: true }); });
    expect(window.location.reload).not.toHaveBeenCalled();
    expect(flushQueuedToast()).toBeNull();
    expect(hasText(SESSION_B.user.email)).toBe(true);
  });

  it("시행 시각을 넘기면 기존 확인을 폐기하고 문의 삭제를 명시적으로 재확인한다", async () => {
    await render({ session: SESSION_A });
    await click("계정 삭제");
    await typeConfirm("삭제");
    Date.now.mockReturnValue(Date.parse("2027-01-13T00:00:00+09:00"));
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(deleteBtn().disabled).toBe(true);
    expect(hasText("문의와 답변은 계산기 백업에 포함되지")).toBe(true);
    await typeConfirm("삭제");
    deleteAccount.mockResolvedValueOnce({ error: new Error("account_policy_changed") });
    await act(async () => deleteBtn().click());
    expect(deleteAccount).toHaveBeenCalledWith(SESSION_A.user.id, expect.any(Function), true);
    expect(hasText("삭제하지 않았어요")).toBe(true);
    expect(window.location.reload).not.toHaveBeenCalled();
  });

  it("확인 후 누르면 삭제하고 새로고침한다", async () => {
    await render({ session: SESSION_A, flushPendingUpload: vi.fn() });
    await click("계정 삭제");
    await typeConfirm("삭제");
    await act(async () => { deleteBtn().click(); });

    expect(deleteAccount).toHaveBeenCalledTimes(1);
    expect(window.location.reload).toHaveBeenCalled();
    expect(flushQueuedToast()).toBeNull();
  });

  it("백업은 앱이 전달한 내보내기 함수를 우선하고 없으면 기본 동작을 쓴다", async () => {
    const onExport = vi.fn();
    await render({ session: SESSION_A, onExport });
    await click("계정 삭제");
    await click("먼저 데이터 내보내기 (백업)");
    expect(onExport).toHaveBeenCalledWith();
    expect(exportAll).not.toHaveBeenCalled();
    await render({ session: SESSION_A });
    await click("먼저 데이터 내보내기 (백업)");
    expect(exportAll).toHaveBeenCalledWith();
  });

  it("삭제 후 첨부 정리가 남으면 새로고침 뒤에도 안내를 받는다", async () => {
    deleteAccount.mockResolvedValueOnce({ error: null, cleanupPending: true });
    await render({ session: SESSION_A });
    await click("계정 삭제");
    await typeConfirm("삭제");
    await act(async () => { deleteBtn().click(); });
    expect(window.location.reload).toHaveBeenCalledTimes(1);
    flushQueuedToast();
    expect(getToasts()[0]).toMatchObject({ kind: "warn", sticky: true });
    expect(getToasts()[0].message).toContain("계정이 삭제");
    expect(getToasts()[0].message).toContain("첨부");
  });

  it("알림을 저장하지 못하면 먼저 안내한 뒤 새로고침한다", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("unavailable"); });
    deleteAccount.mockResolvedValueOnce({ error: null, cleanupPending: true });
    await render({ session: SESSION_A });
    await click("계정 삭제");
    await typeConfirm("삭제");
    await act(async () => { deleteBtn().click(); });
    await render({ session: null });
    expect(hasText("첨부")).toBe(true);
    expect(window.location.reload).not.toHaveBeenCalled();
    await click("새로고침");
    expect(window.location.reload).toHaveBeenCalledTimes(1);
  });

  it("삭제 요청이 예외로 끝나면 알리고 버튼을 다시 사용할 수 있다", async () => {
    deleteAccount.mockRejectedValueOnce(new Error("detail"));
    await render({ session: SESSION_A });
    await click("계정 삭제");
    await typeConfirm("삭제");
    await act(async () => { deleteBtn().click(); });
    expect(hasText("계정 삭제에 실패했어요")).toBe(true);
    expect(deleteBtn().disabled).toBe(false);
    expect(window.location.reload).not.toHaveBeenCalled();
  });

  it("삭제가 실패하면 알리고 새로고침하지 않는다 (세션을 함부로 끊지 않는다)", async () => {
    deleteAccount.mockResolvedValue({ error: new Error("boom") });
    await render({ session: SESSION_A, flushPendingUpload: vi.fn() });
    await click("계정 삭제");
    await typeConfirm("삭제");
    await act(async () => { deleteBtn().click(); });

    expect(hasText("계정 삭제에 실패했어요")).toBe(true);
    expect(window.location.reload).not.toHaveBeenCalled();
  });

  it("취소하면 아무것도 지우지 않는다", async () => {
    await render({ session: SESSION_A, flushPendingUpload: vi.fn() });
    await click("계정 삭제");
    await click("취소");
    expect(hasText("계정을 삭제할까요?")).toBe(false);
    expect(deleteAccount).not.toHaveBeenCalled();
  });
});
