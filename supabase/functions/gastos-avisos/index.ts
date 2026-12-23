// Supabase Edge Function "gastos-avisos": manda las notificaciones de la app de gastos.
// - La llama la base (supabase/17-avisos.sql) con el header x-avisos-secret cuando alguien anota algo.
// - Desde la app, con la sesión iniciada y { test: true }: manda un aviso de prueba a esa persona.
// No necesita secretos: las claves están en gastos_avisos_config y se crean solas la primera vez.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import webpush from "npm:web-push@3.6.7";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
function reply(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

async function config(sb) {
  const read = async () => {
    const { data, error } = await sb.from("gastos_avisos_config").select("*").single();
    if (error) throw error;
    return data;
  };
  const c = await read();
  if (c.vapid_public) return c;
  const k = webpush.generateVAPIDKeys();
  await sb.from("gastos_avisos_config").update({ vapid_public: k.publicKey, vapid_private: k.privateKey })
    .eq("id", true).is("vapid_public", null);
  return await read();
}

async function send(sb, sub, payload) {
  try {
    await webpush.sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      payload, { TTL: 86400, urgency: "high" }
    );
    return true;
  } catch (e) {
    // El dispositivo ya no existe (desinstalaste la app o borraste los permisos): se olvida.
    if (e && (e.statusCode === 404 || e.statusCode === 410)) await sb.from("gastos_push").delete().eq("id", sub.id);
    console.error("push", e && e.statusCode, e && (e.body || e.message));
    return false;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const sb = createClient(Deno.env.get("SUPABASE_URL"), Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
    { auth: { persistSession: false } });
  let body = {};
  try { body = (await req.json()) || {}; } catch (_) { /* sin cuerpo */ }

  let items, tag;
  const conf = await config(sb);
  if (body.test) {
    const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u, error } = await sb.auth.getUser(token);
    if (error || !u || !u.user) return reply({ error: "Sesión no válida" }, 401);
    items = [{ user_id: u.user.id, title: "✓ Los avisos funcionan", body: "Así te va a llegar lo que anoten y te corresponda." }];
    tag = "prueba";
  } else {
    if (req.headers.get("x-avisos-secret") !== conf.hook_secret) return reply({ error: "no autorizado" }, 401);
    items = Array.isArray(body.items) ? body.items : [];
    tag = body.tag;
  }

  webpush.setVapidDetails("https://finanzas-personales-38q.pages.dev", conf.vapid_public, conf.vapid_private);
  let sent = 0, devices = 0;
  for (const it of items) {
    const { data: subs, error } = await sb.from("gastos_push").select("*").eq("user_id", it.user_id);
    if (error) return reply({ error: error.message }, 500);
    const payload = JSON.stringify({ title: it.title, body: it.body, tag });
    for (const s of subs || []) { devices++; if (await send(sb, s, payload)) sent++; }
  }
  return reply({ sent, devices });
});
