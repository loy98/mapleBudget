# 동기화 · 백엔드 — useCloudSync + Supabase

동기화 로직은 **`src/lib/useCloudSync.js` 훅에 응집**(2026-07 리팩터로 App.jsx에서 추출). 동기화 관련 수정은 App이 아니라 이 훅을 본다. **fragile → 변경 시 반드시 빌드+런타임+Codex 2단계 검증.**

## 백엔드: Supabase
- **인증**: Google OAuth + 이메일 매직링크. `redirectTo/emailRedirectTo = window.location.origin` (도메인 바꾸면 Supabase Auth의 Site URL·Redirect URLs 갱신 필수, [infra-and-ops.md](infra-and-ops.md)).
- **테이블 `user_data`** (사용자당 1행): `user_id`(PK, auth.users), `calc`/`my_items`/`ledger`(JSONB), `updated_at`(트리거 자동 갱신). **RLS**: `FOR ALL to authenticated using(auth.uid()=user_id) with check(auth.uid()=user_id)` → SELECT/INSERT/UPDATE/DELETE 전부 본인 행만, user_id 위조 불가, anon 접근 차단. (실측 확인됨.)
- **테이블 `app_config`** (id=1, `config` JSONB): 시세성 공용 설정. **RLS**: `for select using(true)`만(anon 포함 읽기), 쓰기 정책 없음 → 클라이언트 수정 불가, 대시보드(service role)로만. DDL·시드는 `supabase/schema.sql`.
- **공개키**(publishable/anon)만 `.env` 커밋(브라우저 노출 정상, 보안은 RLS). service key 등 시크릿 커밋 금지.

## cloud.js (얇은 API + 순수 병합)
- Google과 이메일을 지원한다. 일반 로그아웃은 현재 기기에서만 진행하고 성공 후 계정 캐시를 정리한다. 로그인 복귀 오류는 `authReturn.js`에서 취소·만료·기타 오류로 구분해 안내한다.
- 데이터: `fetchUserData(uid)`(updated_at 포함 select), `writeUserData(uid, {calc,my_items,ledger}, expectedUpdatedAt)`.
  - **낙관적 동시성 제어**: 서버가 트리거로 채우는 `updated_at` 이 버전이다. 내가 마지막으로 본 버전일 때만
    `update ... where user_id=? and updated_at=?` 가 성립하고, 그 사이 누가 썼으면 0행 → `{conflict:true}`.
    행이 없다고 알고 있으면(`expectedUpdatedAt=null`) INSERT 시도, 경쟁하면 23505 → conflict.
  - 충돌하면 최신 서버 행을 읽고 `mergeForUpload`로 병합한 뒤 최대 5회 다시 시도한다. `lastSeenRef`에는 서버 행과 버전을 함께 보관한다.
  - `mergeChanges.js`는 기준본과 양쪽 필드를 비교한다. 한쪽만 편집한 값은 살리고 양쪽이 같은 필드를 다르게 바꿨을 때만 선택을 요청한다. 분할 주기와 회차 금액, 목표 등급과 목표 실적은 각각 한 쌍으로 처리한다. ‘내 기록 사용’과 직접 입력한 실적은 따로 보존한다. 충전 목록과 계산기 아이템 배열은 각각 한 단위로 비교한다.
  - 무조건 upsert 였을 때는 오래된 스냅샷을 든 탭이 다른 탭의 거래와 삭제 표식을 통째로 덮어썼다.
- 공용 설정은 게스트도 조회한다. 실패 시 코드 기본값을 사용하며 응답을 기다리는 동안 직접 바꾼 시세는 일반 기본값으로 덮지 않는다.
- `mergeSnapshots`는 최초 로그인에서 거래와 내 아이템의 합집합을 구한다. 양쪽 아이템 후보를 각각 삭제 시각과 비교한 다음 같은 ID의 우선순위를 정한다. 기기 설정을 선택해도 서버에만 있던 아이템은 유지한다.

