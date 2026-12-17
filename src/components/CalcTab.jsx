import { useState, useMemo, useRef } from "react";
import { TIERS, CHARGE_METHODS, normalizeCharge, MVP_GRADES, SPLITS, DEFAULT_CHARGES, DEFAULT_SETTINGS, ITEM_CATS, itemCat, isAllowedIconUrl } from "../lib/constants.js";
import { won, pct, eok, uid, mmdd } from "../lib/util.js";
import { hasFeeBenefit, convertMarketQuote } from "../lib/calc.js";
import { NumInput, CSelect, CostLabel, PlLabel, IconView } from "./ui.jsx";
import { IconTarget, IconBanknote, IconCoins, IconTag } from "./ui/icons.jsx";
import { composeItems } from "../lib/items.js";
import { InstallmentInputs, InstallmentSummary } from "./InstallmentPlan.jsx";
import ChargeMethods from "./ChargeMethods.jsx";
import CreditShop from "./CreditShop.jsx";
import ItemEditModal from "./ItemEditModal.jsx";

const tierOptionsOf = (tiers) =>
  tiers.map((t, i) => ({ value: i, label: `${t.name} (${(t.amt / 10000).toLocaleString()}만원)` }));
const gradeOptions = MVP_GRADES.map((g, i) => ({ value: i, label: g }));
const splitOptions = SPLITS.map((s, i) => ({ value: i, label: s.label }));
const catOptions = ITEM_CATS.map((c) => ({ value: c.id, label: c.label }));

function PriceRow({ name, icon, per, calc, split, children, remove, missing }) {
  const ready = Number.isFinite(per);
  const best = ready && calc.remain > 0 && Math.abs(per - calc.optPer10k) < 0.000001;
  const price = (n) => n < 0 ? <span className="good">{won(-n)} 이득</span> : won(n);
  return (
    <div className={"price-row" + (best ? " lowest" : "")}>
      <div className="method-name">{icon}{name}{best && <strong>최저</strong>}{remove}</div>
      <div className="price-input">{children}</div>
      {ready ? <>
        <div className="price-number"><small>1만 캐시당</small>{price(per)}</div>
        <div className="price-number total"><small>{split ? "이번 회차" : "목표까지"}</small>{price(per * calc.remain / 10000)}</div>
      </> : <div className="price-missing">{missing}</div>}
    </div>
  );
}

