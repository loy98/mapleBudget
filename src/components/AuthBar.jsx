import { useState, useRef, useEffect } from "react";
import { cloudEnabled, signInWithGoogle, signInWithEmail, signOut } from "../lib/cloud.js";
import { takeAuthReturnError } from "../lib/authReturn.js";
import { accountPolicyActive, useAccountPolicy } from "../lib/useAccountPolicy.js";
import { IconCloud } from "./ui/icons.jsx";
import Modal from "./Modal.jsx";
import AccountDeleteModal from "./AccountDeleteModal.jsx";
import { toast } from "../lib/toast.js";
import "./account-notice.css";

// 아직 클라우드에 못 올린 변경이 있는데 로그아웃하려 할 때. 로그아웃은 이 기기의 계정 데이터를 지우므로
// 그대로 진행하면 그 변경은 영구 소실된다 → 반드시 사용자에게 알리고 고르게 한다.
// 네이티브 confirm 대신 앱 테마 모달(ConflictModal 과 같은 이유 — 테스트 가능·UI 일관성).
function UnsyncedLogoutModal({ onChoose }) {
  return (
    <Modal label="동기화되지 않은 변경">
      <>
        <div className="modal-title">아직 저장되지 않은 변경이 있어요</div>
        <p className="modal-body">
          최근 변경사항을 클라우드에 올리지 못했습니다(네트워크 문제일 수 있어요).
          <br />지금 로그아웃하면 이 기기에서 <b>그 변경은 사라집니다.</b>
        </p>
        <div className="modal-actions">
          <button className="btn ghost" onClick={() => onChoose(false)}>취소 (다시 시도)</button>
          <button className="btn" onClick={() => onChoose(true)}>그래도 로그아웃</button>
        </div>
      </>
    </Modal>
  );
}

