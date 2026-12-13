# 배포 전 대시보드 작업 — 계정 삭제 · 문의 내역 · 첨부 · 메일 알림

> 2026년 12월 13일 기준으로 회신 이메일 수집과 이용자 대상 답변 메일 발송을 중단했다.
> ③~④는 운영자에게 새 문의가 있다는 고정 문구를 보내는 경우에만 필요하다.
> 로그인 인증 메일과 직접 받은 개인정보 요청은 [메일 보관 절차](privacy-cleanup.md#mailbox)를 따른다.

---

## ① SQL 적용 (필수)

신규 환경은 `supabase/schema.sql`을 적용한다. 이미 첨부 동의와 만료 정리가 적용된 환경에서 이번 중단만 배포할 때는
두 번째 `BEGIN FEEDBACK CONSENT` 구간의 `public.feedback_validate()`만 교체하고, ④의 함수를 갱신한다.
이전 문의·동의 내역을 변경하거나 기존 이메일 열을 삭제하지 않는다.

| 대상 | 내용 |
|---|---|
| `feedback` 컬럼 | `status`(접수됨/확인 중/답변 완료/종료) · `reply` · `replied_at` · `attachments` · `updated_at` |
| `feedback` 정책 | 로그인 유저가 **본인 문의만** 조회(`feedback_select_own`) |
| `feedback` 트리거 | 클라이언트가 보낸 상태·답변은 무시하고 덮어씀 / 첨부 경로는 본인 폴더만 / 게스트 첨부 금지 |
| `feedback` 트리거 | `reply` 를 채우면 상태가 자동으로 `answered` + `replied_at` 기록 |
| Storage 버킷 | `feedback-attachments` (비공개, 5MB, 이미지만) + 본인 폴더·규약 경로만 업로드 + 시간당 20개 상한 + 본인 파일 삭제 |
| RPC | `delete_account_confirmed(uuid, boolean)` — 현재 계정과 화면에서 확인한 삭제 범위를 서버에서 대조 |

로컬 PostgreSQL 18 에 스텁을 세우고 **17개 항목을 실측**해 두었다(권한·트리거·탈퇴 시 남의 데이터 보존까지).

## ② 문의에 답변하는 법

대시보드 → **Table Editor → `feedback`** → 그 행의 **`reply`** 칸에 답변을 적고 저장하면 끝이다.

- 상태는 자동으로 **답변 완료**가 된다. 로그인 후 접수한 이용자는 ‘피드백 → 내 문의’에서 확인할 수 있다.
- 비로그인 문의에는 개별 회신할 수 없다. 기존에 받은 주소로도 발송하지 않는다.
- 답변 전에 "보고 있다"고 알리려면 `status` 를 `in_progress` 로 바꾼다.
- 답변하면서 바로 종료하려면 `reply` 를 채우고 `status` 를 `closed` 로 함께 지정한다(운영자 지정이 우선).

## ③ Resend 준비 (메일 알림용)

> ⚠️ **`WEBHOOK_SECRET` 은 필수다.** 이 함수는 `--no-verify-jwt` 로 배포되므로 그 헤더 검사가 유일한 문지기다.
> 설정하지 않으면 함수가 **아무 메일도 보내지 않고 500** 을 돌려준다(fail-closed).
> 예전 판은 경고만 찍고 통과시켰는데, 그러면 누구나 POST 하나로 **임의의 주소에 메일을 쏘는 릴레이**가 된다.

1. [resend.com](https://resend.com) 가입 → **API Keys** → 키 생성(`re_...`).
2. **도메인 인증**(권장): Domains → `maplemvpcalculator.com` 추가 → 안내된 DNS 레코드를 Cloudflare 에 추가.
   - 인증 전에는 샌드박스 발신 주소(`onboarding@resend.dev`)만 쓸 수 있고, **Resend 계정 소유자 본인에게만** 메일이 간다.
   - 발신 도메인을 인증해도 수신자는 운영자로 고정된다.

## ④ Edge Function 배포 + 웹훅 연결

```bash
npx supabase login
npx supabase link --project-ref upyuxwpoiyiyzidncibx
npx supabase secrets set \
  RESEND_API_KEY=re_xxx \
  FEEDBACK_NOTIFY_TO=yesfine13@gmail.com \
  RESEND_FROM="MVP 계산기 <onboarding@resend.dev>" \
  WEBHOOK_SECRET=아무거나_긴_난수
npx supabase functions deploy feedback-notify --no-verify-jwt
```

`--no-verify-jwt` 인 이유: 웹훅은 유저 JWT 없이 호출된다. 대신 `WEBHOOK_SECRET` 헤더로 막는다(아래).

그다음 대시보드 → **Database → Webhooks → Create a new hook**:

| 항목 | 값 |
|---|---|
| Name | `feedback-notify` |
| Table | `public.feedback` |
| Events | **Insert** |
| Type | HTTP Request → POST |
| URL | `https://upyuxwpoiyiyzidncibx.supabase.co/functions/v1/feedback-notify` |
| HTTP Headers | `Content-Type: application/json` , **`x-webhook-secret: 위에서 정한 난수`** |

동작:
- **Insert** 시 운영자(`FEEDBACK_NOTIFY_TO`)에게 접수 사실만 알린다. 문의 데이터는 Resend에 전달하지 않는다.
- 2026년 12월 13일 운영 웹훅에서 **Update** 구독을 해제했다. 신규 접수만 구독한다. 이전 구성이 Update를 보내더라도 함수가 무시한다.
- 첨부가 있는 새 문의에만 `consent_version`을 `privacy-v2`로 기록한다. 구 버전이 이메일을 포함해 접수하면 DB가 `feedback_email_paused`로 거절한다. 새로고침 후 주소 없이 다시 접수한다.
- 회신 기능을 재개하기 전에는 아래 운영 설정을 다시 대조한다. 현행·예정 방침과 동의 화면을 함께 고치고 새 동의를 받아야 한다. 과거 동의를 다른 조건의 발송에 사용하지 않는다.

### 2026년 12월 13일 확인한 메일 경로

| 용도 | 운영 설정 | 설정 변경 시 확인할 내용 |
|---|---|---|
| 운영자 새 문의 알림 | Resend에서 `maplemvpcalculator.com` 도메인 인증 완료. 도쿄 리전, Transactional Free. 열람·클릭 추적 미설정, 수신 기능 꺼짐 | [발송 지역](https://resend.com/docs/dashboard/domains/regions)과 [미국 저장 및 보관 기간](https://resend.com/security/gdpr/)을 구분한다. 메일·로그 30일, 백업 7일. 이용자 데이터는 알림 내용에 추가하지 않는다. |
| 이메일 로그인 | Supabase Auth의 사용자 지정 SMTP가 켜져 있다. Gmail의 `smtp.gmail.com` 포트 465로 발송한다. 별도의 Send Email 훅은 없다. 링크 유효기간은 3,600초다. | 로그인 링크와 발송 사본의 처리 기간을 구분한다. [메일함 확인 기준](privacy-cleanup.md#mailbox)에 따라 사본을 점검한다. 제공자나 만료 시간을 바꾸면 로그인 안내, 공지 및 현행·시행 예정 방침도 함께 변경한다. |

메일 발송이 실패해도 함수는 200 을 돌려준다(웹훅 무한 재시도 방지). 실패 사유는
대시보드 → Edge Functions → `feedback-notify` → **Logs** 에서 본다.

---

## 확인 방법 (배포 후 5분)

1. 로그인 → 피드백 → **문의하기**: 이미지 1~2장 붙여 전송 → "잘 전달됐어요".
2. **내 문의** 탭: 방금 문의가 **접수됨** 배지로 보이고, 펼치면 첨부 이미지가 보인다.
3. 메일함: "[MVP 계산기] 새 문의" 도착(④까지 했다면).
4. Table Editor 에서 그 행의 `reply` 를 채운다 → 앱의 내 문의가 **답변 완료**로 바뀌고 답변이 보인다.
5. 격리된 테스트 계정의 탈퇴 결과는 아래 시행일별 삭제 범위에 맞춰 확인한다.

## 한계 · 알아둘 것

- **게스트 문의는 '내 문의'에 안 나온다.** 주인을 증명할 방법이 없어서다(앱이 그렇게 안내한다).
- **게스트는 이미지 첨부 불가.** 익명 업로드를 열면 스토리지 남용의 문이 된다.
- **영상은 받지 않는다.** 무료 스토리지 1GB 를 몇 개로 채운다(이미지 5MB × 5장).
- 첨부는 비공개 버킷이라 **메일에 링크를 넣어도 열리지 않는다.** 대시보드에서 본다
  (Storage → `feedback-attachments` → 해당 유저 폴더). **답변 전에 미리 봐 둘 것** — 아래 이유로 사라질 수 있다.
- **유저는 자기 첨부를 지울 수 있다.** 전송 실패로 남은 고아 파일을 정리하고, 탈퇴 시 실물 파일을
  실제로 파기하려면 그 권한이 필요하다(SQL 로 행만 지우면 파일은 백엔드에 남는다).
  대가로, 이미 보낸 문의의 첨부도 유저가 지울 수 있다 — 자기 데이터를 지울 권리를 더 무겁게 봤다.
- 탈퇴 시 첨부를 정리한다. 2027년 1월 13일 0시(한국 시간) 이전에는 계정과 문의의 연결을 끊고 이후에는 계정에 연결된 문의와 답변도 삭제한다. 예전 화면에서 확인한 삭제 범위가 서버 기준과 다르면 요청을 중단한다.

### 만료와 첨부 정리

[운영 절차](privacy-cleanup.md)를 따른다. 소유자 열 하나만 비어 있어도 다른 계정이나 문의에서 사용하는 첨부일 수 있다. 삭제 대상은 DB와 Storage 양쪽을 대조한다.
