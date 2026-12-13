// 계정 삭제(탈퇴) 확인 모달.
//
// 되돌릴 수 없는 삭제다 → 두 겹으로 막는다: ① 무엇이 지워지는지 명시 ② "삭제"를 직접 입력.
// 그리고 지우기 전에 **백업 내보내기**를 눈앞에 둔다 — 클라우드 데이터가 사라져도
// 그 파일만 있으면 게스트 모드로 그대로 이어 쓸 수 있다.
//
// 모듈 스코프 컴포넌트(렌더 함수 내부 정의 금지 규칙 준수).
import { useState, useRef, useEffect } from "react";
import { accountPolicyActive, useAccountPolicy } from "../lib/useAccountPolicy.js";
import { deleteAccount } from "../lib/cloud.js";
import { exportAll } from "../lib/storage.js";
import { queueToast } from "../lib/toast.js";
import Modal from "./Modal.jsx";
import "./account-notice.css";

const CONFIRM_WORD = "삭제";

export default function AccountDeleteModal({ userId, currentUserId, email, onClose, onExport = exportAll, onReloadNotice }) {
  const [word, setWord] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [err, setErr] = useState("");
  const deleteFeedback = useAccountPolicy();
  useEffect(() => { setWord(""); }, [deleteFeedback]);

  const run = async () => {
    if (busyRef.current || word.trim() !== CONFIRM_WORD || currentUserId() !== userId) return;
    if (accountPolicyActive() !== deleteFeedback) {
      setWord("");
      setErr("삭제 범위가 바뀌었어요. 새 안내를 확인한 뒤 다시 입력해 주세요.");
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setErr("");
    let cleanupPending;
    try {
      const result = await deleteAccount(userId, currentUserId, deleteFeedback);
      if (result.error) throw result.error;
      // 성공 후에는 로그아웃으로 세션이 비어 있을 수 있다. 새 계정 화면은 새로고침하지 않는다.
      const activeId = currentUserId();
      if (activeId && activeId !== userId) return;
      if (result.accountChanged) {
        if (activeId === userId) onClose();
        return;
      }
      cleanupPending = result.cleanupPending;
    } catch (error) {
      busyRef.current = false;
      setBusy(false);
      setErr(
        error?.message === "account_policy_changed"
          ? "삭제하지 않았어요. 기기 시각을 확인하고 새로고침한 뒤 삭제 범위를 다시 확인해 주세요."
          : error?.message === "cloud-disabled"
          ? "지금은 계정 삭제를 사용할 수 없어요. 잠시 후 다시 시도해 주세요."
          : "계정 삭제에 실패했어요. 잠시 후 다시 시도하거나, 계속 실패하면 피드백으로 알려주세요."
      );
      return;
    }
    if (cleanupPending) {
      const message = "계정이 삭제됐어요. 아직 남은 문의 첨부 파일은 삭제를 다시 시도해요.";
      if (!queueToast("warn", message, { sticky: true })) {
        onReloadNotice(message);
        return;
      }
    }
    // 계정과 이 기기의 계정 데이터가 모두 사라졌다 → 메모리에 남은 React 상태가 자동저장으로
    // 되살아나지 않도록 새로고침한다(로그아웃과 같은 이유).
    location.reload();
  };

  return (
    <Modal onClose={busy ? undefined : onClose} label="계정 삭제" cardClass="delete-account">
      <>
        <div className="modal-title">계정을 삭제할까요?</div>
        <p className="modal-body">
          <b>{email}</b> 계정과 클라우드에 저장된 <b>계산기 설정 · 내 아이템 · 거래 기록</b>이 지워집니다.
          <br />
          <b>계정 삭제는 되돌릴 수 없어요.</b>
        </p>
        <ul className="del-list">
          {deleteFeedback
            ? <li>이 계정의 <b>문의와 답변, 첨부 이미지, 기존 회신 이메일 주소</b>도 삭제해요. 문의와 답변은 계산기 백업에 포함되지 않으니 미리 따로 보관하세요.</li>
            : <li>작성자 정보와 기존 회신 이메일 주소, 첨부 이미지는 삭제해요. 문의와 답변은 계정 연결을 끊고 접수일부터 최대 1년간 보관해요.</li>}
          <li>이 브라우저의 계정 데이터와 오류 기록도 지워요.</li>
          <li>다른 기기의 사본이나 직접 내보낸 백업 파일은 남을 수 있어요.</li>
          <li>계정 없이(게스트로) 계산기를 계속 쓰실 수 있어요.</li>
        </ul>

        <div className="del-backup">
          <button className="btn ghost sm" onClick={() => onExport()} disabled={busy}>
            먼저 데이터 내보내기 (백업)
          </button>
          <span className="hint">계산기 설정·아이템·거래 기록을 파일로 저장해요. 문의는 포함되지 않아요.</span>
        </div>

        <div className="fb-field">
          <label>확인을 위해 <b>{CONFIRM_WORD}</b> 를 입력해 주세요</label>
          <input
            className="fb-input"
            value={word}
            onChange={(e) => setWord(e.target.value)}
            placeholder={CONFIRM_WORD}
            disabled={busy}
            autoComplete="off"
          />
        </div>

        {err && <div className="fb-err">{err}</div>}

        <div className="modal-actions">
          <button className="btn ghost" onClick={onClose} disabled={busy}>취소</button>
          <button className="btn danger" onClick={run} disabled={busy || word.trim() !== CONFIRM_WORD}>
            {busy ? "삭제 중…" : "계정 삭제"}
          </button>
        </div>
      </>
    </Modal>
  );
}
