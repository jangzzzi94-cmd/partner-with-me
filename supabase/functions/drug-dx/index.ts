// 병력정리 「3개월 이내」 진단명 후보 찾기
// 약품코드(투약이력 엑셀의 "약품코드" = 심평원 제품코드) →
//   1) 건강보험심사평가원_약가기준정보조회서비스 getDgamtList  : 제품코드 → 주성분코드(gnlNmCd)
//   2) 건강보험심사평가원_의약품사용정보조회서비스 getCmpnSickList1.2 : 성분코드 → 상병별 사용량(st3SickSym, st3SickSymNm)
// 공공데이터포털 키는 Supabase → Edge Functions → Secrets 의 DATA_GO_KR_KEY 에 넣는다(브라우저에는 노출되지 않음).
//
// 빠르게 하기 위해 결과를 DB에 저장해 두고 다시 쓴다(drug_dx_tables.sql):
//   drug_gnl_map  : 제품코드 → 성분코드 (한 번 찾으면 계속 사용)
//   drug_dx_cache : 성분코드 → 진단코드 후보 (같은 성분의 다른 제품도 바로 사용, 60일마다 새로 조회)
//   drug_warm_state : 「자주 쓰는 약 미리 채우기」 진행 상태
// mode:
//   (기본) { codes:[제품코드...] }  → { results:{ 제품코드:{ gnlNmCd, itmNm, dx:[{code,name,qty}] } }, diagYm }
//   { mode:"warm" }   (관리자) 약가목록을 페이지별로 받아 제품→성분 연결을 채우고, 자주 쓰는 내복약 성분의 진단코드를 미리 조회
//   { mode:"probe", op, params } (관리자) 공공데이터 응답 원문 확인용
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const SB_URL = Deno.env.get("SUPABASE_URL") || "";
function serviceKey(): string {
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (legacy) return legacy;
  try { const o = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}"); const v = Object.values(o)[0]; return v ? String(v) : ""; } catch (_) { return ""; }
}
const SK = serviceKey();
function sbHeaders(extra: Record<string, string> = {}) {
  const h: Record<string, string> = { apikey: SK, "Content-Type": "application/json", ...extra };
  if (SK.startsWith("eyJ")) h.Authorization = `Bearer ${SK}`;
  return h;
}
async function dbSelect(table: string, query: string): Promise<any[]> {
  if (!SB_URL || !SK) return [];
  try { const r = await fetch(`${SB_URL}/rest/v1/${table}?${query}`, { headers: sbHeaders() }); if (!r.ok) return []; return await r.json(); } catch (_) { return []; }
}
async function dbUpsert(table: string, rows: unknown[]) {
  if (!SB_URL || !SK || !rows.length) return;
  try { await fetch(`${SB_URL}/rest/v1/${table}`, { method: "POST", headers: sbHeaders({ Prefer: "resolution=merge-duplicates,return=minimal" }), body: JSON.stringify(rows) }); } catch (_) { /* 저장 실패해도 결과는 돌려준다 */ }
}
const inList = (arr: string[]) => `in.(${arr.map((x) => `"${x.replace(/"/g, "")}"`).join(",")})`;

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
function totalOf(text: string): number {
  try { const j = JSON.parse(text); const t = j?.response?.body?.totalCount; if (t != null) return Number(t) || 0; } catch (_) { /* XML */ }
  const m = /<totalCount>(\d+)<\/totalCount>/.exec(text); return m ? +m[1] : 0;
}
function apiError(text: string): string {
  const m = /<returnAuthMsg>([^<]+)<|<resultMsg>([^<]+)</.exec(text);
  const code = /<resultCode>([^<]+)</.exec(text);
  if (code && code[1] !== "00" && m) return (m[1] || m[2] || "").trim();
  if (m && m[1]) return m[1].trim();
  try { const j = JSON.parse(text); const h = j?.response?.header; if (h && h.resultCode && h.resultCode !== "00") return String(h.resultMsg || h.resultCode); } catch (_) { /* */ }
  return "";
}
async function call(url: string, timeoutMs = 15000) {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), timeoutMs);
  try { const r = await fetch(url, { signal: ac.signal }); return { ok: r.ok, status: r.status, text: await r.text() }; }
  finally { clearTimeout(t); }
}
// 동시에 n개씩만 돌린다(공공데이터 서버 부담·속도 균형)
async function pool<T, R>(arr: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(arr.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, arr.length) }, async () => { while (i < arr.length) { const k = i++; out[k] = await fn(arr[k]); } }));
  return out;
}

