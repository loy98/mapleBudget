import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import {
  serializeCalcState, parseCalcState, normalizeLedger, normalizeMyItems, localSnapshot,
  getStorageIssues, KEY, ITEMS_KEY, LKEY,
  readPendingEdits, savePendingEdits, clearPendingEdits,
  isCloudSynced, markCloudSynced, hasStoredCalc, isUserTouched,
  getDataOwner, setDataOwner, clearAccountData, emptyLedger, readRestoreRecord, clearRestorePending, lockAccountWrites, RESTORE_KEY,
  deleteMyItem,
} from "./storage.js";
import { planItemMigration, applyItemStamps, displayCatalog } from "./items.js";
import { pendingChanges, applyPendingBase } from "./mergeChanges.js";
import { onAuthChange, fetchUserData, writeUserData, mergeForUpload, mergeSnapshots, fetchAppConfig, tombstoneClock } from "./cloud.js";
import { fitsKeepalive, setKeepalive } from "./supabaseClient.js";
import { legacyMarketDefaults, CHARGE_METHODS, resolveRuleHistory, rulesAt } from "./constants.js";
import { todayStr } from "./util.js";

// app_config에서 settings로 반영하는 시세 스칼라 키(기본값 적용·force가 공유 → 새 키 추가 시 한 곳만 수정).
const CONFIG_RATE_KEYS = ["mesoRate", "giftCashQuote", "marketRatio"];
function configRatePatch(cfg, onlyKeys) {
  const patch = {};
  CONFIG_RATE_KEYS.forEach((k) => {
    if ((!onlyKeys || onlyKeys.includes(k)) && cfg[k] != null) patch[k] = cfg[k];
  });
  if (!onlyKeys && cfg.giftCashQuote == null && cfg.giftMode == null && cfg.giftRatio != null) {
    patch.giftCashQuote = +cfg.giftRatio;
  }
  if (legacyMarketDefaults(cfg)) {
    // 새 단위로 편집한 호가는 구 서버의 force 목록으로 매번 덮어쓰지 않는다.
    if (onlyKeys) {
      delete patch.marketRatio;
    } else {
      patch.marketRatio = 1e8 / +cfg.marketRatio;
    }
  }
  return patch;
}
// 다른 계정 소유의 로컬 데이터를 병합에서 배제할 때 쓰는 '아무것도 없음' 스냅샷.
// deleted 도 비운다 — 남의 계정 tombstone 이 내 계정 거래를 지우면 안 된다.
const EMPTY_SNAPSHOT = { calc: {}, my_items: [], ledger: { buys: [], sells: [], cashes: [], spends: [], deleted: {} } };

// 다른 탭이 다시 복원한 경우, 기존 업로드가 새 표시까지 지우면 안 된다.
function restoreAllowsWrite(uid, pending) {
  const record = readRestoreRecord();
  return !record || (pending?.userId === uid && pending.token === record.token);
}

// 충돌 모달이 열린 동안 들어온 변경은 선택 전 화면을 기준으로 한 번 더 병합한다.
function includeLaterEdits(selected, before, latest) {
  return before === latest ? selected : mergeForUpload(latest, selected, Date.now(), { base: before });
}

function rememberEdits(recovery, base, current) {
  if (!base || !recovery) return;
  const changes = pendingChanges(base, current);
  if (changes) {
    recovery.marker = savePendingEdits(recovery.userId, changes) ?? recovery.marker;
  } else if (recovery.marker) {
    clearPendingEdits(recovery.userId, recovery.marker);
    recovery.marker = null;
  }
}

// 오늘 날짜("YYYY-MM-DD"). 날짜가 실제로 바뀔 때만 새 문자열을 돌려주므로 리렌더는 하루 한 번뿐이다.
// 규칙 발효일과 13주 창 경계가 모두 오늘 기준이라, 탭을 열어둔 채 자정을 넘겨도 갱신돼야 한다.
// 탭 복귀(visibilitychange/focus)에 더해 분 단위 폴링을 두는 이유: 자정에 탭이 계속 떠 있을 수 있다.
function useToday() {
  const [today, setToday] = useState(todayStr);
  useEffect(() => {
    const tick = () => setToday((prev) => { const now = todayStr(); return now === prev ? prev : now; });
    const onVisible = () => { if (!document.hidden) tick(); };
    const id = setInterval(tick, 60_000);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", tick);
    };
  }, []);
  return today;
}


// 충돌 병합 결과를 화면(상태)에 반영한다.
//
// 반드시 **한 곳**에서 모든 병합 대상 키를 적용한다. 하나라도 빠뜨리면, 로컬 상태가 서버에 쓴
// merged 와 어긋난 채 남고 다음 자동 업로드가 그 어긋난 값을 '올바른 버전'으로 덮어써
// 다른 기기의 데이터를 지운다(원장은 거래 소실, my_items 는 아이템 소실).
export function applyMergedSnapshot(merged, { setLedger, setMyItems, setCalcState }) {
  if (setCalcState) {
    const { charge: charges, items, ...settings } = merged.calc;
    setCalcState({ settings, charges, items });
  }
  setLedger(normalizeLedger(merged.ledger));
  setMyItems(normalizeMyItems(merged.my_items));
}

// 이 요청을 keepalive 로 보낼 것인가. **요청 직전, 실제로 보낼 본문으로** 판정해야 한다 —
// 충돌 재시도의 merged 는 서버 원장을 합쳐 처음 payload 보다 커질 수 있고,
// 64KB 를 넘으면 브라우저가 keepalive 요청 자체를 거부한다(마지막 편집이 통째로 유실).
export const keepaliveForBody = (flush, body) => !!flush && fitsKeepalive(body);