## useCloudSync 훅 — 반환 `{session, syncState, chargeOptions, catalog, conflictPrompt, rules, ruleHistory, ...}`
입력: 계산기 state + 안정 세터(`setCalcState/setMyItems/setLedger`). 이펙트:
1. **세션 구독** — 첫 콜백=auth 해석(`authResolved`).
2. **app_config 로드** — `chargeOptions`(드롭다운, 즉시 반영)·`appConfig` 세팅.
3. **시세 기본값 적용** — auth 해석 후 '저장 이력 없는 게스트'에게만 1회. `configRatePatch`(공유 키 목록 `CONFIG_RATE_KEYS`). **아이템은 여기서 안 다룬다**(카탈로그는 유저 데이터로 복사되지 않는다).
4. **force 적용** — `appConfig.force` 배열의 키를 모든 유저에게 덮어씀(시세 스칼라만). 컨텍스트('__guest__'/userId)별 '데이터 정착 후' 1회. 정착 신호=게스트 `authResolved`/로그인 `syncedUserRef===userId`. **`defaultItems`는 force 대상이 아니다** — 아래 '아이템 소유권' 참고.
4b. **구 아이템 마이그레이션** — `planItemMigration`(멱등). `my_items`에 남은 **기본값 순수 복사본**(값이 카탈로그와 같은 행)만 삭제 표식과 함께 제거하고, 나머지엔 `origin:"user"`를 찍어 보존. 정착 후 컨텍스트별 1회.
5. **최초 로그인 동기화** — 조회 실패 시 2초부터 최대 60초 간격으로 재시도하며 온라인 복귀 시 대기 중인 재시도를 즉시 실행한다. 첫 조회가 끝나기 전에는 로그아웃 확인을 받는다. 최초 동기화 완료 표시는 첫 업로드가 성공한 뒤 남긴다.
6. **디바운스 업로드**(800ms) + **탭 숨김 플러시**(visibilitychange) — 둘 다 `runUpload(uid)` 단일 러너 공유.

## 동기화 불변식 (깨면 데이터 꼬임 — 절대 유지)
1. **단일 in-flight 직렬화** — `upsertingRef`. 외부에서 리셋 금지(계정 전환 복구는 `syncNonce` 재예약으로).
2. **교차 계정 write 차단** — 각 upsert write 직전 `liveUserIdRef.current === 캡처 uid`. 불일치면 `aborted` 후 성공 처리 스킵(중단을 성공으로 오인 금지).
3. **최초 로그인 마커 1회** — `pendingCloudSyncMarkRef`, 첫 업로드 성공 후에만 `markCloudSynced`. 새로고침엔 프롬프트 안 뜸.
4. **계정 전환 재예약** — 업로드 중 계정 바뀌면 finally에서 `syncNonce++`(직렬화 유지한 채 새 계정 업로드 트리거).
5. **force 정착은 ref로** — `syncedUserRef`(실제 데이터 로드 완료), cloudReady state의 stale read 회피.
6. **`runUpload`는 `useCallback([])`** — refs+안정 setter만 읽어 안정 identity(이펙트 deps에 포함해도 재실행 없음), do-while dirty-retry로 플러시 중 변경도 소비.
7. **렌더 본문에서 `dataRef.current`·`liveUserIdRef.current` 갱신**(의도적) — async 콜백만 읽어 '항상 최신값' 필요, 파생값 재기록이라 StrictMode에 idempotent. useEffect로 옮기면 stale 창 생김.

## 아이템 소유권 — 카탈로그(운영자) / 내 아이템(유저)

예전엔 기본 아이템과 유저 추가 아이템이 `my_items` 배열 하나에 섞여 있었다. 그래서 운영자가 기본값을 고치려면
그 배열을 통째로 덮어쓰는 수밖에 없었고(`force: ["defaultItems"]`), **그 덮어쓰기가 유저가 추가한 아이템을
삭제 표식도 없이 지웠다(2026-07-14 실제 사고).** 이제 소유자가 다르면 저장소도 다르다.

