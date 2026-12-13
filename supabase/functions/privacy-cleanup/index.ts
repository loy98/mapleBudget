import { createClient } from "npm:@supabase/supabase-js@2.110.0";

// cron이 만든 일회성 요청을 DB에서 확인한다. 호출자가 보낸 본문으로 모드나 파일을 정하지 않는다.
Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response(null, { status: 405 });
  const ticket = req.headers.get("x-cleanup-ticket") ?? "";
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(ticket)) {
    return new Response(null, { status: 403 });
  }

  try {
    const key = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default
      ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const client = createClient(Deno.env.get("SUPABASE_URL")!, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await client.rpc("claim_feedback_cleanup", { p_ticket: ticket });
    if (error) throw new Error("lookup");
    if (!data) return new Response(null, { status: 403 });
    if (data.dryRun === true) return Response.json({ dryRun: true, candidates: data.candidates });
    if (data.dryRun !== false || !Array.isArray(data.paths)) throw new Error("invalid job");

    let removed = 0;
    const bucket = client.storage.from("feedback-attachments");
    for (let i = 0; i < data.paths.length; i += 20) {
      const result = await bucket.remove(data.paths.slice(i, i + 20));
      if (!result.error) removed += result.data?.length ?? 0;
    }
    const pending = data.paths.length - removed;
    return Response.json({ removed, pending }, { status: pending ? 503 : 200 });
  } catch {
    return Response.json({ error: "cleanup_failed" }, { status: 503 });
  }
});
