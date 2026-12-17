import { pooledCost } from "./lib/creditShop.js";
import { composeItems } from "./lib/items.js";
import { useState, useMemo, useEffect, useRef } from "react";
import { buildInstallments, installmentDates } from "./lib/installments.js";
import { computeCalc } from "./lib/calc.js";
import {
  loadCalcState, saveCalcState, loadMyItems, saveMyItems,
  loadLedger, saveLedger, exportAll, importAll, withRowKeys, markUserTouched, normalizeMyItems, deleteMyItem, addMyItems,
  lockAccountWrites, serializeCalcState,
} from "./lib/storage.js";
import { cloudEnabled } from "./lib/cloud.js";
import { useCloudSync } from "./lib/useCloudSync.js";
import { todayStr, dateOf } from "./lib/util.js";
import { currentMvp, remainingMvpAt, hasLedgerEntries } from "./lib/ledger.js";
import { rulesAt } from "./lib/constants.js";
import CalcTab from "./components/CalcTab.jsx";
import LogTab from "./components/LogTab.jsx";
import ForecastTab from "./components/ForecastTab.jsx";
import AuthBar from "./components/AuthBar.jsx";
import ThemeMenu from "./components/ThemeMenu.jsx";
import { IconHelp, IconChat, IconCoffee } from "./components/ui/icons.jsx";
import HelpModal from "./components/HelpModal.jsx";
import FeedbackModal from "./components/FeedbackModal.jsx";
import DonateModal from "./components/DonateModal.jsx";
import { DONATE, donateOptions } from "./lib/donate.js";
import Modal from "./components/Modal.jsx";
import StorageAlert from "./components/StorageAlert.jsx";
import ToastHost from "./components/ui/Toast.jsx";
import RestoreReloadModal from "./components/RestoreReloadModal.jsx";
import { toast, queueToast, flushQueuedToast } from "./lib/toast.js";
import { analytics } from "./lib/analytics.js";
import { useAccountPolicy } from "./lib/useAccountPolicy.js";

// 후원 수단이 하나도 설정돼 있지 않으면 진입점 자체를 감춘다(빈 모달을 열게 두지 않는다).
// 설정은 상수라 렌더마다 같다 → 모듈 스코프에서 한 번만 계산.
const DONATE_ENABLED = donateOptions(DONATE).any;

const TABS = [
  { id: "calc", label: "계산기" },
  { id: "log", label: "거래 기록" },
  { id: "fore", label: "예상 & 추천" },
];

// 최초 로그인 병합 충돌 선택 모달(네이티브 confirm 대체 — 앱 테마·테스트 가능). 모듈 스코프(리마운트 방지).
// onClose 를 주지 않는다 = Esc·배경 클릭으로 닫히지 않음. 어느 쪽 데이터를 쓸지 반드시 골라야 하므로
// '그냥 닫기'라는 선택지가 존재하면 안 된다(닫으면 무엇을 적용할지 정의되지 않는다).
function ConflictModal({ onChoose, fields }) {
  return (
    <Modal label="클라우드 설정 병합 선택">
      <>
        <div className="modal-title">{fields ? "두 기기에서 같은 항목을 수정했어요" : "클라우드에 저장된 설정이 있어요"}</div>
        {fields ? (
          <p className="modal-body">
            {fields.slice(0, 4).join(", ")}{fields.length > 4 && ` 외 ${fields.length - 4}개`}
            <br />위 항목에 어느 쪽 값을 쓸까요? 다른 변경 사항은 모두 합쳐집니다.
          </p>
        ) : (
          <p className="modal-body">
            계산기 설정과 양쪽에 있는 같은 아이템에 어느 쪽 값을 쓸까요?
            <br /><span className="muted">거래 기록과 한쪽에만 있는 아이템은 모두 합쳐집니다.</span>
          </p>
        )}
        <div className="modal-actions">
          <button className="btn" onClick={() => onChoose(true)}>{fields ? "클라우드 값 사용" : "클라우드 설정 사용"}</button>
          <button className="btn ghost" onClick={() => onChoose(false)}>{fields ? "이 기기 값 사용" : "이 기기 설정 사용"}</button>
        </div>
      </>
    </Modal>
  );
}

