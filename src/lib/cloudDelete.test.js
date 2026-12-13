import { describe, it, expect, vi, beforeEach } from "vitest";

// 탈퇴의 **순서**가 이 파일의 주제다. 되돌릴 수 없는 쪽(RPC)이 먼저고, 파일 삭제는 그 뒤다.
// 뒤집으면 "파일만 사라지고 계정은 남는" 상태가 생긴다 — 사용자는 실패를 보는데 데이터는 이미 없다.
//
// 그리고 파기 대상은 feedback.attachments(문의에 달린 것)만이 아니라 **내 폴더(`<uid>/`) 전체**다.
// "업로드 성공 → INSERT 실패"나 직접 업로드로 생긴 고아 파일까지 지워야 "탈퇴 시 첨부 파기"가 참이 된다.
const order = [];
const rpc = vi.fn();
const insert = vi.fn();
const remove = vi.fn();
const list = vi.fn();
const getUser = vi.fn();
const getSession = vi.fn();
const getDataOwner = vi.fn();
const sessionFor = id => ({ data: { session: id ? { user: { id } } : null }, error: null });
const signOut = vi.fn();

vi.mock("./supabaseClient.js", () => ({
  cloudEnabled: true,
  supabase: {
    from: () => ({ insert }),
    rpc: (...a) => rpc(...a),
    storage: { from: () => ({ remove: (...a) => remove(...a), list: (...a) => list(...a) }) },
    auth: { signOut: (...a) => signOut(...a), getUser: (...a) => getUser(...a), getSession: (...a) => getSession(...a) },
  },
  fitsKeepalive: () => true,
  setKeepalive: () => {},
  KEEPALIVE_MAX_BYTES: 60000,
}));

const clearAccountData = vi.fn();
vi.mock("./storage.js", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, clearAccountData: (...a) => clearAccountData(...a), getDataOwner: () => getDataOwner() };
});

const { deleteAccount, submitFeedback, signOut: logoutHere } = await import("./cloud.js");

// list 를 페이지 배열로 스텁한다: 각 호출이 다음 페이지를 돌려준다(마지막은 짧은 페이지 → 루프 종료).
function stubListPages(pages) {
  let i = 0;
  list.mockImplementation(async () => ({ data: pages[i++] ?? [], error: null }));
}

beforeEach(() => {
  order.length = 0;
  vi.clearAllMocks();
  rpc.mockImplementation(async () => { order.push("rpc"); return { error: null }; });
  remove.mockImplementation(async (paths) => { order.push("remove:" + paths.join(",")); return { error: null }; });
  getUser.mockResolvedValue({ data: { user: { id: "u-1" } }, error: null });
  getSession.mockResolvedValue(sessionFor("u-1"));
  getDataOwner.mockReturnValue("u-1");
  signOut.mockResolvedValue({ error: null });
  stubListPages([[{ name: "a.png" }]]); // 기본: 내 폴더에 파일 1개
});

it("문의 제출 시 브라우저 정보를 별도로 보내지 않는다", async () => {
  insert.mockResolvedValueOnce({ error: null });
  await submitFeedback({ message: "문의", category: "bug" });
  expect(insert).toHaveBeenCalledWith({ user_id: null, message: "문의", category: "bug", email: null, attachments: [] });
});

it("제출 시점의 계정이 달라 DB가 거부하면 다른 계정으로 재제출하지 않는다", async () => {
  insert.mockResolvedValueOnce({ error: { code: "42501" } });
  const result = await submitFeedback({ message: "문의", expectedUserId: "u-1" });
  expect(insert).toHaveBeenCalledWith(expect.objectContaining({ user_id: "u-1" }));
  expect(insert).toHaveBeenCalledTimes(1);
  expect(result.error.message).toBe("account-changed");
});

it.each([
  { email: "test@example.invalid" },
  { email: "test@example.invalid", emailConsent: true },
  { email: "test@example.invalid", transferConsent: true },
  { attachments: ["u-1/a.png"], attachmentConsent: "true" },
  { email: "test@example.invalid", emailConsent: true, transferConsent: true, attachments: ["u-1/a.png"] },
])("선택 항목에 필요한 동의가 빠지면 문의를 전송하지 않는다", async (fields) => {
  const result = await submitFeedback({ message: "문의", ...fields });
  expect(result.error.message).toBe("consent-required");
  expect(insert).not.toHaveBeenCalled();
});

it.each([
  { email: "test@example.invalid", emailConsent: true, transferConsent: true },
  { attachments: ["u-1/a.png"], attachmentConsent: true },
  { email: "test@example.invalid", emailConsent: true, transferConsent: true,
    attachments: ["u-1/a.png"], attachmentConsent: true },
])("선택 항목에 모두 동의한 경우에만 버전을 보내고 접수 시각은 서버에 맡긴다", async (fields) => {
  insert.mockResolvedValueOnce({ error: null });
  await submitFeedback({ message: "문의", expectedUserId: "u-1", ...fields });
  expect(insert).toHaveBeenCalledWith({
    user_id: "u-1",
    message: "문의", category: null, email: fields.email ?? null,
    attachments: fields.attachments ?? [], consent_version: "privacy-v2",
  });
});