export default function AuthBar({ session, syncState, flushPendingUpload, onExport }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const requireAge = useAccountPolicy();
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [askUnsynced, setAskUnsynced] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [reloadNotice, setReloadNotice] = useState("");
  const busyRef = useRef(false);
  const emailRevision = useRef(0);
  const checkedReturn = useRef(false);

  useEffect(() => {
    if (!cloudEnabled || checkedReturn.current) return;
    checkedReturn.current = true;
    const message = takeAuthReturnError();
    if (message) {
      // App의 뒤쪽에 렌더되는 ToastHost가 구독한 뒤 한 번 알린다.
      queueMicrotask(() => toast.error(message));
      setOpen(true);
    }
  }, []);

  const userId = session?.user?.id ?? null;
  const userIdRef = useRef(null);
  userIdRef.current = userId;
  // 모달이 떠 있는 동안 대기 중인 resolver. state 가 아니라 ref 로 든다 —
  // 계정 전환/언마운트에서 **반드시 해소**해야 하기 때문이다. 해소하지 않으면 logout() 이 await 에 갇히고,
  // 그 continuation 이 나중에 살아나 **다른 계정을 로그아웃**시킬 수 있다.
  const pendingConfirmRef = useRef(null);

  const resolvePending = (v) => {
    const p = pendingConfirmRef.current;
    pendingConfirmRef.current = null;
    setAskUnsynced(false);
    p?.resolve(v);
  };
  // 계정이 바뀌면(다른 탭 로그아웃·재로그인 등) 대기 중 선택을 취소로 해소한다.
  useEffect(() => {
    setAgeConfirmed(false);
    setDeleteTarget(null);
    const p = pendingConfirmRef.current;
    if (p && p.userId !== userId) resolvePending(false);
  }, [userId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { const p = pendingConfirmRef.current; pendingConfirmRef.current = null; p?.resolve(false); }, []);

  if (!cloudEnabled) return null;
  // 탈퇴 후에는 세션이 사라져 삭제 모달이 먼저 닫힐 수 있다.
  // 알림을 저장할 수 없을 때는 여기서 안내를 읽은 뒤 새로고침한다.
  if (reloadNotice) return (
    <Modal label="계정 삭제 완료">
      <div className="modal-title">계정 삭제 완료</div>
      <p className="modal-body">{reloadNotice}</p>
      <div className="modal-actions">
        <button className="btn" onClick={() => location.reload()}>새로고침</button>
      </div>
    </Modal>
  );

  // React가 버튼을 비활성화하기 전의 중복 클릭도 막고, 취소·예외까지 모두 잠금을 푼다.
  const runAuth = async (action, failureMessage) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await action();
    } catch {
      toast.error(failureMessage);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  // 로그아웃은 이 기기에서 계정 데이터를 지운다(공용 브라우저 대비). 지운 뒤 리로드해야
  // 메모리에 남은 React 상태가 자동저장 이펙트로 localStorage 에 되살아나지 않는다.
  //
  // 지우기 전에 **대기 중인 업로드를 먼저 흘려보낸다.** 업로드는 800ms 디바운스라, 편집 직후 로그아웃하면
  // 그 편집은 로컬에만 있고 클라우드엔 없다 → 로컬을 지우는 순간 영구 소실된다.
  const logout = () => runAuth(async () => {
    const uid = userIdRef.current;   // 이 로그아웃이 대상으로 삼은 계정. 아래 await 마다 아직 그 계정인지 확인한다.
    if (!uid) return;
    let ok;
    try { ({ ok } = await flushPendingUpload()); } catch { ok = false; }
    if (userIdRef.current !== uid) return; // 플러시 중 계정이 바뀌었다 → 이 로그아웃 요청은 무효
    if (!ok) {
      const proceed = await new Promise((resolve) => {
        pendingConfirmRef.current = { userId: uid, resolve };
        setAskUnsynced(true);
      });
      if (!proceed || userIdRef.current !== uid) return;
    }
    const { error } = await signOut();
    if (error) throw error;
    location.reload();
  }, "로그아웃에 실패했어요. 잠시 후 다시 시도해 주세요.");

  if (session) {
    const label = session.user?.email || "로그인됨";
    const sync = syncState === "saved" ? "동기화됨" : syncState === "error" ? "동기화 오류" : "동기화 중…";
    const cls = syncState === "error" ? "bad" : syncState === "saved" ? "good" : "muted";
    return (
      <div className="authbar">
        <span className={"sync " + cls}><IconCloud />{sync}</span>
        <span className="muted" style={{ fontSize: 12 }}>{label}</span>
        <button className="btn ghost sm" onClick={logout} disabled={busy}>
          {busy ? "저장 중…" : "로그아웃"}
        </button>
        {/* 탈퇴. 약관 제3조 4항의 '탈퇴 요청'을 앱 안에서 바로 이행한다(메일 요청 없이). */}
        <button className="linklike danger sm" onClick={() => setDeleteTarget(userId)} disabled={busy || !userId}>
          계정 삭제
        </button>
        {askUnsynced && <UnsyncedLogoutModal onChoose={resolvePending} />}
        {deleteTarget && deleteTarget === userId && (
          <AccountDeleteModal key={deleteTarget} userId={deleteTarget} currentUserId={() => userIdRef.current}
            email={label} onClose={() => setDeleteTarget(null)}
            onExport={onExport} onReloadNotice={setReloadNotice} />
        )}
      </div>
    );
  }

  const changeEmail = (e) => {
    emailRevision.current++;
    setEmail(e.target.value);
    setSent(false);
  };
  const sendLink = () => runAuth(async () => {
    if (accountPolicyActive() && !ageConfirmed) return;
    setSent(false);
    const address = email.trim();
    if (!address) return;
    const revision = emailRevision.current;
    const { error } = await signInWithEmail(address);
    if (error) throw error;
    if (revision === emailRevision.current) setSent(true);
  }, "메일을 보내지 못했어요. 이메일 주소를 확인하고 잠시 후 다시 시도해 주세요.");
  const google = () => runAuth(async () => {
    if (accountPolicyActive() && !ageConfirmed) return;
    setSent(false);
    const { error } = await signInWithGoogle();
    if (error) throw error;
  }, "Google 로그인을 시작하지 못했어요. 잠시 후 다시 시도해 주세요.");

  return (
    <div className="authbar">
      <button className="btn sm" aria-expanded={open} onClick={() => { setAgeConfirmed(false); setOpen((v) => !v); }}>로그인</button>
      {open && (
        <div className="authpop">
          <div className="account-notice">
            <b>로그인하면 기기 간에 기록을 동기화해요.</b>
            <p>인증에 이메일과 계정 ID가 필요해요. Google 로그인 시 이름과 프로필 사진 주소도 전달돼요.</p>
            <p>계정 정보와 동기화한 설정·아이템·거래 기록은 탈퇴할 때까지 보관해요. 로그인 없이도 계산할 수 있어요.</p>
            <p>인증 시 해외 서버를 이용할 수 있어요. 이메일 로그인에는 운영자 Gmail을 사용하고, 발송 사본은 링크 만료와 별개로 보관해요.</p>
            <a href="/privacy" target="_blank" rel="noopener noreferrer">개인정보처리방침</a> ·{" "}
            <a href="/privacy#transfer" target="_blank" rel="noopener noreferrer">외부 처리·국외 이전</a> ·{" "}
            <a href="/terms" target="_blank" rel="noopener noreferrer">이용약관</a>
          </div>
          {requireAge && <label className="account-check">
            <input type="checkbox" name="loginAge" required checked={ageConfirmed} disabled={busy}
              onChange={e => setAgeConfirmed(e.target.checked)} />
            [필수] 만 14세 이상입니다.
          </label>}
          <button className="btn ghost sm" onClick={google} disabled={busy || (requireAge && !ageConfirmed)}>Google로 계속</button>
          <div className="author">또는 이메일 링크</div>
          <div className="emailrow">
            <input aria-label="로그인 이메일" placeholder="you@example.com" value={email} onChange={changeEmail} />
            <button className="btn sm" onClick={sendLink} disabled={busy || (requireAge && !ageConfirmed) || !email.trim()}>보내기</button>
          </div>
          <div className="account-notice" role="status">
            {sent && <b>운영자 Gmail에서 보낸 링크를 눌러 주세요. </b>}
            로그인 링크는 발급 후 최대 1시간 동안 유효해요.
          </div>
        </div>
      )}
    </div>
  );
}