function rowsChanged(previous, next) {
  return previous.length !== next.length || next.some((row, index) =>
    row !== previous[index] && Object.keys(row).some(key => String(row[key]) !== String(previous[index]?.[key]))
  );
}

export default function App() {
  const revisedPolicy = useAccountPolicy();
  const [screen, setTab] = useState("calc");
  const tab = screen === "entry" ? "log" : screen;
  const [{ settings, charges, items }, setCalcState] = useState(loadCalcState);
  const [myItems, setMyItems] = useState(loadMyItems);
  const [ledger, setLedger] = useState(loadLedger);
  const [modal, setModal] = useState(null); // null | "help" | "feedback"
  // 복원 성공부터 새로고침까지 이전 메모리 상태가 다시 저장되지 않게 막는다.
  const [restoreNeedsReload, setRestoreNeedsReload] = useState(null);
  // 테마 모드: "system"(기본) | "light" | "dark". public/theme-init.js 가 최초 flash 없이 선반영.
  // "system" 은 OS 설정(prefers-color-scheme)을 따르고, OS 가 바뀌면 실시간으로 따라간다.
  const [themeMode, setThemeMode] = useState(() => {
    try {
      const v = localStorage.getItem("mvpTheme");
      if (v === "light" || v === "dark" || v === "system") return v;
    } catch {}
    return "system";
  });
  const fileRef = useRef(null);

  // 새로고침을 건너온 토스트(백업 복원)를 마운트 시 한 번 꺼내 띄운다.
  useEffect(() => { flushQueuedToast(); }, []);

  // 테마 적용 + 저장 + 모바일 주소창 색(theme-color) 동기화.
  // 다크가 기본(:root), 라이트는 data-theme="light" 로 켠다. 실제 다크 여부는 모드+OS 로 계산한다.
  useEffect(() => {
    const el = document.documentElement;
    // matchMedia 가 없는 환경(구형 웹뷰·jsdom 등)에서도 안전하게 — theme-init.js 와 같은 가드.
    const mq = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null;
    const apply = () => {
      const dark = themeMode === "dark" || (themeMode === "system" && !!mq?.matches);
      if (dark) el.removeAttribute("data-theme");
      else el.setAttribute("data-theme", "light");
      const m = document.querySelector('meta[name="theme-color"]');
      if (m) m.setAttribute("content", dark ? "#0a0b0e" : "#f4efe4");
    };
    apply();
    try { localStorage.setItem("mvpTheme", themeMode); } catch {}
    // 시스템 모드일 때만 OS 변경을 구독한다(라이트/다크 고정 시엔 불필요).
    // 구형 Safari(<14)는 addEventListener 대신 addListener 만 있으므로 폴백을 둔다.
    if (themeMode === "system" && mq) {
      if (mq.addEventListener) {
        mq.addEventListener("change", apply);
        return () => mq.removeEventListener("change", apply);
      }
      if (mq.addListener) {
        mq.addListener(apply);
        return () => mq.removeListener(apply);
      }
    }
  }, [themeMode]);

  // 세션·app_config·클라우드 동기화·업로드는 useCloudSync 훅이 담당(App은 계산기 상태·렌더만 소유).
  // 파생 계산보다 먼저 호출해야 rules(게임 규칙)를 computeCalc 에 넘길 수 있다.
  // 복원 후 새로고침 대기 중에는 훅을 멈춘다 — 메모리는 복원 전 옛 값이라, 이 훅이 상태를 건드리거나
  // 업로드하면 방금 복원한 데이터를 옛 값으로 덮어쓴다(로컬은 storage 잠금이, 클라우드는 이 신호가 막는다).
  const { session, syncState, chargeOptions, catalog, conflictPrompt, rules, ruleHistory, flushPendingUpload, restoreFromOtherTab } = useCloudSync({
    settings, charges, items, myItems, ledger,
    setCalcState, setMyItems, setLedger,
    suspended: !!restoreNeedsReload,
  });
  const loggedIn = !!session?.user;
  const accountKey = session?.user?.id ?? "guest";
  const importReader = useRef(null);
  useEffect(() => () => {
    // 파일을 읽는 중 계정이 바뀌거나 다른 탭에서 먼저 복원했다.
    importReader.current?.abort();
    importReader.current = null;
  }, [accountKey, restoreFromOtherTab]);
  useEffect(() => { analytics?.login(loggedIn); }, [loggedIn]);

  // 거래 기록의 13주 누적 실적. 거래일마다 그 날 유효했던 마일리지 규칙을 적용해야
  // 거래 기록·예상 탭이 내는 누적과 계산기가 쓰는 누적이 일치한다(ForecastTab 과 같은 식).
  const ledgerItems = useMemo(() => composeItems(catalog, myItems).items, [catalog, myItems]);
  const mileageROf = useMemo(
    () => (b) => (rulesAt(ruleHistory, b && b.date).mileageRate || 0) / 100,
    [ruleHistory]
  );
  const ledgerToday = todayStr();
  const mvp = useMemo(() => currentMvp(ledger, mileageROf, ruleHistory, dateOf(ledgerToday)), [ledger, mileageROf, ruleHistory, ledgerToday]);
  const ledgerCum = mvp.sum;

  // 계산기가 실제로 쓰는 설정. '내 기록' 모드면 '현재 누적 실적'을 원장에서 끌어온다.
  // settings.curAchieved(직접 입력값)는 지우지 않고 보존한다 — 모드를 되돌리면 그대로 돌아온다.
  const calcSettings = useMemo(
    () => (settings.curSource === "ledger" ? { ...settings, curAchieved: ledgerCum } : settings),
    [settings, ledgerCum]
  );

  // 파생 계산 (기존 render()의 순수 버전). rules 는 app_config 에서 오거나 constants 폴백.
  const calc = useMemo(() => computeCalc(calcSettings, charges, items, rules), [calcSettings, charges, items, rules]);

  const splitPlan = useMemo(() => {
    if (calc.installments === 1) return null;
    const today = dateOf(ledgerToday);
    const last = installmentDates(settings.months, today).at(-1);
    const retained = settings.curSource === "ledger" ? remainingMvpAt(mvp, last, ruleHistory, today) : calc.cur;
    const needed = Math.max(0, Math.ceil(calc.target - retained));
    const rows = buildInstallments(settings, charges, items, rules, needed, today);
    const total = rows.reduce((sum, row) => sum + row.amount, 0);
    const pool = pooledCost(rows, settings, items);
    const cost = pool.cost;
    // 예상 탭은 계획 전체의 가중 평균 단가, 새 거래는 오늘 회차의 할인율을 쓴다.
    const forecast = total > 0
      ? { ...calc, optPer10k: cost / total * 10000, optMethodName: "분할 충전 평균" }
      : calc;
    return { needed, retained, rows, total, cost, pool, forecast };
  }, [calc, settings, charges, items, rules, mvp, ruleHistory, ledgerToday]);

  // 로컬 자동 저장 (게스트/로그인 공통 캐시)
  // 반드시 블록 본문으로 둔다 — save* 는 성공 여부(boolean)를 반환하므로, 화살표 축약형이면
  // 그 값이 useEffect 의 cleanup 으로 해석되어 React 가 던진다.
  useEffect(() => { saveCalcState(settings, charges, items); }, [settings, charges, items]);
  useEffect(() => { saveMyItems(myItems); }, [myItems]);
  useEffect(() => { saveLedger(ledger); }, [ledger]);
  // 브라우저 저장 공간이 부족해도 마지막으로 화면에서 편집한 데이터까지 백업한다.
  const exportCurrent = () => exportAll({ calc: serializeCalcState(settings, charges, items), my_items: myItems, ledger });

  // 사용자 직접 편집용 setter. withRowKeys로 안정 key를 부여하고, markUserTouched로 '사용자가 손댔음'을 기록
  // → 최초 로그인 병합에서 거래 없이 설정/아이템만 바꾼 게스트의 데이터도 보호(P1-4). config/sync 프로그램적
  //   변경은 훅이 setCalcState/setMyItems를 직접 호출하므로 여기 표시가 붙지 않는다.
  const setSettings = (patch) => {
    markUserTouched();
    if (Object.keys(patch).some(key => String(settings[key]) !== String(patch[key]))) analytics?.use();
    setCalcState((s) => ({ ...s, settings: { ...s.settings, ...patch } }));
  };
  const setCharges = (next) => {
    markUserTouched();
    if (rowsChanged(charges, next)) analytics?.use();
    setCalcState((s) => ({ ...s, charges: withRowKeys(next) }));
  };
  const setItems = (next) => {
    markUserTouched();
    if (rowsChanged(items, next)) analytics?.use();
    setCalcState((s) => ({ ...s, items: withRowKeys(next) }));
  };
  const applyMyItems = (arr) => { markUserTouched(); setMyItems(normalizeMyItems(arr)); };
  // 아이템 삭제는 목록에서 빼는 것만으로 부족하다 — 그 아이템을 아직 가진 기기가 다음 접속 때 되살린다.
  // `ledger.deleted` 에 `item:<id>` 표식을 남겨야 전파된다(B-2b). ledger 도 함께 갱신되므로 App 이 소유한다.
  const removeMyItem = (id) => {
    markUserTouched();
    const next = deleteMyItem(myItems, ledger, id);
    setMyItems(next.myItems);
    setLedger(next.ledger);
  };
  // 새 아이템 추가. 예전에 같은 이름을 지웠다면 그 삭제 표식보다 뒤인 `at` 이어야 살아남는다 → App 을 거친다.
  // origin:"user" 를 반드시 찍는다 — 이게 없으면 구 데이터 정리(planItemMigration)가
  // 카탈로그와 이름이 겹치는 수정본을 다음 로드에서 지워 버린다.
  const addItemsToMyList = (rows) => {
    markUserTouched();
    setMyItems(addMyItems(myItems, ledger.deleted, rows.map((r) => ({ ...r, origin: "user" }))));
  };

  // composeItems 가 붙인 표시용 메타(source/overrides/base/_k)는 저장하지 않는다 — 데이터 필드만 남긴다.
  // 안 그러면 base(카탈로그 원본 전체)가 my_items 에 통째로 실려 클라우드로 올라간다.
  const itemFields = (r) => ({
    name: r.name, cash: r.cash, mAllowed: r.mAllowed !== false, icon: r.icon || "", cat: r.cat,
  });

  // 기본(카탈로그) 아이템을 '내 아이템'으로 복사해 수정한다. 카탈로그 자체는 운영자 소유라 건드리지 않는다.
  // 같은 이름의 내 아이템이 카탈로그를 가리므로(composeItems), 결과적으로 이 유저에게만 수정본이 보인다.
  const overrideCatalogItem = (row) => addItemsToMyList([{ ...itemFields(row), hidden: false }]);

  // 기본 아이템 숨기기 = 같은 이름의 '숨김 행'을 내 아이템에 넣는다. 새 병합 규칙을 만들지 않고
  // 기존 합집합·표식·at 순서를 그대로 재사용하기 위한 표현이다(items.js 참고).
  const hideCatalogItem = (row) => addItemsToMyList([{ ...itemFields(row), hidden: true }]);

  // 숨김 해제 / 기본값으로 되돌리기 — 둘 다 '그 my_items 행을 지운다'는 같은 동작이다.
  // 행이 사라지면 카탈로그 원본이 다시 보인다.
  const revertToCatalog = (id) => removeMyItem(id);

  const onImportFile = (e) => {
    const f = e.target.files[0];
    if (!f || restoreNeedsReload || restoreFromOtherTab) return;
    importReader.current?.abort();
    const reader = new FileReader();
    importReader.current = reader;
    reader.onerror = () => {
      importReader.current = null;
      toast.error("백업 파일을 읽지 못했어요. 파일을 확인하고 다시 시도해 주세요.");
    };
    reader.onload = () => {
      if (importReader.current !== reader) return;
      importReader.current = null;
      const r = importAll(reader.result);
      if (r.ok) {
        // 복원은 곧바로 새로고침해야 한다 — 복원본은 저장소에 들어갔지만 메모리의 React 상태는 아직 옛것이라,
        // 새로고침하지 않으면 자동저장 이펙트가 방금 복원한 데이터를 옛 값으로 덮어쓴다.
        // 그런데 새로고침은 지금 띄운 토스트도 함께 지운다 → 알림을 저장소로 넘겨 새로고침 뒤에 띄운다.
        // 경고가 있으면 sticky: 경고를 삼키면 "복원 완료"만 보고 데이터가 빠진 걸 나중에야 안다(B-6).
        const warnings = r.warnings || [];
        // reload()가 지연되거나 무시되더라도 로컬 쓰기와 업로드는 즉시 멈춰야 한다.
        lockAccountWrites();
        setRestoreNeedsReload({ warnings });
        const queued = queueToast("success", "복원 완료.", { detail: warnings, sticky: warnings.length > 0 });
        if (!queued) return;
        // 새로고침이 막힌 환경이면(throw/무동작) 최소한 지금 화면에라도 띄운다 — 침묵보다 낫다.
        try { location.reload(); } catch { flushQueuedToast(); }
      } else {
        toast.error(r.error);
      }
    };
    reader.readAsText(f);
    e.target.value = "";
  };

  return (
    <div className="wrap">
      <header>
        <span className="logo" aria-hidden="true">M</span>
        <h1>메이플 MVP작 효율 계산기</h1>
        <span className="sub">엠작 최적화 · 계산기 + 거래 기록/13주 달력</span>
        <div className="headright">
          <ThemeMenu mode={themeMode} setMode={setThemeMode} />
          <button className="hbtn" onClick={() => setModal("help")} aria-label="도움말" title="도움말">
            <IconHelp className="hbtn-ico" /><span className="hbtn-lbl">도움말</span>
          </button>
          <button className="hbtn" onClick={() => setModal("feedback")} aria-label="피드백" title="피드백">
            <IconChat className="hbtn-ico" /><span className="hbtn-lbl">피드백</span>
          </button>
          <AuthBar session={session} syncState={syncState} flushPendingUpload={flushPendingUpload} onExport={exportCurrent} />
        </div>
      </header>

      <StorageAlert onExport={exportCurrent} />
      {!revisedPolicy && (
        <p className="policy-notice">
          <a href="/legal-notice">2027년 1월 13일부터 로그인·문의 연령과 탈퇴 시 삭제 범위가 바뀝니다</a>
        </p>
      )}

      {/* 탭 줄 오른쪽에 후원 버튼. 헤더(로그인·테마·도움말)보다 한 칸 아래라 헤더가 붐비지 않으면서도
          첫 화면에서 바로 보인다. */}
      <div className="tabsrow">
        <div className="tabs">
          {TABS.map((t) => (
            <button key={t.id} className={"tab" + (tab === t.id ? " on" : "")} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
        {DONATE_ENABLED && (
          <button className="hbtn donate" onClick={() => setModal("donate")} title="개발자에게 커피 한잔">
            <IconCoffee className="hbtn-ico" /><span className="hbtn-lbl">개발자에게 커피 한잔</span>
          </button>
        )}
      </div>

      {tab === "calc" && (
        <CalcTab
          key={accountKey}
          settings={settings} setSettings={setSettings}
          charges={charges} setCharges={setCharges}
          items={items} setItems={setItems}
          myItems={myItems} setMyItems={applyMyItems} onRemoveMyItem={removeMyItem} onAddMyItems={addItemsToMyList}
          catalog={catalog}
          onOverrideCatalogItem={overrideCatalogItem}
          onHideCatalogItem={hideCatalogItem}
          onRevertToCatalog={revertToCatalog}
          chargeMethods={chargeOptions}
          calc={calc}
          tiers={rules.tiers}
          splitPlan={splitPlan} ledgerCum={ledgerCum}
          hasLedger={hasLedgerEntries(ledger)}
        />
      )}
      {tab === "log" && (
        <LogTab key={accountKey} startEntry={screen === "entry"} ledger={ledger} setLedger={setLedger} myItems={ledgerItems} calc={splitPlan?.rows[0].calc ?? calc} tiers={rules.tiers} ruleHistory={ruleHistory} />
      )}
      {tab === "fore" && <ForecastTab key={accountKey} initialTier={settings.tierSel} onAddEntry={() => setTab("entry")} ledger={ledger} calc={splitPlan?.forecast ?? calc} tiers={rules.tiers} ruleHistory={ruleHistory} />}

      <footer className="site">
        {window.location.hostname === "maplemvpcalculator.com" && (
          <p className="hint"><a href="https://www.maplemvpcalculator.com/www-backup" rel="nofollow">이전 www 주소에서 저장한 기록 열기</a></p>
        )}
        {window.location.pathname === "/www-backup" && (
          <p>이곳에서 데이터를 내보낸 뒤 <a href="https://maplemvpcalculator.com/">대표 주소</a>에서 가져오세요. 복원 전에 현재 기록도 따로 백업하세요.</p>
        )}
        <div className="backupbar" style={{ justifyContent: "center" }}>
          <button className="btn ghost sm" onClick={exportCurrent}>데이터 내보내기 (백업)</button>
          <button className="btn ghost sm" onClick={() => fileRef.current.click()}>데이터 가져오기 (복원)</button>
          <input ref={fileRef} type="file" accept="application/json" style={{ display: "none" }} onChange={onImportFile} />
        </div>
        <p>
          {cloudEnabled
            ? "로그인하면 계산 설정과 거래 기록을 계정에 동기화해요. 비로그인 기록은 이 브라우저에 저장돼요."
            : "계산 설정과 거래 기록은 이 브라우저에 저장됩니다. 기기 변경 시 내보내기/가져오기를 사용하세요."}
        </p>
        {DONATE_ENABLED && (
          <p className="donate-foot">
            <button className="linklike" onClick={() => setModal("donate")}>
              <IconCoffee /> 개발자에게 커피 한잔
            </button>
            <span className="hint"> — 계산기는 계속 무료입니다. 응원은 큰 힘이 됩니다.</span>
          </p>
        )}
        {/* 정적 페이지(public/)라 SPA 라우팅이 아닌 전체 이동. 크롤러가 직접 읽을 수 있어야 함. */}
        <p className="legal-links">
          <a href="/guide">메이플 MVP작 하는 법과 비용 가이드</a>
          <span aria-hidden="true"> · </span>
          <a href="/privacy"><strong>개인정보처리방침</strong></a>
          <span aria-hidden="true"> · </span>
          <a href="/terms">이용약관</a>
          <span aria-hidden="true"> · </span>
          <a href="/legal-notice">약관·방침 변경 안내</a>
        </p>
        <p className="disclaimer">
          본 사이트는 넥슨코리아 및 「메이플스토리」와 무관한 비공식 팬 사이트입니다.
          「메이플스토리」와 관련 명칭·이미지의 모든 권리는 ㈜넥슨코리아에 있습니다.
        </p>
      </footer>

      <ToastHost />

      {/* 이 탭이 복원했는데 알림을 넘기지 못했거나(restoreNeedsReload), 다른 탭이 복원했거나(restoreFromOtherTab).
          어느 쪽이든 이 화면의 메모리는 복원 전 값이라, 새로고침 전에는 아무것도 저장/업로드하면 안 된다. */}
      {(restoreNeedsReload || restoreFromOtherTab) && (
        <RestoreReloadModal
          warnings={restoreNeedsReload?.warnings || []}
          otherTab={!restoreNeedsReload && restoreFromOtherTab}
          onReload={() => location.reload()}
        />
      )}
      {conflictPrompt && <ConflictModal {...conflictPrompt} />}
      {modal === "help" && <HelpModal onClose={() => setModal(null)} />}
      {modal === "feedback" && <FeedbackModal session={session} onClose={() => setModal(null)} />}
      {modal === "donate" && <DonateModal onClose={() => setModal(null)} />}
    </div>
  );
}