export default function CalcTab({ settings, setSettings, charges: savedCharges, setCharges, items, setItems, myItems, setMyItems, onRemoveMyItem, onAddMyItems, catalog = [], onOverrideCatalogItem, onHideCatalogItem, onRevertToCatalog, chargeMethods = CHARGE_METHODS, calc, splitPlan, tiers = TIERS, ledgerCum = 0, hasLedger = false }) {
  const [editorOpen, setEditorOpen] = useState(false);
  const [cat, setCat] = useState("all"); // 자주 쓰는 아이템 카테고리 필터("all" = 전체)
  const [editing, setEditing] = useState(null); // 수정 모달을 띄운 카탈로그 아이템
  // 등급 기준은 app_config(rules.tiers)에서 올 수 있다 → 목록 길이가 바뀌어도 인덱스가 깨지지 않게 방어.
  const tierOptions = useMemo(() => tierOptionsOf(tiers), [tiers]);
  const charges = savedCharges.filter(Boolean).map(normalizeCharge);
  const hasCard = charges.some(r => r && !r.disabled && r.benefit === "points");
  const [active, select] = useState(0);
  const selected = splitPlan ? Math.min(active, splitPlan.rows.length - 1) : 0;
  const row = splitPlan?.rows[selected];
  const c = row?.calc ?? calc;
  const cycle = row ? (selected + 1) + "회차 · " + mmdd(row.date) : "";
  // 조건을 여기서 다시 쓰지 않는다 — 화면 설명과 실제 계산이 갈라지지 않게 calc.js 의 판정을 그대로 쓴다.
  const feeBenefit = hasFeeBenefit(settings.mvpGrade, settings.pcRoom);
  const fromLedger = settings.curSource === "ledger";
  const tier = tiers[+settings.tierSel];
  const goal = tier?.amt === calc.target ? tier.name : calc.target.toLocaleString() + "캐시";
  const method = c.useItem ? c.bestName + " 판매" : c.giftBest ? "선물식" : "메소마켓";
  const unitCost = 10000 * (1 - c.effD);

  // ----- 계산기 아이템 -----
  const setItem = (i, patch) => setItems(items.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const delItem = (i) => setItems(items.filter((_, j) => j !== i));
  const catalogPanel = useRef(null);
  const addItem = (data) => {
    setItems([...items, data || { name: "", cash: "", sell: "", mAllowed: true, mil: false }]);
    catalogPanel.current.open = false;
    requestAnimationFrame(() => {
      const row = catalogPanel.current?.previousElementSibling;
      const inputs = row?.querySelectorAll("input");
      if (inputs?.length) inputs[data ? inputs.length - 1 : 0].focus();
    });
  };

  // ----- 자주 쓰는 아이템 -----
  // 화면 목록 = 카탈로그(운영자) + 내 아이템(유저). 같은 이름이면 내 것이 카탈로그를 가린다.
  // 두 저장소를 합치는 규칙은 items.js 한 곳에만 있다 — 화면이 제 나름대로 합치기 시작하면 곧 갈라진다.
  const { items: listItems, hidden: hiddenItems } = useMemo(
    () => composeItems(catalog, myItems),
    [catalog, myItems]
  );

  // 카테고리별 개수. 아이템이 하나도 없는 카테고리는 탭을 만들지 않는다.
  const shownCats = useMemo(() => {
    const n = {};
    listItems.forEach((p) => { const k = itemCat(p.cat); n[k] = (n[k] || 0) + 1; });
    return ITEM_CATS.filter((k) => n[k.id]).map((k) => ({ ...k, n: n[k.id] }));
  }, [listItems]);
  // 선택한 카테고리가 사라지면(그 카테고리 아이템을 다 지우면) 빈 목록에 갇힌다 → '전체'로 되돌린다.
  // 되돌린 결과는 activeCat 하나로 표현한다. cat 만 보고 목록을 고르면 전체 아이템이 보이는데
  // '전체' 탭은 선택돼 있지 않은 상태가 된다(어느 탭도 강조되지 않음).
  const catExists = cat === "all" || shownCats.some((k) => k.id === cat);
  const activeCat = catExists ? cat : "all";
  const shownItems = useMemo(
    () => (activeCat === "all" ? listItems : listItems.filter((p) => itemCat(p.cat) === activeCat)),
    [listItems, activeCat]
  );

  // 내 아이템 행만 직접 편집할 수 있다. 카탈로그 행은 수정 모달을 거쳐 사본이 된다.
  const setMyItem = (id, patch) => setMyItems(myItems.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  // 배열에서 빼기만 하면 그 아이템을 아직 가진 기기가 다음 접속 때 되살린다 → 삭제 표식을 남기는 App 핸들러를 쓴다.
  const delMyItem = (id) => onRemoveMyItem(id);
  const addTableRowsToList = () => {
    const add = items.filter(
      (r) => r.name && r.name.trim() && !myItems.some((m) => m.name === r.name && "" + m.cash === "" + r.cash)
    );
    // 추가 시각(at)은 App 이 찍는다 — 예전에 지운 같은 이름의 삭제 표식보다 뒤여야 살아남는다.
    if (add.length) onAddMyItems(add.map((r) => ({ name: r.name, cash: +r.cash, mAllowed: r.mAllowed !== false })));
  };

  const resetAll = () => {
    // '시세/조건 초기화'는 시세·환경만 되돌린다. 목표와 실적(그 실적을 어디서 읽는지 포함)은 사용자 데이터다.
    setSettings({
      ...DEFAULT_SETTINGS, tierSel: settings.tierSel, tierAmt: settings.tierAmt,
      curAchieved: settings.curAchieved, curSource: settings.curSource, months: settings.months,
      splitAmounts: settings.splitAmounts, creditBalance: settings.creditBalance, creditCash: settings.creditCash,
    });
    setCharges(DEFAULT_CHARGES.map(r => ({ ...r, _k: uid() })));
  };

  return (
    <div className="budget" id="sec1">
      <div className="card budget-summary" aria-live="polite">
        <div className="budget-answer">
          {c.remain > 0 ? <>
            <div><h2>{row ? cycle + " · " + row.amount.toLocaleString() + " 캐시" : goal + "까지 가장 저렴한 방법"}</h2><strong>{method}</strong></div>
            <div><span>{row ? "이번 회차 실비용" : "예상 실비용"}</span><strong><CostLabel n={c.optTotal} /></strong></div>
          </> : <h2>{row ? cycle + " · 충전 예정 없음" : c.target ? goal + " 목표를 달성했어요" : "목표 금액을 입력하세요"}</h2>}
        </div>
        {c.remain > 0 && <div className="cs-recovery">
          <span>구매 적립 <b>{Math.floor(c.creditTotal).toLocaleString()} 크레딧</b></span>
          {c.creditRecovery > 0
            ? <span>판매 전 {won(c.beforeCredit)} − 회수 <b>{won(c.creditRecovery)}</b></span>
            : <span>{c.giftBest && !c.useItem ? "메포 선물은 양쪽 모두 적립 제외" : settings.includeCredit === false ? "크레딧 판매 미반영" : "크레딧샵 판매로 차감한 금액 0원"}</span>}
        </div>}
        {!splitPlan && hasCard && c.remain > 0 && <div className="hint">
          실제 결제액 <b>{won(c.alloc.realCash)}</b> · 카드 적립 예상 <b>{c.alloc.points.toLocaleString()}{c.alloc.pointUnit}</b>
        </div>}
        {!splitPlan && c.alloc.cardCreditTotal > 0 && <div className="hint">카드사 익월 지급 예상 {c.alloc.cardCreditTotal.toLocaleString()} 크레딧 · 이번 실비용 제외</div>}
        {splitPlan && <InstallmentSummary charges={charges} plan={splitPlan} selected={selected} />}
      </div>
      <aside className="card budget-controls">
        <h2><IconTarget /> 내 목표</h2>
        <label>목표 등급</label>
        <CSelect value={settings.tierSel} options={tierOptions}
          onChange={(v) => setSettings({ tierSel: v, tierAmt: tiers[+v].amt })} />
        <div className="source-line">
          <label>현재 실적 (최근 13주)</label>
          <label className="source-check"><input type="checkbox" checked={fromLedger}
            onChange={(e) => setSettings({ curSource: e.target.checked ? "ledger" : "manual" })} />내 기록 사용</label>
        </div>
        {fromLedger ? <div className="readnum">{hasLedger ? won(ledgerCum) : "기록 없음 · 0원"}</div> :
          <NumInput ariaLabel="현재 실적" value={settings.curAchieved} step={10000} onChange={(v) => setSettings({ curAchieved: v })} />}
        <div className="goal-line"><span>{row ? "마지막 회차까지 필요" : "더 필요한 실적"}</span><b>{(splitPlan?.needed ?? calc.remain).toLocaleString()} 캐시</b></div>
        <div className="split-controls">
          <label>충전 횟수</label>
          <CSelect ariaLabel="충전 횟수" value={settings.months} options={splitOptions}
            onChange={v => {
              if (v === String(settings.months)) return;
              select(0);
              setSettings({ months: v, splitAmounts: null });
            }} />
          {splitPlan && <InstallmentInputs plan={splitPlan} selected={selected} select={select}
            current={calc.cur} fromLedger={fromLedger} update={splitAmounts => setSettings({ splitAmounts })} />}
        </div>
        <label>1억 메소를 팔 때 받는 돈 (원)</label>
        <NumInput ariaLabel="1억 메소당 현금 시세" value={settings.mesoRate} onChange={(v) => setSettings({ mesoRate: v })} />
        <p className="budget-tip">처음 표시되는 시세는 예시예요.</p>
        <details>
          <summary>{row && (selected + 1) + "회차 "}충전 할인·적립 <b>{pct(c.effD * 100)}{hasCard && " · " + c.alloc.points.toLocaleString() + (c.alloc.pointUnit || "P")}</b></summary>
          <ChargeMethods charges={charges} setCharges={setCharges} chargeMethods={chargeMethods} alloc={c.alloc} total={c.remain} />
        </details>
        <details>
          <summary>경매장 수수료 <b>{c.feePct}%</b></summary>
            <label>현재 MVP 등급</label>
            <CSelect value={settings.mvpGrade} onChange={(v) => setSettings({ mvpGrade: v })} options={gradeOptions} />
            <label>이용 환경</label>
            <CSelect
              value={settings.pcRoom}
              onChange={(v) => setSettings({ pcRoom: v })}
              options={[{ value: 0, label: "일반 환경 (집 등)" }, { value: 1, label: "프리미엄 PC방" }]}
            />
            <div className="hint">적용 수수료 <b>{c.feePct}%</b> — {feeBenefit ? "MVP 실버+ 또는 PC방" : "기본 요율"}</div>

        </details>
        <details>
          <summary>목표 금액 직접 설정</summary>
          <label>목표 실적 직접 설정 (캐시)</label>
          <NumInput ariaLabel="목표 실적" value={settings.tierAmt} step={10000} onChange={(v) => setSettings({ tierAmt: v })} />
        </details>
        <button className="reset-budget" onClick={resetAll}>시세와 조건 초기화</button>
      </aside>
      <div className="card budget-result">
        <h2>{row ? cycle + " 비용 비교" : "비용 비교"}</h2>
        {c.creditMeso > 0 && <p className="hint">직접 구매 비용은 신규 크레딧 판매액 {won(c.creditMeso * c.s)}을 뺀 금액이에요. 선물은 제외돼요.</p>}
        <p className="hint"><a href="/guide#efficiency" target="_blank" rel="noopener">회수율과 실비용 계산 예시 보기</a></p>
        <div className="price-head"><span>방법</span><span>거래 시세</span><span>1만 캐시당 비용</span><span>{row ? "이번 회차 비용" : "목표까지 총비용"}</span></div>
        <PriceRow name="선물식" icon={<IconBanknote />} per={c.gift} calc={c} split={!!splitPlan}>
          <label>1만 캐시 선물 · 구매 적립 0</label>
          <div><NumInput noStepper ariaLabel="선물식 · 1만 캐시당 판매 가격(원)" value={settings.giftCashQuote}
            onChange={(v) => setSettings({ giftCashQuote: v })} />원</div>
        </PriceRow>
        <PriceRow name="메소마켓" icon={<IconCoins />} per={c.marketNet} calc={c} split={!!splitPlan}>
          <label>1억 메소당 메포 · 직접 구매</label>
          <div><NumInput noStepper ariaLabel="1억 메소당 메이플포인트" value={+convertMarketQuote(settings.marketRatio).toFixed(4)}
            onChange={(v) => setSettings({ marketRatio: convertMarketQuote(v) })} />메포</div>
        </PriceRow>
        {items.map((it, i) => {
          const row = c.itemRows[i];
          return (
            <PriceRow key={it._k ?? i} name="아이템 판매" icon={<IconTag />} calc={c} split={!!splitPlan}
              per={row?.sellEok > 0 ? row.perCost : null}
              missing={row?.empty ? "구매가를 입력해 보세요" : "판매가를 입력해 보세요"}
              remove={<button className="del" aria-label={(it.name || "아이템") + " 삭제"} onClick={() => delItem(i)}>×</button>}>
              <input aria-label="아이템 이름" placeholder="아이템 이름" value={it.name || ""} onChange={(e) => setItem(i, { name: e.target.value })} />
              <div><label>구매가</label><NumInput noStepper ariaLabel="개당 구매가(캐시)" value={it.cash || ""} onChange={(v) => setItem(i, { cash: v })} />캐시</div>
              <div><label>판매가</label><NumInput noStepper ariaLabel="경매장 판매가(억 메소)" placeholder="예: 3.5" value={it.sell || ""} onChange={(v) => setItem(i, { sell: v })} />억 메소</div>
            </PriceRow>
          );
        })}
        <details ref={catalogPanel} className="add-catalog">
          <summary>아이템 추가</summary>
          <p className="hint">묶음은 전체 판매가를 입력하세요. 거래 가능 여부와 기한은 게임에서 확인하세요.</p>
          <button className="btn sm" onClick={() => addItem()}>직접 입력</button>
            <div className="presetbar">
              <span className="pblabel">자주 쓰는 아이템</span>
              <div className="catpills" role="tablist" aria-label="아이템 카테고리">
                <button role="tab" aria-selected={activeCat === "all"}
                  className={"catpill" + (activeCat === "all" ? " on" : "")} onClick={() => setCat("all")}>
                  전체 <span className="cnt">{listItems.length}</span>
                </button>
                {shownCats.map((k) => (
                  <button key={k.id} role="tab" aria-selected={activeCat === k.id}
                    className={"catpill" + (activeCat === k.id ? " on" : "")} onClick={() => setCat(k.id)}>
                    {k.label} <span className="cnt">{k.n}</span>
                  </button>
                ))}
              </div>
              <button className="btn ghost sm" onClick={() => setEditorOpen(!editorOpen)}>목록 편집</button>
            </div>
            <div className="chips itemchips">
              {shownItems.map((p) => (
                <button type="button" key={p._k} className={"chip" + (p.source === "user" ? " mine" : "")}
                  title={p.source === "user" ? (p.overrides ? "기본 아이템을 수정한 내 아이템" : "내가 추가한 아이템") : "기본 아이템"}
                  onClick={() => addItem({ name: p.name, cash: p.cash, sell: "", mAllowed: p.mAllowed !== false, mil: false })}>
                  <IconView icon={p.icon} />{p.name || "(무명)"}{" "}
                  <span className="fx">{p.cash ? (+p.cash).toLocaleString() + "원" : ""}</span>
                  {p.source === "user" && <span className="own">{p.overrides ? "수정됨" : "내 것"}</span>}
                </button>
              ))}
              {!shownItems.length && <span className="hint">이 분류에 표시할 아이템이 없습니다.</span>}
            </div>
            {editorOpen && (
              <div className="editor">
                <div className="hint" style={{ marginBottom: 10 }}>
                  <b>기본</b> 아이템은 모두에게 제공되는 목록이라 직접 고칠 수 없습니다. 값을 바꾸면 <b>내 아이템</b>으로 복사본이 생기고,
                  이 계정에서는 그 복사본이 기본 아이템을 대신합니다. 안 쓰는 건 숨길 수 있고, 언제든 되돌릴 수 있습니다.
                </div>
                <table className="itemedit">
                  {/* 열 너비 고정. 기본 행은 텍스트, 내 아이템 행은 입력 컨트롤이라 열 너비를 자동으로 두면
                      같은 열이 행마다 다른 폭을 요구해 칸 크기가 들쭉날쭉해진다. */}
                  <colgroup>
                    <col style={{ width: "16%" }} /><col style={{ width: "24%" }} /><col style={{ width: "15%" }} />
                    <col style={{ width: "13%" }} /><col style={{ width: "10%" }} />
                    <col style={{ width: "13%" }} />
                  </colgroup>
                  <thead><tr><th>아이콘</th><th>이름</th><th>분류</th><th>캐시가(원)</th><th>구분</th><th></th></tr></thead>
                  <tbody>
                    {listItems.map((it) => {
                      const mine = it.source === "user";
                      // 아이콘은 행마다 **한 번만** 보여준다.
                      // 이모지는 입력칸 안에서 그대로 이모지로 보이므로 옆에 미리보기를 또 그리면 같은 그림이 두 개가 된다.
                      // 기존 이미지 주소일 때만 입력칸 옆에 대체 이모지를 붙인다.
                      // 아이콘 값은 app_config(DB)/클라우드에서 오므로 문자열이 아닐 수 있다(객체·숫자).
                      // IconView 는 그걸 막지만, 여기서 먼저 .trim() 을 부르면 그 방어 앞에서 렌더가 깨진다.
                      const iconText = typeof it.icon === "string" ? it.icon.trim() : "";
                      const urlIcon = isAllowedIconUrl(iconText);
                      return (
                        <tr key={it._k} className={mine ? "row-mine" : "row-base"}>
                          <td>
                            <span className="icocell">
                              {mine ? (
                                <>
                                  {/* 미리보기 칸은 이모지일 때도 자리를 비워 둔다 — 입력칸 시작점이 행마다 어긋나지 않게. */}
                                  <span className="prev">{urlIcon ? <IconView icon={iconText} /> : null}</span>
                                  <input value={iconText} aria-label={`${it.name || "아이템"} 아이콘`} placeholder="🫐" onChange={(e) => setMyItem(it.id, { icon: e.target.value })} />
                                </>
                              ) : (
                                <span className="prev">{iconText ? <IconView icon={iconText} /> : <span className="ro">–</span>}</span>
                              )}
                            </span>
                          </td>
                          <td>
                            {mine
                              ? <input value={it.name || ""} onChange={(e) => setMyItem(it.id, { name: e.target.value })} />
                              : <span className="ro name-ro" title={it.name}>{it.name}</span>}
                          </td>
                          <td>
                            {mine
                              ? <CSelect value={itemCat(it.cat)} options={catOptions} onChange={(v) => setMyItem(it.id, { cat: v })} />
                              : <span className="ro">{(ITEM_CATS.find((k) => k.id === itemCat(it.cat)) || {}).label}</span>}
                          </td>
                          <td>
                            {mine
                              ? <NumInput noStepper step={100} value={it.cash || ""} onChange={(v) => setMyItem(it.id, { cash: v })} />
                              : <span className="ro num">{it.cash ? (+it.cash).toLocaleString() : "–"}</span>}
                          </td>

                          <td>
                            {mine
                              ? <span className={"tag " + (it.overrides ? "edited" : "own")}>{it.overrides ? "수정됨" : "내 아이템"}</span>
                              : <span className="tag base">기본</span>}
                          </td>
                          <td className="rowbtns">
                            {/* 플렉스는 td 가 아니라 안쪽 래퍼에 준다 — td 를 flex 로 만들면 표 셀 박스에서 빠져
                                행 밑줄이 이 칸 앞에서 끊긴다. */}
                            <div className="btns">
                              {/* 수정본이면 '되돌리기'(그 행을 지우면 카탈로그 원본이 다시 보인다), 내가 만든 것이면 '삭제'. */}
                              {mine ? (
                                it.overrides
                                  ? <button className="mini" title="기본값으로 되돌리기" onClick={() => onRevertToCatalog(it.id)}>되돌리기</button>
                                  : <button className="del" title="삭제" onClick={() => delMyItem(it.id)}>×</button>
                              ) : (
                                <>
                                  <button className="mini" title="내 아이템으로 복사해서 수정" onClick={() => setEditing(it)}>수정</button>
                                  <button className="mini" title="이 목록에서 숨기기" onClick={() => onHideCatalogItem(it)}>숨기기</button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <div className="hint" style={{ marginTop: 4 }}>
                  아이콘은 이모지(🫐)로 입력하세요. 외부 이미지 불러오기를 잠시 중단해 기존 주소는 그대로 두고 📦로 표시합니다.
                </div>

                {hiddenItems.length > 0 && (
                  <>
                    <div className="subhead">숨긴 아이템 ({hiddenItems.length})</div>
                    <div className="chips">
                      {hiddenItems.map((h) => (
                        <span key={h._k} className="chip ghosted">
                          <IconView icon={h.icon} />{h.name}
                          <button className="mini" onClick={() => onRevertToCatalog(h.userRowId)}>다시 표시</button>
                        </span>
                      ))}
                    </div>
                  </>
                )}

                <div className="row-actions">
                  {/* 빈 이름으로 시작하므로 id 를 이름에서 유도하면 두 기기의 새 행이 같은 id 가 된다 → 여기서만 uid 를 준다.
                      (id 는 한 번 정해지면 바뀌지 않는다. 이름을 입력할 때 id 를 다시 계산하면 React key 가 바뀌어
                       입력 도중 리마운트로 포커스를 잃는다.) */}
                  <button className="btn sm" onClick={() => onAddMyItems([{ id: uid(), name: "", cash: "", mAllowed: true, icon: "", cat: "etc" }])}>+ 새 항목</button>
                  <button className="btn ghost sm" onClick={addTableRowsToList}>비교 중인 아이템 저장</button>
                </div>
              </div>
            )}
        </details>
        <CreditShop calc={c} splitPlan={splitPlan} selected={selected} settings={settings} setSettings={setSettings} items={items} />
        <details className="math-detail">
          <summary>계산 과정</summary>
          <p>{row ? "선택한 회차의 충전액은 " + row.amount.toLocaleString() + "캐시입니다." : "현재 실적에서 목표까지 " + c.remain.toLocaleString() + "캐시가 더 필요합니다."} 총비용은 1만 캐시당 비용에 {c.remain / 10000}을 곱한 뒤 원 단위로 반올림합니다. 화면에 표시된 단가는 이미 반올림한 값이라 직접 곱하면 몇 원 차이가 날 수 있어요.</p>
          <p>1만 캐시를 충전할 때 할인 {pct(c.effD * 100)}를 적용하면 {won(unitCost)}을 냅니다. 여기서 돌려받는 돈을 뺀 금액이 실비용입니다.</p>
          <p><b>선물식</b>　{won(unitCost)} − {won(c.giftRecovery)} = {won(c.gift)}</p>
          <p><b>메소마켓 · 크레딧 판매 전</b>　1만 메포로 {eok(10000 * settings.marketRatio / 1e8)} 메소를 사서 현금으로 바꿉니다.<br />
            {won(unitCost)} − {won(unitCost - c.market)} = {won(c.market)}</p>
          {c.creditMeso > 0 && <p>직접 구매 시 신규 크레딧으로 산 상품을 팔면 수수료를 뺀 {c.creditMeso.toLocaleString()} 메소를 받아요. 위 비용 비교는 이 금액을 입력한 메소 시세로 환산한 {won(c.creditMeso * c.s)}을 차감해요. 아래 개별 상품의 손익은 차감 전 기준이에요.</p>}
          {c.itemRows.map((r, i) => !r.empty && (
            <p key={items[i]._k ?? i}><b>{r.name}</b>　수수료 {c.feePct}%를 뺀 뒤 본전을 찾으려면 개당 {eok(r.breakEok)} 메소에 팔아야 합니다.
              {r.sellEok > 0 && <><br />개당 회수액 {won(r.recoveredItem)} · 회수율 {pct(r.recRate)} · <PlLabel p={r.profit} /></>}
            </p>
          ))}
          {items.length > 0 && <p>아이템은 개당 비용을 남은 실적에 비례해 계산합니다. 실제 구매 수량에 따라 총비용이 달라질 수 있어요.</p>}
          {items.length > 0 && items.every((it) => +it.cash > 0 && +it.sell > 0) &&
            <p>입력한 아이템을 한 개씩 사면 실적 {won(c.sumAch)} · <CostLabel n={c.sumCost} /></p>}
        </details>
        <details className="math-detail">
          <summary>{row && (selected + 1) + "회차 "}충전 계획과 크레딧</summary>
          <p>{c.remain.toLocaleString()}캐시 충전 · <CostLabel n={c.optTotal} /></p>
          {c.alloc.breakdown.map((b, i) => <p key={i}>{b.name}　{won(b.use)} 충전 ({b.points == null ? b.rate + "% 할인" : "적립 " + b.points.toLocaleString() + b.unit})</p>)}
          {c.alloc.leftover > 0 && <p>정가 충전 {won(c.alloc.leftover)}</p>}
          <p><b>메이플크레딧 적립 예상</b>　총 {Math.floor(c.creditTotal).toLocaleString()} 크레딧</p>
          <p>10캐시 이상 상품을 넥슨캐시로 직접 사면 {pct(c.creditRate * 100)}가 적립됩니다. 메포 지급 패키지도 선물하면 보내는 사람과 받는 사람 모두 적립되지 않습니다. 보유 메포 사용과 크레딧 전액 결제도 제외합니다. 청약철회가 가능한 상품은 캐시 보관함에서 인벤토리로 옮길 때, 불가능한 상품은 구매 즉시 적립됩니다.</p>
        </details>
      </div>
      {/* 기본 아이템 수정 = '내 아이템으로 복사' 안내를 거친다. 카탈로그는 운영자 소유라 직접 못 고친다. */}
      {editing && (
        <ItemEditModal
          item={editing}
          onCancel={() => setEditing(null)}
          onConfirm={(row) => { onOverrideCatalogItem(row); setEditing(null); }}
        />
      )}
    </div>
  );
}
