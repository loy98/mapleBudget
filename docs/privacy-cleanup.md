# 문의와 첨부 보관 기한 관리

문의는 접수 후 만 1년이 지나면 정리한다. 상태를 `closed`로 바꾸는 것만으로 삭제되지 않는다. 2027년 1월 13일 0시(한국 시간)부터 탈퇴를 별도 확인한 계정의 연결된 문의·답변은 탈퇴할 때 삭제한다. 그전에 탈퇴해 계정 연결이 해제된 문의와 비회원 문의에는 소급하지 않는다.

## 적용 순서

1. 신규 설치에는 `supabase/schema.sql`을 사용한다. 기존 설치에서는 그 파일에서 `BEGIN FEEDBACK CONSENT` 두 구간과 `BEGIN ACCOUNT CUTOFF` 한 구간을 각 END 표시까지 순서대로 적용한다. 기존 문의는 동의 버전을 비워 둔다. 앱은 선택 자료 제출에만 버전을 전송한다.
2. 프로젝트 주소와 Storage의 비공개 버킷 `feedback-attachments` 버전 관리 비활성 상태를 확인한다. `supabase/privacy-cleanup.sql`의 예약 호출 주소는 운영 프로젝트 전용이다. 다른 환경에서는 반드시 해당 환경의 주소로 교체한다.
3. 해당 SQL을 적용하고 `supabase functions deploy privacy-cleanup --project-ref upyuxwpoiyiyzidncibx --no-verify-jwt`로 배포한다. Supabase 플러그인에서는 이 함수에만 `verify_jwt: false`를 지정한다. 이 함수는 DB에서 한 번만 발급·소모하는 2분 만료 요청을 인증한다. 실행 여부와 경로는 DB가 결정한다. 브라우저에는 실행 권한이 없다.
4. `select feedback_private.dispatch_cleanup(true);`로 모의 실행한다. 반환된 번호로 `select status_code, content from net._http_response where id = <번호>;`를 실행해 HTTP 200, dryRun 및 후보 건수를 확인한다. `select count(*) from public.feedback where created_at + interval '1 year' <= now();`로 다음 주기 만료 건수도 확인한다.
5. 결과를 검토한 뒤 `supabase/privacy-cleanup-cron.sql`로 실제 정리를 시작한다. 통계 정리는 `supabase/calculator-analytics.sql`과 `supabase/calculator-analytics-cron.sql`로 별도 설치한다.

## 실행 확인과 중지

- `expire-feedback-records`가 5분마다 만료 문의와 1시간이 지난 전송 제한 기록을 정리한다. `remove-feedback-files`는 그 1분 뒤부터 5분마다 실행한다. 두 작업은 Cron 대시보드에서 각각 중지할 수 있다.
- 파일은 다른 문의에서 참조하지 않는 경우만 대상이다. 삭제한 문의의 첨부, 탈퇴 후 남은 파일, 1년 지난 미연결 업로드를 최대 200개씩 Storage API로 정리한다. 실패한 파일은 다음 실행에서 다시 확인한다. Storage 메타데이터만 직접 삭제하지 않는다.
- Cron 성공은 요청 접수를 의미한다. Edge 응답의 HTTP 상태와 `pending`도 확인한다. 503이 이어지면 Storage 상태와 함수 실행 기록을 점검한다. 이전 메일함과 별도 백업 사본은 이 작업의 범위에 들어가지 않는다.
- 격리 DB에서만 `supabase/tests`를 실행한다. 스텁과 스키마 적용 후 01을 검증한다. 02는 별도 빈 DB에 스텁, 스키마와 정리 SQL(pg_net 설치문 생략)을 적용해 검증한다. 03은 통계 SQL 적용 후 검증한다.

<a id="mailbox"></a>

## 운영자 메일함의 별도 보관 절차

앱의 탈퇴·만료 작업에는 Gmail과 따로 내려받은 사본이 포함되지 않는다. 운영자가 직접 확인한다.
업무와 개인 메일이 섞여 있으면 발신자나 제목만으로 일괄 삭제하지 않는다.

| 대상 | 보관 종료 기준과 확인 방법 |
|---|---|
| 로그인 링크 발송 사본 | Supabase에서 설정한 링크 유효기간은 발급 후 최대 1시간이다. 링크가 만료되어도 Gmail의 발송 사본은 남는다. 발송함을 매일 점검해 만료된 불필요한 사본을 즉시 정리한다. 인증 링크를 복사하거나 별도 기록하지 않는다. |
| 운영자에게 직접 보낸 문의·권리 요청과 회신 | 처리 결과를 알리고 후속 처리가 끝난 때에 원문·발송본·첨부·별도 다운로드를 함께 정리한다. 매주 미처리 건과 남은 사본도 확인한다. |
| 과거 접수 알림과 이전 메일 | 문의 본문이나 주소가 포함된 과거 사본부터 확인한다. 계정 삭제나 개별 삭제 요청을 받으면 해당 사본도 확인한다. 목적이 끝났으면 앱의 1년 만료까지 기다리지 않는다. |

별도 보존 의무가 있는 자료는 근거와 종료일을 확인해 구분하고 기간이 끝나면 파기한다.
정리 기록에는 점검일, 분류, 건수와 보존 예외의 사유·기한만 남긴다.
보관처리나 라벨 제거는 삭제가 아니다. 삭제 후 [Gmail 휴지통](https://support.google.com/mail/answer/7401?hl=ko)에서 최대 30일간 복구할 수 있다.
영구 삭제가 필요한 경우에도 대상만 개별 확인한다. 복구할 수 없는 전체 휴지통 비우기나 무인 삭제 필터는 사용하지 않는다.
