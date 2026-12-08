// 병력정리 「3개월 이내」 진단명 후보 찾기
// 약품코드(투약이력 엑셀의 "약품코드" = 심평원 제품코드) →
//   1) 건강보험심사평가원_약가기준정보조회서비스 getDgamtList  : 제품코드 → 주성분코드(gnlNmCd)
//   2) 건강보험심사평가원_의약품사용정보조회서비스 getCmpnSickList1.2 : 성분코드 → 상병별 사용량(st3SickSym, st3SickSymNm)
// 공공데이터포털 키는 Supabase → Edge Functions → Secrets 의 DATA_GO_KR_KEY 에 넣는다(브라우저에는 노출되지 않음).
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });

function keyParam(): string {
  const k = (Deno.env.get("DATA_GO_KR_KEY") || "").trim();
  if (!k) return "";
  return k.includes("%") ? k : encodeURIComponent(k); // 인코딩 키/디코딩 키 어느 쪽을 넣어도 되게
}
// JSON/XML 어느 쪽으로 와도 item 목록을 뽑는다
function itemsOf(text: string): Record<string, string>[] {
  try {
    const j = JSON.parse(text);
    const out: Record<string, string>[] = [];
    const walk = (o: any) => {
      if (!o || typeof o !== "object") return;
      if (Array.isArray(o)) { o.forEach(walk); return; }
      if ("gnlNmCd" in o || "st3SickSym" in o || "mdsCd" in o) { out.push(o); return; }
      Object.values(o).forEach(walk);
    };
    walk(j);
    return out;
  } catch (_) { /* XML */ }
  const out: Record<string, string>[] = [];
  const re = /<item>([\s\S]*?)<\/item>/g;
  let m;
  while ((m = re.exec(text))) {
    const o: Record<string, string> = {};
    const fr = /<([A-Za-z0-9]+)>([\s\S]*?)<\/\1>/g;
    let f;
    while ((f = fr.exec(m[1]))) o[f[1]] = f[2].replace(/<!\[CDATA\[|\]\]>/g, "").trim();
    if (Object.keys(o).length) out.push(o);
  }
  return out;
}
function apiError(text: string): string {
  const m = /<returnAuthMsg>([^<]+)<|<resultMsg>([^<]+)</.exec(text);
  const code = /<resultCode>([^<]+)</.exec(text);
  if (code && code[1] !== "00" && m) return (m[1] || m[2] || "").trim();
  if (m && m[1]) return m[1].trim();
  return "";
}
async function call(url: string) {
  const r = await fetch(url);
  const t = await r.text();
  return { ok: r.ok, text: t };
}

let cachedYm = ""; // 자료가 있는 가장 최근 진료년월(인스턴스가 살아있는 동안 기억)
function ymBack(n: number) { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - n); return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}`; }

async function gnlOf(key: string, mdsCd: string) {
  const u = `https://apis.data.go.kr/B551182/dgamtCrtrInfoService1.2/getDgamtList?ServiceKey=${key}&numOfRows=10&pageNo=1&_type=json&mdsCd=${encodeURIComponent(mdsCd)}`;
  const r = await call(u);
  const it = itemsOf(r.text).find((x) => x.gnlNmCd);
  if (!it) { const e = apiError(r.text); if (e) throw new Error("약가기준정보: " + e); return null; }
  return { gnlNmCd: String(it.gnlNmCd), itmNm: String(it.itmNm || "") };
}
async function sickOf(key: string, gnlNmCd: string, ym: string) {
  const u = `https://apis.data.go.kr/B551182/msupUserInfoService1.2/getCmpnSickList1.2?ServiceKey=${key}&numOfRows=100&pageNo=1&_type=json&diagYm=${ym}&gnlNmCd=${encodeURIComponent(gnlNmCd)}&insupTp=0&cpmdPrscTp=02`;
  const r = await call(u);
  const items = itemsOf(r.text).filter((x) => x.st3SickSym);
  if (!items.length) { const e = apiError(r.text); if (e && !/NODATA|자료가 없|데이터.*없/i.test(e)) throw new Error("의약품사용정보: " + e); }
  return items;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const key = keyParam();
    if (!key) return json({ error: "공공데이터 키(DATA_GO_KR_KEY)가 아직 Supabase Secrets에 없어요" });
    const body = await req.json().catch(() => ({}));
    const codes: string[] = Array.from(new Set(((body && body.codes) || []).map((c: unknown) => String(c).trim()).filter(Boolean))).slice(0, 40) as string[];
    const results: Record<string, unknown> = {};
    const byGnl: Record<string, unknown[]> = {};
    for (const code of codes) {
      try {
        const g = await gnlOf(key, code);
        if (!g) { results[code] = { dx: [], note: "약가 정보에서 성분코드를 찾지 못했어요" }; continue; }
        if (!byGnl[g.gnlNmCd]) {
          let items: Record<string, string>[] = [];
          // 자료가 있는 달을 한 번 찾으면 그 달(과 바로 전 달)만 본다 -- 공공데이터 호출 수를 아끼기 위해
          const tries: string[] = [];
          if (cachedYm) { tries.push(cachedYm); const y = +cachedYm.slice(0, 4), m = +cachedYm.slice(4); const p = m === 1 ? `${y - 1}12` : `${y}${String(m - 1).padStart(2, "0")}`; tries.push(p); }
          else for (let n = 2; n <= 18; n++) tries.push(ymBack(n));
          for (const ym of tries) {
            items = await sickOf(key, g.gnlNmCd, ym);
            if (items.length) { cachedYm = ym; break; }
          }
          const agg = new Map<string, { code: string; name: string; qty: number }>();
          items.forEach((x) => {
            const c = String(x.st3SickSym || "").trim(); if (!c) return;
            const e = agg.get(c) || { code: c, name: String(x.st3SickSymNm || "").trim(), qty: 0 };
            e.qty += Number(x.totUseQty) || 0; agg.set(c, e);
          });
          byGnl[g.gnlNmCd] = Array.from(agg.values()).sort((a, b) => b.qty - a.qty).slice(0, 15);
        }
        results[code] = { gnlNmCd: g.gnlNmCd, itmNm: g.itmNm, dx: byGnl[g.gnlNmCd] };
      } catch (e) {
        results[code] = { dx: [], error: String((e as Error).message || e) };
      }
    }
    const errs = Object.values(results).map((r: any) => r.error).filter(Boolean);
    if (codes.length && errs.length === codes.length) return json({ error: errs[0], results, diagYm: cachedYm });
    return json({ results, diagYm: cachedYm });
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 200);
  }
});