// ============================================================
// useCloudSync — 세션·app_config·클라우드 동기화·업로드를 한 곳에 응집(App.jsx의 SRP 회복).
// 계산기 상태(state/setter)는 App이 소유하고, 이 훅이 클라우드와의 연동만 담당한다.
// 동작은 이전 App.jsx 인라인 로직과 동일하게 보존하고, 업로드 경로만 runUpload() 하나로 통합
// (디바운스·탭숨김 플러시가 같은 do-while dirty-retry를 공유 → 플러시 중 변경 유실 없음).
//
// 유지되는 불변식:
//  - 단일 in-flight 직렬화(upsertingRef) — 동시 업로드/응답 역전 방지.
//  - 각 write 직전 liveUserIdRef===캡처 userId — 계정 전환 시 옛 행에 쓰지 않음.
//  - 최초 로그인 마커(pendingCloudSyncMarkRef)는 첫 업로드 성공 후에만 기록.
//  - 계정 전환 후 새 계정 업로드는 syncNonce 재예약(직렬화 유지한 채).
//  - force 정착 판정은 syncedUserRef(실제 데이터 로드) — cloudReady state의 stale read 회피.
// ============================================================
// setCalcState/setMyItems/setLedger는 React useState 세터(안정 identity)만 받는다 → stale closure 없음.
// 내부에서 setMyItems(normalizeMyItems(...))로 결정적 id·안정 key를 부여(App의 applyMyItems 래퍼에 의존하지 않음).
// id 없이 넣으면 삭제 표식을 남길 수 없어 아이템 삭제가 조용히 실패한다(B-2b).
// suspended: 백업 복원 후 새로고침 대기 중. 이때 메모리 상태는 **복원 전 옛 값**이므로
// 이 훅이 상태를 건드리거나(app_config 적용·최초 동기화·충돌 병합) 업로드하면
// 방금 복원한 데이터를 옛 값으로 덮어쓴다(로컬은 storage 잠금이 막지만 **클라우드는 막지 못한다**).
// → 새로고침 전까지 이 훅을 통째로 멈춘다. 새로고침하면 정상 경로로 다시 시작한다.
export function useCloudSync({ settings, charges, items, myItems, ledger, setCalcState, setMyItems, setLedger, suspended = false }) {
  const [session, setSession] = useState(null);
  const [cloudReady, setCloudReady] = useState(false);
  const [syncState, setSyncState] = useState("idle"); // idle|syncing|saved|error
  const [syncNonce, setSyncNonce] = useState(0);       // 계정 전환 후 새 계정 업로드 재예약 트리거
  const [chargeOptions, setChargeOptions] = useState(CHARGE_METHODS);
  // 게임 규칙(수수료·마일리지 결제 비율·적립률·등급 기준). settings 와 달리 사용자 소유가 아니라 전역이므로
  // 저장 이력·로그인 여부와 무관하게 '모든 유저'에게 즉시 적용한다(force 대상이 아님).
  // cfgRules 는 app_config 원본(객체 또는 발효일 배열)을 그대로 들고 있고,
  // ruleHistory(발효일 오름차순 이력)와 rules(지금 유효한 규칙)는 today 와 함께 파생한다.
  // 파생으로 두는 이유: 규칙 발효일이 오늘 자정을 넘는데 탭이 열려 있으면, state 로 굳혀 둔 rules 는
  // 영영 옛 규칙을 쓴다(계산기가 잘못된 수수료·마일리지 비율로 계산).
  const [cfgRules, setCfgRules] = useState(null);
  const today = useToday();
  const ruleHistory = useMemo(() => resolveRuleHistory(cfgRules, today), [cfgRules, today]);
  const rules = useMemo(() => rulesAt(ruleHistory, today), [ruleHistory, today]);
  const [appConfig, setAppConfig] = useState(null);
  const [authResolved, setAuthResolved] = useState(false);
  const [conflictPrompt, setConflictPrompt] = useState(null); // 최초 로그인 병합 충돌 시 { onChoose } — App이 모달 렌더
  // 다른 탭이 백업을 복원했다. 이 탭의 메모리는 복원 전 값이라 무엇이든 저장/업로드하면 복원본을 덮는다.
  const [otherTabRestore, setOtherTabRestore] = useState(false);
  const conflictResolveRef = useRef(null);                    // 대기 중 프로미스 resolver(cleanup에서 정리)
  const askConflict = useCallback((fields) => new Promise((resolve) => {
    conflictResolveRef.current = resolve;
    setConflictPrompt({
      fields,
      onChoose: (v) => {
        if (conflictResolveRef.current !== resolve) return;
        conflictResolveRef.current = null;
        setConflictPrompt(null);
        resolve(v);
      },
    });
  }), []);
  const reconcile = useCallback(async (local, remote, base) => {
    const conflicts = [];
    const now = Date.now();
    const merged = mergeForUpload(local, remote, now, { base, conflicts });
    if (!conflicts.length) return merged;
    const preferCloud = await askConflict(conflicts);
    if (preferCloud === null) return null;
    return preferCloud ? mergeForUpload(local, remote, now, { base, preferCloud }) : merged;
  }, [askConflict]);

  // 아이템은 더 이상 '새 게스트에게 심어 주는' 대상이 아니다(카탈로그가 화면에서 합쳐진다) → calc 만 본다.
  const freshRef = useRef({ calc: !hasStoredCalc() });
  const initialSettingsRef = useRef(settings);
  const configAppliedRef = useRef(false);
  const forceAppliedForRef = useRef(undefined);
  const migratedForRef = useRef(undefined);
  const upsertTimer = useRef(null);
  const upsertingRef = useRef(false);
  const dirtyRef = useRef(false);
  const dataRef = useRef(null);
  const pendingCloudSyncMarkRef = useRef(null);
  const pendingRestoreClearRef = useRef(null); // 해당 계정의 동일 복원본 업로드가 성공한 뒤에만 지운다
  const liveUserIdRef = useRef(null);
  const syncedUserRef = useRef(null);
  const dirtyForFlushRef = useRef(false);
  const inFlightRef = useRef(null);   // 진행 중인 업로드 프로미스(로그아웃 전 플러시가 기다린다)
  const cloudReadyRef = useRef(false); // cloudReady 의 ref 미러 — 안정 콜백(flushPendingUpload)에서 읽는다
  const suspendedRef = useRef(false);  // suspended 의 ref 미러 — in-flight 러너가 await 마다 확인한다
  const retryTimer = useRef(null);
  const retryAtRef = useRef(0);   // 연속 업로드 실패 횟수(백오프 단계)
  const runUploadRef = useRef(null);
  // 버전과 해당 시점의 서버 데이터를 함께 보관한다. 편집 중인 화면과 분리해야 변경을 비교할 수 있다.
  const lastSeenRef = useRef(null);
  const recoveryRef = useRef(null);

  const userId = session?.user?.id ?? null;
  // 최신 스냅샷·현재 userId를 렌더 본문에서 ref에 반영(의도적). async 콜백(디바운스 업로드·가드)만 읽으므로
  // '항상 최신값'이 필요하고, 파생값 재기록이라 StrictMode 이중 렌더에도 idempotent.
  dataRef.current = useMemo(() => ({
    calc: serializeCalcState(settings, charges, items), my_items: myItems, ledger,
  }), [settings, charges, items, myItems, ledger]);
  liveUserIdRef.current = userId;
  cloudReadyRef.current = cloudReady;
  // 이펙트 가드만으로는 부족하다: **이미 시작된 업로드**는 suspended 로 바뀌어도 계속 돌며
  // 옛 dataRef 를 클라우드에 쓴다(로컬 잠금은 클라우드 쓰기를 막지 못한다).
  // 그래서 러너가 await 를 건널 때마다 이 ref 를 확인해 즉시 중단한다 — liveUserIdRef 가드와 같은 방식.
  // 이 탭이 복원 대기(suspended)이거나, **다른 탭이 복원**했으면(otherTabRestore) 똑같이 멈춘다.
  const halted = suspended || otherTabRestore;
  suspendedRef.current = halted;

  // 세션 구독. 첫 콜백(세션 null이어도) = auth 해석 완료.
  useEffect(() => onAuthChange((s) => { setSession(s); setAuthResolved(true); }), []);

  // **다른 탭이 백업을 복원했다.** storage 이벤트는 '다른 탭'에서만 온다(복원한 탭 자신은 받지 않는다).
  // 이 탭의 React 메모리는 복원 전 값이다 — 여기서 무엇이든 저장하거나 업로드하면
  // 방금 복원된 데이터를 옛 값으로 덮는다(업로드는 mergeForUpload 에서 '이 탭의 calc'가 이기므로 특히 위험하다).
  // → 저장소를 잠그고 이 훅을 멈춘다. App 이 새로고침 모달을 띄운다. 나갈 길은 새로고침뿐이다.
  useEffect(() => {
    const onStorage = (e) => {
      if (e.key !== RESTORE_KEY || !e.newValue) return;
      lockAccountWrites();
      setOtherTabRestore(true);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  // 로그아웃 = 이 기기에서 계정 데이터를 떼어내는 것. **localStorage 를 지우는 것만으로는 부족하다** —
  // React 메모리에는 여전히 그 계정의 settings/charges/items/ledger 가 있고, 이후 어떤 이유로든
  // 상태가 한 번 갱신되면 App 의 자동저장 이펙트가 그 값을 localStorage 에 **되살려 쓴다**.
  // 실제로 그런 경로가 있었다: 로그아웃 직후 아래 force 이펙트가 컨텍스트를 '__guest__' 로 보고
  // setCalcState 로 시세를 덮어쓰면 settings identity 가 바뀌고 → 자동저장이 옛 계정의 charges/items 까지
  // 통째로 다시 쓴다. clearAccountData() 로 지운 소유자 마커는 돌아오지 않으므로, 되살아난 그 데이터는
  // 다음 로그인에서 '진짜 게스트 데이터'로 오인돼 **다른 계정의 행에 업로드된다**(공용 브라우저 유출).
  // location.reload() 는 동기 장벽이 아니라 이 순서를 막지 못하고, 다른 탭은 애초에 리로드되지도 않는다.
  // → 세션이 사라지는 전이에서 메모리 상태까지 기본값으로 되돌린다. 데이터는 클라우드에 있으므로 안전하다.
  const prevUserIdRef = useRef(null);
  useEffect(() => {
    if (halted) return; // 복원 후 새로고침 대기 — 상태를 건드리거나 업로드하면 복원본이 옛 값으로 덮인다
    const prev = prevUserIdRef.current;
    prevUserIdRef.current = userId;
    if (!prev || userId) return; // 로그인 상태 → 게스트로의 전이일 때만
    clearAccountData();          // 다른 탭에서 로그아웃한 경우(이 탭은 signOut 을 부르지 않았다)까지 — idempotent
    const defaults = parseCalcState(null);
    initialSettingsRef.current = defaults.settings;
    setCalcState(defaults);
    setMyItems(normalizeMyItems(null));
    setLedger(emptyLedger());
    // 이 기기는 이제 '저장 이력 없는 새 게스트'다 → app_config 기본값/force 를 다시 받게 재무장한다.
    freshRef.current = { calc: true };
    configAppliedRef.current = false;
    forceAppliedForRef.current = undefined;
    migratedForRef.current = undefined;
  }, [userId, halted, setCalcState, setMyItems, setLedger]);

  // app_config 로드. 충전 프리셋은 즉시 반영, 시세/기본아이템은 아래 적용 이펙트가 담당. 실패/오프라인은 constants 폴백.
  useEffect(() => {
    let cancelled = false;
    fetchAppConfig().then((cfg) => {
      if (cancelled || !cfg) return;
      if (Array.isArray(cfg.chargeMethods)) {
        const valid = cfg.chargeMethods.filter((m) => m && typeof m.name === "string");
        if (valid.length) setChargeOptions(valid);
      }
      // 원본을 그대로 담는다. 검증(resolveOne)은 파생 시점의 resolveRuleHistory 가 항목별로 하므로
      // malformed 키는 버리고 기본값이 유지된다(전체 폐기 아님).
      setCfgRules(cfg.rules ?? null);
      setAppConfig(cfg);
    });
    return () => { cancelled = true; };
  }, []);

  // 시세 기본값: auth 해석 후 '저장 이력 없는 게스트'에게만 1회 적용.
  //
  // 아이템은 여기서 다루지 않는다. 카탈로그(app_config.defaultItems)는 **유저 데이터로 복사되지 않고**
  // 화면에서 my_items 와 합쳐 그려진다(items.js composeItems). 그래서 새 게스트에게 심어 줄 것이 없다.
  useEffect(() => {
    if (halted) return; // 복원 후 새로고침 대기 — 상태를 건드리거나 업로드하면 복원본이 옛 값으로 덮인다
    if (!appConfig || !authResolved || configAppliedRef.current) return;
    if (userId) return; // 로그인 유저는 동기화가 상태 관리
    if (!freshRef.current.calc) return;
    configAppliedRef.current = true;
    const patch = configRatePatch(appConfig);
    // 공용 설정이 도착하기 전에 직접 고친 시세는 유지한다. force 적용은 별도 처리한다.
    const initial = initialSettingsRef.current;
    if (Object.keys(patch).length) setCalcState((s) => {
      const next = { ...s.settings };
      for (const key of Object.keys(patch)) {
        if (s.settings[key] === initial[key]) next[key] = patch[key];
      }
      return { ...s, settings: next };
    });
  }, [appConfig, authResolved, userId, halted]);

  // 강제 반영(force): force 배열의 키를 모든 유저에게 덮어씀. 컨텍스트별 '데이터 정착 후' 1회.
  // 정착 신호: 게스트=authResolved, 로그인=syncedUserRef.current===userId(실제 데이터 로드). cloudReady는 재평가 트리거 dep.
  //
  // **아이템은 force 대상이 아니다.** 예전에는 "defaultItems" 를 force 에 넣어 모두의 my_items 를 덮어썼는데,
  // 그 덮어쓰기가 유저가 직접 추가한 아이템을 삭제 표식도 없이 지웠다(실제 사고). 이제 카탈로그는
  // app_config 에서 바로 읽어 그리므로 유저 데이터를 건드릴 이유가 아예 없다 — force 없이도 즉시 반영된다.
  useEffect(() => {
    if (halted) return; // 복원 후 새로고침 대기 — 상태를 건드리거나 업로드하면 복원본이 옛 값으로 덮인다
    if (!appConfig) return;
    const settled = userId ? (syncedUserRef.current === userId) : authResolved;
    if (!settled) return;
    const ctxKey = userId || "__guest__";
    if (forceAppliedForRef.current === ctxKey) return;
    forceAppliedForRef.current = ctxKey;
    const force = Array.isArray(appConfig.force) ? appConfig.force : [];
    if (!force.length) return;
    const patch = configRatePatch(appConfig, force);
    if (Object.keys(patch).length) setCalcState((s) => ({ ...s, settings: { ...s.settings, ...patch } }));
  }, [appConfig, authResolved, userId, cloudReady, halted]);

  // 구 데이터 정리: my_items 에 남아 있는 **기본 아이템 복사본**을 걷어낸다(카탈로그가 그 자리를 채운다).
  // 그대로 두면 운영자가 카탈로그 가격을 고쳐도 이 유저는 옛 복사본을 계속 보게 된다.
  //
  // 데이터 정착 후에 돌려야 한다 — 클라우드 병합 전에 돌리면 아직 안 받은 행을 못 보고, 병합이 되살린다.
  // planItemMigration 은 멱등이라(남는 행은 전부 origin:"user") 매 로드 돌아도 안전하다.
  useEffect(() => {
    if (halted) return;
    if (!appConfig) return;
    const settled = userId ? (syncedUserRef.current === userId) : authResolved;
    if (!settled) return;
    const ctxKey = userId || "__guest__";
    if (migratedForRef.current === ctxKey) return;
    migratedForRef.current = ctxKey;

    const cur = dataRef.current?.my_items || [];
    const plan = planItemMigration(cur, appConfig.defaultItems);
    if (!plan.changed) return;

    // 삭제는 반드시 표식을 남긴다 — 배열에서 빼기만 하면 그 복사본을 아직 가진 다른 기기가 되살린다.
    let items = applyItemStamps(cur, plan.stampIds);
    let ledger = dataRef.current?.ledger;
    plan.removeIds.forEach((id) => {
      const r = deleteMyItem(items, ledger, id);
      items = r.myItems;
      ledger = r.ledger;
    });
    setMyItems(normalizeMyItems(items));
    setLedger(normalizeLedger(ledger));
  }, [appConfig, authResolved, userId, cloudReady, halted, setMyItems, setLedger]);

  // 최초 로그인 동기화: 클라우드 fetch → 로컬 병합 → 상태 반영. userId 키잉으로 로그인 1회만.
  useEffect(() => {
    if (halted) return; // 복원 후 새로고침 대기 — 상태를 건드리거나 업로드하면 복원본이 옛 값으로 덮인다
    syncedUserRef.current = null; // 새 컨텍스트 진입 → 이 유저 데이터 로드 완료 전까지 force 미정착(재로그인 stale 방지)
    // uid → 다른 uid 로 바뀔 때도 반드시 내린다. 그러지 않으면 새 유저 fetch 가 진행 중인데
    // 디바운스 이펙트가 cloudReady=true 로 재무장해 '이전 유저의 dataRef' 를 새 유저 행에 올릴 수 있다
    // (liveUserIdRef 가드는 이미 새 uid 이므로 이 경우를 잡지 못한다).
    setCloudReady(false);
    lastSeenRef.current = null;
    recoveryRef.current = null;
    dirtyForFlushRef.current = false;
    retryAtRef.current = 0;
    if (!userId) {
      pendingCloudSyncMarkRef.current = null;
      pendingRestoreClearRef.current = null; // 게스트에겐 올릴 곳이 없다 → 마커는 그대로 두고 다음 로그인을 기다린다
      return;
    }
    let cancelled = false;
    let retry = null;
    let failures = 0;
    const startingData = dataRef.current;
    const startingRestore = readRestoreRecord();
    const saved = readPendingEdits(userId);
    const startingBase = saved ? applyPendingBase(startingData, saved.changes) : startingData;
    recoveryRef.current = { userId, startingData, startingBase, marker: saved?.id };
    const load = async () => {
      clearTimeout(retry);
      retry = null;
      try {
        setSyncState("syncing");
        const cloud = await fetchUserData(userId);
        if (cancelled) return;
        lastSeenRef.current = cloud;
        const firstLogin = !isCloudSynced(userId);
        pendingCloudSyncMarkRef.current = firstLogin ? userId : null;
        // 로컬 데이터의 소유자가 다른 계정이면 병합하지 않는다. 공용 브라우저에서 A 로그아웃 → B 로그인 시
        // A의 원장이 id 합집합으로 B 계정에 영구 유입되는 것을 막는다(tombstone이 없어 되돌릴 수 없다).
        // 소유자 없음(=진짜 게스트) 또는 같은 계정일 때만 로컬을 병합 대상으로 삼는다.
        const owner = getDataOwner();
        const localUsable = !owner || owner === userId;
        // 다른 탭이 방금 쓴 거래와 용량 부족으로 메모리에만 남은 거래를 모두 반영한다.
        let local = EMPTY_SNAPSHOT;
        if (localUsable) {
          const disk = localSnapshot();
          // 쓰기에 실패한 키의 오래된 저장본을 다른 탭의 최신 편집으로 해석하지 않는다.
          const { quotaKeys } = getStorageIssues();
          const diskBase = {
            calc: quotaKeys.includes(KEY) ? disk.calc : startingData.calc,
            my_items: quotaKeys.includes(ITEMS_KEY) ? disk.my_items : startingData.my_items,
            ledger: quotaKeys.includes(LKEY) ? disk.ledger : startingData.ledger,
          };
          local = mergeForUpload(dataRef.current, disk, Date.now(), { base: diskBase });
        }
        // 거래 없이 설정/아이템만 바꾼 게스트도 보호: 사용자 직접 편집 여부를 병합 판정에 전달(P1-4).
        // tombstone 만료 기준은 서버 updated_at, 미래 clamp 상한은 max(서버, 내 시계).
        // 둘을 겸용하면 오래 접속하지 않은 유저의 새 표식이 과거로 되감겨 조기 만료된다.
        const clock = tombstoneClock(cloud);
        // 백업을 방금 복원했다면 로컬이 권위다 — 그러지 않으면 복원한 설정이 클라우드 옛값으로 조용히 되돌아간다.
        // 소유자가 다른 계정이면 켜지 않는다(그때 local 은 EMPTY_SNAPSHOT 이라 '복원본'이라 부를 것이 없다).
        // 실질적인 방어는 mergeSnapshots 쪽의 "로컬 calc 가 비면 클라우드를 쓴다" 이고 — 빈 {} 로 남의
        // 클라우드 설정을 날리는 것을 그쪽이 막는다 — 여기 조건은 의도를 드러내는 두 번째 줄이다.
        const restorePending = localUsable ? startingRestore : null;
        const options = {
          localTouched: localUsable && isUserTouched(),
          now: clock.now,
          ceiling: clock.ceiling,
          localWinsCalc: !!restorePending?.scope.calc,
          localWinsItems: !!restorePending?.scope.my_items,
        };
        const { snapshot, conflict } = mergeSnapshots(local, cloud, options);
        // 마커는 **복원본이 클라우드에 올라간 뒤에** 지운다. 지금 지우면 업로드가 실패했을 때
        // 마커만 사라지고, 다음 로드에서 클라우드가 다시 이겨 복원본을 잃는다.
        pendingRestoreClearRef.current = restorePending ? { userId, token: restorePending.token } : null;
        let finalSnap = snapshot;
        const beforeChoice = dataRef.current;
        // 첫 업로드가 실패해도 이 계정의 미전송 기준이 있으면 이미 첫 병합을 거친 데이터다.
        if (conflict && firstLogin && !saved) {
          // 네이티브 confirm 대신 App이 렌더하는 테마 모달로 선택을 받는다(테스트 가능·UI 일관성).
          // 이펙트는 사용자가 고를 때까지 프로미스로 대기. cleanup(계정 전환/언마운트) 시 안전하게 정리.
          const useCloud = await askConflict();
          if (cancelled) return;
          if (!useCloud) finalSnap = mergeSnapshots(local, cloud, {
            ...options, localWinsCalc: true, localWinsItems: true,
          }).snapshot;
        } else if (localUsable && cloud && (!firstLogin || saved)) {
          // 최초 조회/재시도를 기다리며 편집한 필드도 업로드 때와 같은 규칙으로 비교한다.
          finalSnap = await reconcile(local, { ...snapshot, updated_at: cloud.updated_at }, startingBase);
        }
        if (cancelled || !finalSnap) return;
        // 최초 조회나 선택창을 기다리는 중 다른 탭이 복원했지만 아직 storage 이벤트가 오지 않은 경우.
        const currentRestore = readRestoreRecord();
        if (currentRestore && currentRestore.token !== startingRestore?.token) {
          lockAccountWrites();
          setOtherTabRestore(true);
          return;
        }
        if (localUsable) finalSnap = includeLaterEdits(finalSnap, beforeChoice, dataRef.current);
        // 다른 계정의 복원본은 채택하지 않는다. 조회 시작 때와 같은 표시만 걷어 새 계정의 저장을 허용한다.
        else if (currentRestore && currentRestore.token === startingRestore?.token) clearRestorePending();
        const c = parseCalcState(finalSnap.calc);
        setCalcState({ settings: c.settings, charges: c.charges, items: c.items });
        setMyItems(normalizeMyItems(finalSnap.my_items));
        setLedger(normalizeLedger(finalSnap.ledger));
        // 이제 이 기기의 로컬 데이터는 이 계정 것이다. 이후 다른 계정이 로그인하면 병합 게이트가 막는다.
        setDataOwner(userId);
        syncedUserRef.current = userId; // 이 유저 데이터 로드 완료 → force 정착 신호
        setCloudReady(true);
      } catch (e) {
        if (cancelled) return;
        console.error("[cloud] 초기 동기화 실패", e);
        setSyncState("error");
        retry = setTimeout(load, Math.min(2000 * 2 ** failures++, 60000));
      }
    };
    const reconnect = () => { if (retry !== null) load(); };
    window.addEventListener("online", reconnect);
    load();
    return () => {
      cancelled = true;
      syncedUserRef.current = null;
      clearTimeout(retry);
      window.removeEventListener("online", reconnect);
      // 사용자가 고르기 전에 계정이 바뀌거나 화면이 닫히면 병합 요청을 취소한다.
      if (conflictResolveRef.current) {
        const r = conflictResolveRef.current;
        conflictResolveRef.current = null;
        setConflictPrompt(null);
        r(null);
      }
    };
  }, [userId, halted, askConflict, reconcile]);

  // ===== 업로드 실패 재시도(지수 백오프) =====
  // 오프라인·일시 장애로 실패한 업로드를 다시 시도한다. 성공하면 retryAtRef 를 0으로 되돌린다.
  // runUpload 를 ref 로 참조해 두 useCallback 의 순환 의존을 피한다(둘 다 deps [] 로 안정).
  const scheduleRetry = useCallback((uid) => {
    const n = Math.min(retryAtRef.current + 1, 6);
    retryAtRef.current = n;
    const delay = Math.min(2000 * 2 ** (n - 1), 60000); // 2s,4s,8s,16s,32s → 이후 60s 고정
    clearTimeout(retryTimer.current);
    retryTimer.current = setTimeout(() => {
      if (suspendedRef.current) return; // 복원 대기 중에는 재시도도 옛 메모리를 올린다
      if (liveUserIdRef.current === uid) runUploadRef.current?.(uid);
    }, delay);
  }, []);

  // ===== 업로드 러너(통합): 디바운스·플러시가 공유 =====
  // 단일 in-flight 직렬화 + do-while dirty-retry + 계정 가드 + 마커 + 재예약. captured uid로 동작.
  // refs + 안정 setter(setSyncState/setSyncNonce/setLedger)만 읽으므로 안정화 → 이펙트 deps에 넣어도 재실행 없음.
  // setLedger 는 React useState 세터라 identity 가 고정이다(훅 계약).
  //
  // flush=true 는 '탭이 사라지는 중'이라는 뜻이다. 이때만 keepalive 로 보낸다.
  // keepalive 판정은 **요청 직전, 실제로 보낼 본문으로** 한다 — 충돌 재시도의 `merged` 는 서버 원장을
  // 합쳐 처음 payload 보다 커질 수 있고, 64KB 를 넘으면 브라우저가 요청 자체를 거부한다.
  const runUploadInner = useCallback(async (uid, flush = false) => {
    if (suspendedRef.current) return; // 복원 후 새로고침 대기 — 옛 메모리를 클라우드에 쓰면 복원본이 죽는다
    if (upsertingRef.current) { dirtyRef.current = true; return; } // in-flight면 dirty만 표시(러너가 소비)
    upsertingRef.current = true;
    setSyncState("syncing");
    let aborted = false;
    // 플래그는 이 요청 하나에만 걸고 곧바로 되돌린다(다른 요청이 상한에 걸리지 않게).
    const canWrite = () => liveUserIdRef.current === uid && syncedUserRef.current === uid
      && !suspendedRef.current && restoreAllowsWrite(uid, pendingRestoreClearRef.current);
    const write = async (body, expected) => {
      if (flush) setKeepalive(keepaliveForBody(flush, body));
      try { return await writeUserData(uid, body, expected); }
      finally { if (flush) setKeepalive(false); }
    };
    try {
      do {
        dirtyRef.current = false;
        if (!canWrite()) { aborted = true; break; }
        let payload = dataRef.current;
        // 이 payload 에 담긴 변경은 지금 업로드된다 → 여기서 플러시 부채를 턴다.
        // (루프가 끝난 뒤에 털면, await 중 들어온 편집까지 '플러시됨'으로 오인해 탭 종료 시 유실된다.)
        dirtyForFlushRef.current = false;

        // 조건부 쓰기: 내가 마지막으로 본 버전일 때만 성립. 그 사이 다른 탭/기기가 썼으면 conflict.
        let res = await write(payload, lastSeenRef.current?.updated_at ?? null);
        for (let tries = 0; res.conflict && tries < 5; tries++) {
          if (!canWrite()) { aborted = true; break; }
          // 마지막으로 읽은 버전과 양쪽 변경을 비교한다. 같은 필드를 다르게 수정했을 때만 묻는다.
          const cloud = await fetchUserData(uid);
          if (!canWrite()) { aborted = true; break; }
          const beforeChoice = dataRef.current;
          payload = await reconcile(beforeChoice, cloud, lastSeenRef.current);
          if (!payload || !canWrite()) { aborted = true; break; }
          payload = includeLaterEdits(payload, beforeChoice, dataRef.current);
          // 응답이 React 렌더보다 빠를 수도 있다. 다음 충돌은 방금 병합한 값에서 이어간다.
          lastSeenRef.current = cloud;
          dataRef.current = payload;
          applyMergedSnapshot(payload, { setCalcState, setLedger, setMyItems });
          res = await write(payload, cloud?.updated_at ?? null);
        }
        if (aborted) break;
        if (res.conflict) throw new Error("write-conflict"); // 5회 재시도에도 실패 → 백오프로 넘긴다
        // 쓰기 도중 계정이 바뀌었으면 새 계정의 버전을 옛 행의 값으로 덮지 않는다.
        if (!canWrite()) { aborted = true; break; }
        lastSeenRef.current = { ...payload, updated_at: res.updatedAt };
        // 요청을 보내고 다시 편집했다면 방금 저장된 값이 다음 편집의 기준이다.
        if (payload !== dataRef.current) {
          rememberEdits(recoveryRef.current, payload, dataRef.current);
        }
      } while (dirtyRef.current);
      // 실제로 이 uid 업로드가 완료된 경우에만 성공 처리 — 중단(계정 전환)된 업로드를 성공으로 오인하지 않는다.
      if (!aborted) {
        const recovery = recoveryRef.current;
        if (recovery?.userId === uid && !dirtyForFlushRef.current) {
          clearPendingEdits(uid, recovery.marker);
          recovery.marker = null;
        }
        // 성공 → 백오프 초기화 + 예약된 재시도 취소.
        // (취소하지 않으면 이미 clean 한 상태에서 타이머가 울려 불필요한 중복 업로드가 한 번 더 돈다.)
        retryAtRef.current = 0;
        clearTimeout(retryTimer.current);
        if (pendingCloudSyncMarkRef.current === uid) {
          if (!isCloudSynced(uid)) markCloudSynced(uid);
          pendingCloudSyncMarkRef.current = null;
        }
        // 복원본이 이 계정의 클라우드에 올라갔다 → 이제 마커를 지운다(다음 로드부터는 평소 정책).
        if (pendingRestoreClearRef.current?.userId === uid && restoreAllowsWrite(uid, pendingRestoreClearRef.current)) {
          clearRestorePending();
          pendingRestoreClearRef.current = null;
        }
        setSyncState("saved");
      }
    } catch (e) {
      if (!canWrite()) return;
      console.error("[cloud] 저장 실패", e);
      // 실패한 변경은 아직 클라우드에 없다 → 플러시 부채를 되살리고 백오프 재시도를 예약한다.
      // (이전에는 error 표시만 하고 끝나서, 사용자가 더 편집하지 않으면 변경이 영영 로컬에만 남았고
      //  다음 새로고침에서 클라우드의 낡은 값이 이겼다.)
      dirtyForFlushRef.current = true;
      dirtyRef.current = true;
      setSyncState("error");
      scheduleRetry(uid);
    } finally {
      upsertingRef.current = false;
      if (liveUserIdRef.current && liveUserIdRef.current !== uid) setSyncNonce((n) => n + 1); // 새 계정 업로드 재예약
    }
  }, [setCalcState, setLedger, setMyItems, reconcile, scheduleRetry]);

  // 진행 중 업로드의 프로미스를 잡아 둔다 — 로그아웃 전 플러시가 '지금 올라가는 중인 것'까지 기다려야 하므로.
  // 재진입 호출에서 **새 프로미스를 만들어 덮으면 안 된다**: 기다리는 쪽이 즉시 끝나는 껍데기를 기다리게 되어
  // 실제 업로드가 끝나기 전에 로그아웃이 진행되고, 그 편집이 로컬에서도 지워진다.
  const runUpload = useCallback((uid, flush = false) => {
    if (upsertingRef.current) { dirtyRef.current = true; return inFlightRef.current ?? Promise.resolve(); }
    const p = runUploadInner(uid, flush);
    inFlightRef.current = p;
    // runUploadInner 는 내부에서 모든 예외를 처리하므로 reject 하지 않는다(unhandled rejection 없음).
    p.finally(() => { if (inFlightRef.current === p) inFlightRef.current = null; });
    return p;
  }, [runUploadInner]);

  // 로그아웃 직전 플러시. 디바운스(800ms) 대기 중인 편집은 로컬에만 있고 클라우드엔 없다.
  // 로그아웃은 이 기기의 계정 데이터를 지우므로, 여기서 올리지 않으면 그 편집은 **영구 소실**된다
  // ("데이터는 클라우드에 있으니 안전하다"는 전제가 디바운스 창 안에서는 성립하지 않는다).
  // 반환 { ok } — false 면 아직 못 올린 변경이 남았다는 뜻이고, 호출측이 사용자 확인을 받는다.
  const flushPendingUpload = useCallback(async () => {
    const uid = liveUserIdRef.current;
    if (!uid) return { ok: true };
    // 첫 조회 중이거나 실패했다면 서버 사본을 확인할 수 없다. 로그아웃 전에 사용자 선택을 받는다.
    if (!cloudReadyRef.current || syncedUserRef.current !== uid) return { ok: false };
    // 복원 대기 중이면 올릴 것이 '옛 메모리'다 — 올리지 않는다. 어차피 나갈 길은 새로고침뿐이다.
    if (suspendedRef.current) return { ok: false };
    clearTimeout(upsertTimer.current);
    if (upsertingRef.current) await inFlightRef.current; // 올라가는 중인 것부터 끝낸다(실패하면 부채가 되살아난다)
    // 러너의 await 중 들어온 편집이 다시 부채로 남을 수 있어 몇 번 더 확인한다(무한루프 방지 상한).
    for (let i = 0; i < 3 && dirtyForFlushRef.current; i++) await runUpload(uid);
    return { ok: !dirtyForFlushRef.current && liveUserIdRef.current === uid &&
      syncedUserRef.current === uid && !suspendedRef.current && restoreAllowsWrite(uid, pendingRestoreClearRef.current) };
  }, [runUpload]);

  runUploadRef.current = runUpload; // 파생값 재기록 → StrictMode 이중 렌더에도 idempotent

  // 새로고침이 디바운스나 재시도보다 빠를 수 있다. 기존 행/설정의 변경 전 값만 남긴다.
  // 첫 조회 중에는 시작 시점의 기준을 계속 사용하고, 조회 후에는 마지막 서버 응답을 기준으로 삼는다.
  useEffect(() => {
    const recovery = recoveryRef.current;
    if (halted || !userId || recovery?.userId !== userId || getDataOwner() !== userId) return;
    const ready = syncedUserRef.current === userId;
    const current = dataRef.current;
    if (!ready && current === recovery.startingData) return;
    const base = ready ? lastSeenRef.current : recovery.startingBase;
    if (!restoreAllowsWrite(userId, pendingRestoreClearRef.current)) return;
    rememberEdits(recovery, base, current);
  }, [settings, charges, items, myItems, ledger, userId, cloudReady, halted]);

  // 데이터 변경 → 디바운스 후 업로드.
  useEffect(() => {
    if (halted || !userId || !cloudReady || syncedUserRef.current !== userId) return;
    dirtyForFlushRef.current = true; // 대기 중 미반영 변경(탭 숨김 시 즉시 플러시 대상)
    // 업로드가 in-flight 라면 러너의 do-while 이 이 변경을 소비하게 표시한다.
    // (이전에는 재진입 runUpload 호출에서만 세워져, await 중 들어온 편집을 재시도 루프가 보지 못했다.)
    dirtyRef.current = true;
    clearTimeout(upsertTimer.current);
    upsertTimer.current = setTimeout(() => {
      if (!dirtyForFlushRef.current) return; // in-flight 러너가 이미 올렸으면 중복 업로드 생략
      runUpload(userId);
    }, 800);
    return () => clearTimeout(upsertTimer.current);
  }, [settings, charges, items, myItems, ledger, userId, cloudReady, syncNonce, halted, runUpload]);

  // 오프라인에서 실패한 업로드를 온라인 복귀 즉시 재시도. 백오프 타이머는 계정 전환·언마운트 시 정리.
  useEffect(() => {
    if (halted || !userId) return;
    const onOnline = () => {
      if (cloudReadyRef.current && dirtyForFlushRef.current && liveUserIdRef.current === userId) {
        retryAtRef.current = 0;
        runUpload(userId);
      }
    };
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("online", onOnline);
      clearTimeout(retryTimer.current);
    };
  }, [userId, halted, runUpload]);

  // 마지막 편집 유실 방지: 탭 숨김 시 대기 중 변경을 즉시 업로드(같은 runUpload → dirty-retry 공유).
  useEffect(() => {
    // 탭이 사라지는 순간의 마지막 업로드. 평범한 fetch 는 문서와 함께 취소되므로 keepalive 로 보낸다.
    // 64KB 를 넘는 원장은 keepalive 가 거부하므로 평범한 요청으로 보낸다 — 취소될 수 있지만
    // 로컬에는 이미 저장돼 있어 다음 접속에 동기화된다.
    const flush = () => {
      if (halted || !userId || !cloudReady || upsertingRef.current || !dirtyForFlushRef.current) return;
      if (liveUserIdRef.current !== userId) return;
      clearTimeout(upsertTimer.current);
      // keepalive 판정·해제는 runUpload 가 요청 단위로 한다(본문이 병합으로 커질 수 있으므로).
      runUpload(userId, true);
    };
    const onHide = () => { if (document.visibilityState === "hidden") flush(); };
    document.addEventListener("visibilitychange", onHide);
    // pagehide 는 탭 닫기·bfcache 진입에서 더 확실히 불린다(iOS Safari 는 visibilitychange 를 거르기도 한다).
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush);
    };
  }, [userId, cloudReady, halted, runUpload]);

  // 카탈로그(운영자 소유 기본 아이템). app_config 에서 바로 읽어 화면에서 my_items 와 합친다 —
  // 유저 데이터로 복사하지 않으므로 운영자가 고쳐도 유저가 추가한 아이템이 사라지지 않는다.
  // fetch 실패/오프라인이면 constants 폴백(displayCatalog 안에서 처리).
  const catalog = useMemo(() => displayCatalog(appConfig?.defaultItems, appConfig?.catalogVersion), [appConfig]);

  return { session, syncState, chargeOptions, catalog, conflictPrompt, rules, ruleHistory, flushPendingUpload, restoreFromOtherTab: otherTabRestore };
}
