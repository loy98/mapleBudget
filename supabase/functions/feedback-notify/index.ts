// feedback-notify · 피드백 메일 알림 (Supabase Edge Function, Deno)
//
// feedback INSERT 때만 운영자에게 고정된 접수 알림을 보낸다.
// 기존 문의의 답변을 포함한 UPDATE에는 메일을 보내지 않는다.
//
// 메일 발송은 Resend(https://resend.com) REST API. 시크릿은 전부 환경변수로 받는다 —
// 저장소에는 절대 키를 두지 않는다.
//
// 환경변수(대시보드 → Edge Functions → Secrets):
//   RESEND_API_KEY      필수. Resend API 키.
//   FEEDBACK_NOTIFY_TO  필수. 운영자 수신 주소.
//   RESEND_FROM         선택. 기본 "MVP 계산기 <onboarding@resend.dev>".
//                       ⚠ 샌드박스 발신(onboarding@resend.dev)은 **Resend 계정 소유자에게만** 보낼 수 있다.
//   WEBHOOK_SECRET      **필수.** 웹훅 헤더 x-webhook-secret 과 대조한다. 없으면 함수는 아무 일도 하지 않는다
//                       (fail-closed). 이 함수는 --no-verify-jwt 로 배포되므로, 이 검사가 유일한 문지기다.

interface WebhookPayload {
  type: "INSERT" | "UPDATE" | "DELETE";
  table: string;
  record: object | null;
}

const env = (k: string) => Deno.env.get(k) ?? "";

async function notifyAdmin() {
  const to = env("FEEDBACK_NOTIFY_TO");
  if (!to) throw new Error("FEEDBACK_NOTIFY_TO 가 설정되지 않았습니다");
  const key = env("RESEND_API_KEY");
  if (!key) throw new Error("RESEND_API_KEY 가 설정되지 않았습니다");
  const from = env("RESEND_FROM") || "MVP 계산기 <onboarding@resend.dev>";
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to, subject: "[MVP 계산기] 새 문의", text: "새 문의가 접수되었습니다." }),
  });
  if (!res.ok) throw new Error("메일 서버 요청 실패");
}

// 시크릿 비교는 이르게 빠져나오지 않는다(문자 단위 조기 반환은 타이밍 정보를 흘린다).
function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

Deno.serve(async (req) => {
  // 웹훅 외의 호출을 막는다. **fail-closed**: 시크릿이 없으면 아무 일도 하지 않는다.
  const secret = env("WEBHOOK_SECRET");
  if (!secret) {
    console.error("[feedback-notify] WEBHOOK_SECRET 미설정 — 알림을 보내지 않습니다(설정 후 재배포할 것)");
    return new Response("misconfigured", { status: 500 });
  }
  // 길이가 달라도 상수 시간에 가깝게 비교한다(타이밍으로 시크릿을 재구성하는 것을 어렵게).
  if (!timingSafeEqual(req.headers.get("x-webhook-secret") ?? "", secret)) {
    return new Response("forbidden", { status: 403 });
  }

  let body: WebhookPayload;
  try {
    body = await req.json();
  } catch {
    return new Response("bad request", { status: 400 });
  }
  if (body?.table !== "feedback" || body.type !== "INSERT" || !body.record) {
    return new Response("ignored", { status: 200 });
  }

  try {
    await notifyAdmin();
    return new Response("notified:admin", { status: 200 });
  } catch {
    console.error("[feedback-notify] 메일 발송 실패");
    // 200 을 돌려준다: 메일 실패로 웹훅이 재시도를 반복해도 이미 저장된 문의가 달라지지 않는다.
    // 실패는 함수 로그(대시보드 → Edge Functions → Logs)에서 확인한다.
    return new Response("mail-failed", { status: 200 });
  }
});
