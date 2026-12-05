// Worker phục vụ trang thiệp (file tĩnh) + cổng /api nối với Google Apps Script.
// Trang thiệp chỉ gọi "/api" cùng tên miền, link /exec và mã bí mật nằm ở đây, không lộ ra trang.
// Cần 2 Secret trong Cloudflare: APPS_SCRIPT_URL (link /exec) và SECRET (mã dùng chung với Apps Script, chỉ gồm A-Z a-z 0-9 _ -).
const clip = (v, n) => String(v == null ? "" : v).slice(0, n);
const json = (o, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // 1) Trang thiệp và các file tĩnh (index.html, og-image.jpg, ảnh, nhạc...)
    if (url.pathname !== "/api" && url.pathname !== "/api/telegram") return env.ASSETS.fetch(request);

    if (!env.APPS_SCRIPT_URL) return json({ status: "error", message: "Chưa cấu hình APPS_SCRIPT_URL" }, 500);

    // 2) Tin nhắn từ bot Telegram
    if (url.pathname === "/api/telegram") {
      if (request.method !== "POST") return new Response("ok");
      if (!env.SECRET || request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.SECRET) {
        return new Response("forbidden", { status: 403 });
      }
      let upd;
      try { upd = await request.json(); } catch (_) { return new Response("bad request", { status: 400 }); }
      ctx.waitUntil(forward(env, upd).catch(() => {}));
      return new Response("ok", { status: 200 });          // trả lời Telegram ngay -> không bị gửi lại
    }

    // 3) Tra tên khách theo mã: GET /api?code=...
    if (request.method === "GET") {
      const code = clip(url.searchParams.get("code"), 40);
      if (!code) return json({ status: "ok" });
      try {
        const qs = new URLSearchParams({ code, secret: env.SECRET || "" });
        const r = await fetch(`${env.APPS_SCRIPT_URL}?${qs}`, { redirect: "follow" });
        if (!r.ok) return json({ status: "error", message: "Upstream error" }, 502);
        const data = await r.json();
        return json(data);
      } catch (_) {
        return json({ status: "error", message: "Invalid upstream response" }, 502);
      }
    }

    // 4) Xác nhận tham dự từ trang thiệp: POST /api (chỉ nhận từ chính trang này)
    if (request.method === "POST") {
      const sameSite = request.headers.get("Origin") === url.origin || request.headers.get("Sec-Fetch-Site") === "same-origin";
      if (!sameSite) return json({ status: "forbidden" }, 403);
      let d;
      try { d = JSON.parse(await request.text()); } catch (_) { return json({ status: "error" }, 400); }
      const name = clip(d.name, 60).trim();
      if (!name) return json({ status: "error", message: "Thiếu tên" }, 400);
      try {
        const r = await forward(env, {
          code: clip(d.code, 40),
          from: clip(d.from, 40),
          name,
          status: d.status === "Tham gia" ? "Tham gia" : "Vắng mặt",
          message: clip(d.message, 500),
        });
        if (!r.ok) return json({ status: "error", message: "Upstream error" }, 502);
        const data = await r.json();
        return json(data, data && data.status === "success" ? 200 : 502);
      } catch (_) {
        return json({ status: "error", message: "Upstream failed" }, 502);
      }
    }
    return new Response("ok");
  },
};

function forward(env, obj) {
  return fetch(env.APPS_SCRIPT_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...obj, secret: env.SECRET || "" }),
    redirect: "follow",
  });
}