| | 저장소 | 소유자 |
|---|---|---|
| 카탈로그(기본 아이템) | `app_config.defaultItems` | 운영자. 유저 데이터로 **복사하지 않는다** |
| 내 아이템 | `user_data.my_items` | 유저. 운영자는 건드리지 않는다 |

화면 목록은 `lib/items.js` `composeItems(catalog, myItems)`가 만든다(같은 **이름**이면 내 것이 카탈로그를 가림).

**새 동기화 규칙을 만들지 않는다** — 숨김·수정본을 전부 `my_items`의 '행'으로 표현해 기존 합집합 병합·tombstone·`at` 순서를 그대로 쓴다:

| 동작 | 표현 |
|---|---|
| 기본값 수정 | 같은 이름의 행 추가(`origin:"user"`) → 카탈로그를 가림. "수정됨" 배지 |
| 숨기기 | `hidden:true` 행 추가 |
| 되돌리기 / 숨김해제 | **그 행을 삭제**(`deleteMyItem`) → 카탈로그 원본이 다시 보임 |

- `origin:"user"` 는 마이그레이션 가드다. 없으면 유저 수정본(카탈로그와 같은 이름을 갖는 게 정상)이 다음 로드에 지워진다.
- `planItemMigration`은 **값이 같은 순수 복사본만** 지운다(`cash`/`mAllowed`/`cat`/`icon` 비교 — `differsFromBase`).
  하나라도 다르면 '수정됨'으로 살린다 — 지우는 건 되돌릴 수 없고 배지는 되돌릴 수 있다.
- 카탈로그 이름은 trim·중복제거(`validCatalog`), 매칭은 양쪽 trim(`matchKey`)으로 비교만 한다(저장 이름은 불변 — id가 거기서 유도된다).

## app_config 운영 (재배포 없이 수정)
기존 사용자의 시세를 보존하려면 먼저 Supabase SQL Editor에서 [시세 강제 적용 해제 SQL](../../supabase/app_config-2026-12-user-rates.sql)을 실행한다.
`force` 배열에서 `mesoRate`, `giftRatio`, `giftCashQuote`, `marketRatio`만 제거하며 다른 항목과 공용 시세는 유지한다. 이미 덮어쓴 개인 시세는 복구되지 않는다.

아래 예시는 시세 강제 적용이 해제된 경우에만 저장 이력이 없는 새 게스트의 기본 시세를 바꾼다. 갱신이 0행이면 `force` 배열과 현재 시세를 확인한다.
```sql
update public.app_config
set config = jsonb_set(config, '{mesoRate}', '3200'::jsonb),
    updated_at = now()
where id = 1
  and jsonb_typeof(config->'force') = 'array'
  and not ((config->'force') ?| array['mesoRate', 'giftRatio', 'giftCashQuote', 'marketRatio'])
  and config->'mesoRate' is distinct from '3200'::jsonb
returning id, config->'mesoRate' as meso_rate, updated_at;
```
`chargeMethods`, `rules`, `defaultItems`는 모든 사용자에게 새로고침 시 반영된다. 카탈로그를 바꿀 때도 `force`에 `defaultItems`를 추가하지 않는다.
상세 [/CLAUDE.md](../../CLAUDE.md), 메모리 `app-config-db`.

## 적용 범위
- 동기화한 계정의 미전송 편집은 `mvpPendingEdits_v1`에 변경 전 값도 보관한다. 수정한 기존 거래와 아이템 행, 변경한 경우의 계산기 설정만 남긴다. 새로고침 후 이 값을 비교 기준으로 사용한다. 저장 성공과 로그아웃 시 정리하며, 백업 복원 시에는 복원한 항목의 기준만 지운다.
- 새 행은 양쪽에서 합치고 삭제 표식은 수정에 우선한다. 브라우저가 저장을 거부하거나 비교 기록이 없는 구버전에서 이미 변경한 내용은 이전 값을 판단할 수 없다.