it("제출하는 선택 항목이 없으면 동의를 기록하지 않는다", async () => {
  insert.mockResolvedValueOnce({ error: null });
  await submitFeedback({ message: "문의", email: "  ", emailConsent: true, transferConsent: true });
  expect(insert.mock.calls[0][0]).not.toHaveProperty("consent_version");
});

it("서버가 동의 버전을 거부하면 성공으로 처리하거나 선택 정보를 빼고 다시 보내지 않는다", async () => {
  insert.mockResolvedValueOnce({ error: { code: "P0001", message: "feedback_consent_required" } });
  const result = await submitFeedback({
    message: "문의", email: "test@example.invalid", emailConsent: true, transferConsent: true,
  });
  expect(result.error.message).toBe("consent-required");
  expect(insert).toHaveBeenCalledTimes(1);
});

it("일반 로그아웃은 현재 기기만 대상으로 하며 실패하면 저장본을 유지한다", async () => {
  signOut.mockResolvedValueOnce({ error: new Error("offline") });
  await logoutHere();
  expect(signOut).toHaveBeenCalledWith({ scope: "local" });
  expect(clearAccountData).not.toHaveBeenCalled();
  await logoutHere();
  expect(clearAccountData).toHaveBeenCalledOnce();
});

describe("deleteAccount — 순서와 실패 처리", () => {
  it.each([false, true])("화면에서 확인한 계정과 문의 삭제 여부(%s)를 서버에 전달한다", async (deleteFeedback) => {
    await deleteAccount("u-1", () => "u-1", deleteFeedback);
    expect(rpc).toHaveBeenCalledWith("delete_account_confirmed", {
      p_expected_user_id: "u-1", p_delete_feedback: deleteFeedback,
    });
  });

  it.each([["account_policy_changed", "account_policy_changed"], ["account_changed", "account-changed"]])(
    "서버가 변경 사실을 알리면 삭제를 재시도하지 않고 자료를 보존한다 (%s)", async (message, expected) => {
      rpc.mockResolvedValueOnce({ error: { code: "P0001", message } });
      const result = await deleteAccount("u-1");
      expect(result.error.message).toBe(expected);
      expect(rpc).toHaveBeenCalledTimes(1);
      expect(remove).not.toHaveBeenCalled();
      expect(clearAccountData).not.toHaveBeenCalled();
    }
  );

  it("계정이 일치하지 않거나 대상을 지정하지 않으면 삭제하지 않는다", async () => {
    expect((await deleteAccount()).error).toBeTruthy();
    expect((await deleteAccount("u-2")).error).toBeTruthy();
    expect(list).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([sessionFor(null), sessionFor("u-2"), { error: new Error("offline") }])(
    "목록을 수집한 뒤 세션이 바뀌었거나 확인되지 않으면 삭제하지 않는다 (%j)", async (session) => {
      list.mockImplementationOnce(async () => {
        getSession.mockResolvedValue(session);
        return { data: [{ name: "a.png" }] };
      });
      expect((await deleteAccount("u-1")).error).toBeTruthy();
      expect(rpc).not.toHaveBeenCalled();
      expect(remove).not.toHaveBeenCalled();
      expect(signOut).not.toHaveBeenCalled();
      expect(clearAccountData).not.toHaveBeenCalled();
    }
  );

  it("세션 반영 전에 화면의 계정이 바뀌어도 RPC를 진행하지 않는다", async () => {
    const currentUserId = vi.fn().mockReturnValueOnce("u-1").mockReturnValue("u-2");
    expect((await deleteAccount("u-1", currentUserId)).error).toBeTruthy();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("삭제가 확정된 뒤 다른 계정을 로그아웃하거나 저장본을 지우지 않는다", async () => {
    getSession.mockResolvedValueOnce(sessionFor("u-1")).mockResolvedValue(sessionFor("u-2"));
    expect(await deleteAccount("u-1")).toMatchObject({ error: null, accountChanged: true });
    expect(rpc).toHaveBeenCalledOnce();
    expect(signOut).not.toHaveBeenCalled();
    expect(clearAccountData).not.toHaveBeenCalled();
  });

  it("로그아웃 중 다른 계정의 로컬 데이터가 저장되면 보존한다", async () => {
    signOut.mockImplementationOnce(async () => {
      getDataOwner.mockReturnValue("u-2");
      getSession.mockResolvedValue(sessionFor(null));
      return { error: null };
    });
    expect(await deleteAccount("u-1")).toMatchObject({ error: null, accountChanged: true });
    expect(signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(clearAccountData).not.toHaveBeenCalled();
  });

  it("첨부 1001개를 두 묶음으로 정리하고 일시적 실패만 재시도한다", async () => {
    const pages = Array.from({ length: 11 }, (_, n) =>
      Array.from({ length: n === 10 ? 1 : 100 }, (_, i) => ({ name: `img-${n}-${i}.png` })));
    stubListPages(pages);
    remove.mockResolvedValueOnce({ error: new Error("offline") });
    expect(await deleteAccount("u-1")).toEqual({ error: null, cleanupPending: false });
    expect(remove.mock.calls.map(([paths]) => paths.length)).toEqual([1000, 1000, 1]);
    expect(rpc).toHaveBeenCalledOnce();
  });

  it("두 번째 페이지를 못 읽어도 앞서 수집한 파일을 정리하고 지연을 알린다", async () => {
    list.mockResolvedValueOnce({ data: Array.from({ length: 100 }, (_, i) => ({ name: i + ".png" })) })
      .mockResolvedValue({ error: new Error("offline") });
    expect(await deleteAccount("u-1")).toEqual({ error: null, cleanupPending: true });
    expect(remove.mock.calls[0][0]).toHaveLength(100);
  });

  it("삭제 확인 결과가 요청보다 적으면 정리 완료로 표시하지 않는다", async () => {
    remove.mockResolvedValueOnce({ data: [], error: null });
    expect((await deleteAccount("u-1")).cleanupPending).toBe(true);
  });

  it("RPC(되돌릴 수 없는 삭제)가 먼저고, 첨부 파일 삭제는 그 뒤다", async () => {
    const { error } = await deleteAccount("u-1");
    expect(error).toBeNull();
    expect(order).toEqual(["rpc", "remove:u-1/a.png"]);
    expect(clearAccountData).toHaveBeenCalled();
  });

  it("문의에 안 달린 고아 파일도 폴더를 열거해 파기한다 (Codex 지적)", async () => {
    // b.png 는 어떤 feedback.attachments 에도 없지만, `<uid>/` 폴더에는 있다 → 지워져야 한다.
    stubListPages([[{ name: "a.png" }, { name: "orphan-b.png" }, { name: ".emptyFolderPlaceholder" }]]);
    await deleteAccount("u-1");
    expect(list).toHaveBeenCalledWith("u-1", expect.objectContaining({ offset: 0 }));
    expect(remove).toHaveBeenCalledWith([
      "u-1/a.png",
      "u-1/orphan-b.png",
      "u-1/.emptyFolderPlaceholder",
    ]);
  });

  it("폴더가 100개를 넘으면 페이지네이션으로 전부 모은다", async () => {
    const full = Array.from({ length: 100 }, (_, i) => ({ name: `f${i}.png` }));
    stubListPages([full, [{ name: "last.png" }]]); // 100개(꽉 참) → 한 페이지 더
    await deleteAccount("u-1");
    expect(list).toHaveBeenCalledTimes(2);
    const removed = remove.mock.calls[0][0];
    expect(removed).toHaveLength(101);
    expect(removed[0]).toBe("u-1/f0.png");
    expect(removed[100]).toBe("u-1/last.png");
  });

  // 이게 뒤집히면(파일 먼저) 사용자는 "삭제 실패"를 보는데 첨부는 이미 사라진다.
  it("RPC 가 실패하면 파일을 지우지 않는다 (아무것도 잃지 않고 재시도할 수 있다)", async () => {
    rpc.mockImplementation(async () => { order.push("rpc"); return { error: new Error("network") }; });
    const { error } = await deleteAccount("u-1");
    expect(error).toBeTruthy();
    expect(remove).not.toHaveBeenCalled();
    expect(clearAccountData).not.toHaveBeenCalled(); // 로컬 데이터도 지킨다
  });

  it("파일 삭제가 실패해도 탈퇴는 성공이다 (계정은 이미 사라졌다 — 고아 파일만 남는다)", async () => {
    remove.mockResolvedValue({ error: new Error("storage down") });
    const { error, cleanupPending } = await deleteAccount("u-1");
    expect(error).toBeNull();
    expect(cleanupPending).toBe(true);
    expect(clearAccountData).toHaveBeenCalled();
  });

  it("현재 계정을 확인할 수 없으면 탈퇴를 멈춘다", async () => {
    getUser.mockRejectedValueOnce(new Error("offline"));
    await expect(deleteAccount("u-1")).rejects.toThrow("offline");
    expect(rpc).not.toHaveBeenCalled();
    expect(clearAccountData).not.toHaveBeenCalled();
  });

  it("폴더 열거가 실패해도 계정 확인 후 탈퇴는 진행한다", async () => {
    list.mockRejectedValue(new Error("boom"));
    const { error } = await deleteAccount("u-1");
    expect(error).toBeNull();
    expect(order).toEqual(["rpc"]); // 지울 경로를 몰라 파일 삭제는 건너뛴다
    expect(remove).not.toHaveBeenCalled();
  });

  it("내 폴더가 비어 있으면 스토리지 remove 를 부르지 않는다", async () => {
    stubListPages([[]]);
    await deleteAccount("u-1");
    expect(remove).not.toHaveBeenCalled();
  });
});