const DG = "https://apis.data.go.kr/B551182/dgamtCrtrInfoService1.2/getDgamtList";
const SICK = "https://apis.data.go.kr/B551182/msupUserInfoService1.2/getCmpnSickList1.2";
let cachedYm = ""; // 자료가 있는 가장 최근 진료년월
function ymBack(n: number) { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - n); return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}`; }
async function loadState(): Promise<any> { const r = await dbSelect("drug_warm_state", "id=eq.1&select=data"); return (r[0] && r[0].data) || {}; }
async function saveState(data: any) { await dbUpsert("drug_warm_state", [{ id: 1, data, updated_at: new Date().toISOString() }]); }

async function gnlOf(key: string, mdsCd: string) {
  const r = await call(`${DG}?ServiceKey=${key}&numOfRows=10&pageNo=1&_type=json&mdsCd=${encodeURIComponent(mdsCd)}`);
  const its = itemsOf(r.text).filter((x) => x.gnlNmCd);
  const it = its.find((x) => String(x.mdsCd || "") === mdsCd) || its[0];
  if (!it) { const e = apiError(r.text); if (e) throw new Error("약가기준정보: " + e); return null; }
  return { mds_cd: mdsCd, gnl_nm_cd: String(it.gnlNmCd), itm_nm: String(it.itmNm || ""), meft_div_no: String(it.meftDivNo || "") };
}
async function sickRaw(key: string, gnlNmCd: string, ym: string) {
  const r = await call(`${SICK}?ServiceKey=${key}&numOfRows=100&pageNo=1&_type=json&diagYm=${ym}&gnlNmCd=${encodeURIComponent(gnlNmCd)}&insupTp=0&cpmdPrscTp=02`);
  const items = itemsOf(r.text).filter((x) => x.st3SickSym);
  if (!items.length) { const e = apiError(r.text); if (e && !/NODATA|NO_DATA|자료가 없|데이터.*없/i.test(e)) throw new Error("의약품사용정보: " + e); }
  return items;
}
// 자료가 있는 가장 최근 달을 한 번 찾아 둔다(성분 하나로 확인)
async function findYm(key: string, gnlNmCd: string) {
  if (cachedYm) return cachedYm;
  const st = await loadState();
  if (st.diagYm && st.diagYmAt && Date.now() - Date.parse(st.diagYmAt) < 7 * 864e5) { cachedYm = st.diagYm; return cachedYm; }
  for (let n = 1; n <= 18; n++) {
    const ym = ymBack(n);
    const items = await sickRaw(key, gnlNmCd, ym);
    if (items.length) { cachedYm = ym; await saveState({ ...st, diagYm: ym, diagYmAt: new Date().toISOString() }); return ym; }
  }
  return "";
}
async function dxOf(key: string, gnlNmCd: string) {
  const ym = await findYm(key, gnlNmCd);
  if (!ym) return { gnl_nm_cd: gnlNmCd, dx: [], diag_ym: "" };
  let items = await sickRaw(key, gnlNmCd, ym);
  if (!items.length) { const y = +ym.slice(0, 4), m = +ym.slice(4); const p = m === 1 ? `${y - 1}12` : `${y}${String(m - 1).padStart(2, "0")}`; items = await sickRaw(key, gnlNmCd, p); }
  const agg = new Map<string, { code: string; name: string; qty: number }>();
  items.forEach((x) => {
    const c = String(x.st3SickSym || "").trim(); if (!c) return;
    const e = agg.get(c) || { code: c, name: String(x.st3SickSymNm || "").trim(), qty: 0 };
    e.qty += Number(x.totUseQty) || 0; agg.set(c, e);
  });
  return { gnl_nm_cd: gnlNmCd, dx: Array.from(agg.values()).sort((a, b) => b.qty - a.qty).slice(0, 15), diag_ym: ym };
}
const FRESH_MS = 60 * 864e5;

async function lookup(key: string, codes: string[]) {
  // 1) 제품코드 → 성분코드 (DB에 있으면 그대로)
  const mapRows = codes.length ? await dbSelect("drug_gnl_map", `select=mds_cd,gnl_nm_cd,itm_nm&mds_cd=${inList(codes)}`) : [];
  const map: Record<string, { gnl_nm_cd: string; itm_nm: string }> = {};
  mapRows.forEach((r) => { map[r.mds_cd] = r; });
  const errors: Record<string, string> = {};
  const missing = codes.filter((c) => !map[c]);
  const found = await pool(missing, 6, async (c) => { try { return await gnlOf(key, c); } catch (e) { errors[c] = String((e as Error).message || e); return null; } });
  const newMap = found.filter(Boolean) as any[];
  newMap.forEach((r) => { map[r.mds_cd] = r; });
  await dbUpsert("drug_gnl_map", newMap.map((r) => ({ ...r, updated_at: new Date().toISOString() })));
  // 2) 성분코드 → 진단코드 후보 (DB에 있고 60일 안이면 그대로)
  const gnls = Array.from(new Set(Object.values(map).map((r) => r.gnl_nm_cd).filter(Boolean)));
  const cacheRows = gnls.length ? await dbSelect("drug_dx_cache", `select=gnl_nm_cd,dx,diag_ym,updated_at&gnl_nm_cd=${inList(gnls)}`) : [];
  const dxBy: Record<string, any> = {};
  cacheRows.forEach((r) => { if (Date.now() - Date.parse(r.updated_at) < FRESH_MS) dxBy[r.gnl_nm_cd] = r; });
  const need = gnls.filter((g) => !dxBy[g]);
  if (need.length) await findYm(key, need[0]).catch(() => "");
  const got = await pool(need, 6, async (g) => { try { return await dxOf(key, g); } catch (e) { errors["gnl:" + g] = String((e as Error).message || e); return null; } });
  const newDx = got.filter(Boolean) as any[];
  newDx.forEach((r) => { dxBy[r.gnl_nm_cd] = r; });
  await dbUpsert("drug_dx_cache", newDx.map((r) => ({ ...r, updated_at: new Date().toISOString() })));
  const results: Record<string, unknown> = {};
  codes.forEach((c) => {
    const m = map[c];
    if (!m) { results[c] = { dx: [], ...(errors[c] ? { error: errors[c] } : { note: "약가 정보에서 성분코드를 찾지 못했어요" }) }; return; }
    const d = dxBy[m.gnl_nm_cd];
    results[c] = { gnlNmCd: m.gnl_nm_cd, itmNm: m.itm_nm, dx: d ? d.dx : [], ...(errors["gnl:" + m.gnl_nm_cd] ? { error: errors["gnl:" + m.gnl_nm_cd] } : {}) };
  });
  return results;
}

// 자주 쓰는 약효분류(내복약 위주): 최면진정·항전간·해열진통·정신신경·항히스타민·이뇨·혈압·혈관확장·고지혈·순환계·진해거담·호흡기·소화기·갑상선·부신호르몬·비뇨기·간장·당뇨·대사·항생제·항바이러스·항원충 등
const COMMON_MEFT = ["112", "113", "114", "116", "117", "119", "141", "213", "214", "217", "218", "219", "222", "229", "232", "233", "234", "235", "236", "238", "239", "243", "245", "252", "259", "391", "396", "399", "612", "613", "614", "618", "619", "621", "622", "625", "629", "641"];
async function warm(key: string) {
  const st = await loadState();
  const t0 = Date.now();
  // 1단계: 약가목록 전체를 페이지별로 받아 제품→성분 연결 저장
  if (!st.mapDone) {
    let page = st.mapPage || 1, total = st.mapTotal || 0, saved = 0;
    while (Date.now() - t0 < 40000) {
      const r = await call(`${DG}?ServiceKey=${key}&numOfRows=500&pageNo=${page}&_type=json`, 25000);
      const its = itemsOf(r.text).filter((x) => x.mdsCd && x.gnlNmCd);
      if (!total) total = totalOf(r.text);
      if (!its.length) { const e = apiError(r.text); if (e) throw new Error("약가기준정보: " + e); st.mapDone = true; break; }
      const rows = new Map<string, any>();
      its.forEach((x) => rows.set(String(x.mdsCd), { mds_cd: String(x.mdsCd), gnl_nm_cd: String(x.gnlNmCd), itm_nm: String(x.itmNm || ""), meft_div_no: String(x.meftDivNo || ""), updated_at: new Date().toISOString() }));
      await dbUpsert("drug_gnl_map", Array.from(rows.values()));
      saved += rows.size; page++;
      if (total && (page - 1) * 500 >= total) { st.mapDone = true; break; }
    }
    st.mapPage = page; st.mapTotal = total;
    await saveState(st);
    return { phase: "map", page: page - 1, pages: total ? Math.ceil(total / 500) : null, saved, done: false };
  }
  // 2단계: 자주 쓰는 약효분류의 내복약 성분(성분코드 7번째 글자 A) 중 아직 저장 안 된 것을 조회
  const cand = await dbSelect("drug_gnl_map", `select=gnl_nm_cd&meft_div_no=${inList(COMMON_MEFT)}&gnl_nm_cd=like.______A*&limit=20000`);
  const all = Array.from(new Set(cand.map((r) => r.gnl_nm_cd)));
  const have = new Set<string>();
  for (let i = 0; i < all.length; i += 300) {
    const rs = await dbSelect("drug_dx_cache", `select=gnl_nm_cd&gnl_nm_cd=${inList(all.slice(i, i + 300))}`);
    rs.forEach((r) => have.add(r.gnl_nm_cd));
  }
  const todo = all.filter((g) => !have.has(g));
  if (!todo.length) { st.dxDone = true; await saveState(st); return { phase: "dx", total: all.length, done: true, remaining: 0 }; }
  await findYm(key, todo[0]);
  const batch = todo.slice(0, 60);
  let n = 0;
  const got = await pool(batch, 6, async (g) => { if (Date.now() - t0 > 45000) return null; try { const r = await dxOf(key, g); n++; return r; } catch (_) { return null; } });
  await dbUpsert("drug_dx_cache", (got.filter(Boolean) as any[]).map((r) => ({ ...r, updated_at: new Date().toISOString() })));
  return { phase: "dx", total: all.length, done: false, remaining: todo.length - n, fetched: n, diagYm: cachedYm };
}

async function isAdmin(req: Request): Promise<boolean> {
  const auth = req.headers.get("Authorization") || "";
  if (!auth || !SB_URL) return false;
  try {
    const u = await fetch(`${SB_URL}/auth/v1/user`, { headers: { Authorization: auth, apikey: Deno.env.get("SUPABASE_ANON_KEY") || SK } });
    if (!u.ok) return false;
    const user = await u.json();
    const p = await dbSelect("profiles", `select=role&id=eq.${user.id}`);
    return !!(p[0] && p[0].role === "admin");
  } catch (_) { return false; }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const key = keyParam();
    if (!key) return json({ error: "공공데이터 키(DATA_GO_KR_KEY)가 아직 Supabase Secrets에 없어요" });
    const body = await req.json().catch(() => ({}));
    if (body && body.mode === "warm") {
      if (!(await isAdmin(req))) return json({ error: "관리자만 실행할 수 있어요" });
      if (body.reset) await saveState({});
      return json(await warm(key));
    }
    if (body && body.mode === "probe") {
      if (!(await isAdmin(req))) return json({ error: "관리자만 실행할 수 있어요" });
      const base = body.op === "sick" ? SICK : DG;
      const qs = Object.entries(body.params || {}).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join("&");
      const r = await call(`${base}?ServiceKey=${key}&${qs}`);
      return json({ status: r.status, text: r.text.slice(0, 4000) });
    }
    const codes: string[] = Array.from(new Set(((body && body.codes) || []).map((c: unknown) => String(c).trim()).filter(Boolean))).slice(0, 60) as string[];
    const results = await lookup(key, codes);
    const errs = Object.values(results).map((r: any) => r.error).filter(Boolean);
    if (codes.length && errs.length === codes.length) return json({ error: errs[0], results, diagYm: cachedYm });
    return json({ results, diagYm: cachedYm });
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 200);
  }
});
