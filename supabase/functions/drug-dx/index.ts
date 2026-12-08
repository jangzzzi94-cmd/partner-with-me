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
//   { mode:"warm" }   (관리자) 자주 쓰는 약 이름 목록(WARM_NAMES)으로 성분코드를 찾아 진단코드를 미리 조회(한 번에 ~2분씩, 끝날 때까지 반복 호출)
// 응답 속도: 심평원 상병별 사용량 조회는 성분 하나에 20~50초 걸리고, 동시에 여러 개를 보내면 서버가 거절(resultCode 99)해서
//   한 번에 하나씩 보내고, 한 요청에 약 100초까지만 일한 뒤 남은 건 pending으로 돌려준다(화면이 이어서 다시 부른다).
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
async function call(url: string, timeoutMs = 60000) {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), timeoutMs);
  try { const r = await fetch(url, { signal: ac.signal }); return { ok: r.ok, status: r.status, text: await r.text() }; }
  finally { clearTimeout(t); }
}
// 심평원 서버가 바쁘면 resultCode 99(ResourceLimitException)를 준다 -- 잠깐 쉬었다가 다시
let lock: Promise<unknown> = Promise.resolve();
async function callApi(url: string, timeoutMs = 60000) {
  const run = async () => {
    const waits = [3000, 6000, 10000, 15000];
    for (let i = 0; i <= waits.length; i++) {
      const r = await call(url, timeoutMs);
      if (/"resultCode"\s*:\s*"?99|<resultCode>99|ResourceLimitException/.test(r.text.slice(0, 600))) { if (i < waits.length) await new Promise((res) => setTimeout(res, waits[i])); continue; }
      return r;
    }
    throw new Error("심평원 서버가 바빠요. 잠시 후 다시 시도해 주세요");
  };
  const p = lock.then(run, run); lock = p.catch(() => {}); return p; // 한 번에 하나씩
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

// 사람이 조회 중이면 「미리 채우기」는 잠시 쉰다(심평원 서버가 동시 요청을 거절하므로 사람 조회를 먼저)
async function markUserBusy() { const st = await loadState(); await saveState({ ...st, userBusyAt: new Date().toISOString() }); }
async function gnlOf(key: string, mdsCd: string) {
  const r = await callApi(`${DG}?ServiceKey=${key}&numOfRows=10&pageNo=1&_type=json&mdsCd=${encodeURIComponent(mdsCd)}`);
  const its = itemsOf(r.text).filter((x) => x.gnlNmCd);
  const it = its.find((x) => String(x.mdsCd || "") === mdsCd) || its[0];
  if (!it) { const e = apiError(r.text); if (e) throw new Error("약가기준정보: " + e); return null; }
  return { mds_cd: mdsCd, gnl_nm_cd: String(it.gnlNmCd), itm_nm: String(it.itmNm || ""), meft_div_no: String(it.meftDivNo || "") };
}
// 건강보험(insupTp=4) · 처방기준(cpmdPrscTp=02). 결과가 정렬돼 있지 않아 전부 받아서 사용량 순으로 정렬한다.
async function sickRaw(key: string, gnlNmCd: string, ym: string, rows = 1000) {
  const url = (page: number) => `${SICK}?ServiceKey=${key}&numOfRows=${rows}&pageNo=${page}&_type=json&diagYm=${ym}&gnlNmCd=${encodeURIComponent(gnlNmCd)}&insupTp=4&cpmdPrscTp=02`;
  const r = await callApi(url(1), 90000);
  let items = itemsOf(r.text).filter((x) => x.st3SickSym);
  if (!items.length) { const e = apiError(r.text); if (e && !/NODATA|NO_DATA|자료가 없|데이터.*없|NORMAL/i.test(e)) throw new Error("의약품사용정보: " + e); return items; }
  const total = totalOf(r.text);
  for (let page = 2; rows > 1 && total > (page - 1) * rows && page <= 1; page++) { // 1쪽(사용 많은 상병 대부분 포함)만 -- 2쪽까지 받으면 시간이 두 배
    const r2 = await callApi(url(page), 90000);
    items = items.concat(itemsOf(r2.text).filter((x) => x.st3SickSym));
  }
  return items;
}
// 상병코드 앞의 양방/한방 구분 글자(A/B)를 떼고 보통 KCD처럼 (AB85 → B85)
const kcd = (c: string) => /^[AB][A-Z]\d/.test(c) ? c.slice(1) : c;
// 자료가 있는 가장 최근 달을 한 번 찾아 둔다(성분 하나로 확인)
async function findYm(key: string, gnlNmCd: string) {
  if (cachedYm) return cachedYm;
  const st = await loadState();
  if (st.diagYm && st.diagYmAt && Date.now() - Date.parse(st.diagYmAt) < 7 * 864e5) { cachedYm = st.diagYm; return cachedYm; }
  for (let n = 3; n <= 18; n++) {
    const ym = ymBack(n);
    const items = await sickRaw(key, gnlNmCd, ym, 1);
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
    const c = kcd(String(x.st3SickSym || "").trim()); if (!c) return;
    const e = agg.get(c) || { code: c, name: String(x.st3SickSymNm || "").trim(), qty: 0 };
    e.qty += Number(x.totUseQty) || 0; agg.set(c, e);
  });
  return { gnl_nm_cd: gnlNmCd, dx: Array.from(agg.values()).sort((a, b) => b.qty - a.qty).slice(0, 15), diag_ym: ym };
}
const FRESH_MS = 60 * 864e5;

// quick=true면 저장된 것만 바로 돌려준다(화면에 아는 약부터 먼저 띄우기). 아니면 40초 안에서 모르는 약을 하나씩 조회하고 나머지는 pending.
async function lookup(key: string, codes: string[], quick = false, budgetMs = 40000) {
  const t0 = Date.now();
  const over = () => Date.now() - t0 > budgetMs;
  // 1) 제품코드 → 성분코드 (DB에 있으면 그대로)
  const mapRows = codes.length ? await dbSelect("drug_gnl_map", `select=mds_cd,gnl_nm_cd,itm_nm&mds_cd=${inList(codes)}`) : [];
  const map: Record<string, { gnl_nm_cd: string; itm_nm: string }> = {};
  mapRows.forEach((r) => { map[r.mds_cd] = r; });
  const errors: Record<string, string> = {};
  const missing = codes.filter((c) => !map[c]);
  const pendingCode = new Set<string>();
  if (!quick && missing.length) await markUserBusy();
  for (const c of missing) {
    if (quick || over()) { pendingCode.add(c); continue; }
    try { const r = await gnlOf(key, c); if (r) { map[c] = r; await dbUpsert("drug_gnl_map", [{ ...r, updated_at: new Date().toISOString() }]); } }
    catch (e) { errors[c] = String((e as Error).message || e); }
  }
  // 2) 성분코드 → 진단코드 후보 (DB에 있고 60일 안이면 그대로)
  const gnls = Array.from(new Set(Object.values(map).map((r) => r.gnl_nm_cd).filter(Boolean)));
  const cacheRows = gnls.length ? await dbSelect("drug_dx_cache", `select=gnl_nm_cd,dx,diag_ym,updated_at&gnl_nm_cd=${inList(gnls)}`) : [];
  const dxBy: Record<string, any> = {};
  cacheRows.forEach((r) => { if (Date.now() - Date.parse(r.updated_at) < FRESH_MS) dxBy[r.gnl_nm_cd] = r; });
  const need = gnls.filter((g) => !dxBy[g]);
  if (need.length && !quick && !over()) { await markUserBusy(); await findYm(key, need[0]).catch(() => ""); }
  const pendingGnl = new Set<string>();
  for (const g of need) { // 하나씩, 시간이 다 되면 나머지는 다음 요청으로
    if (quick || over()) { pendingGnl.add(g); continue; }
    try { const r = await dxOf(key, g); dxBy[g] = r; await dbUpsert("drug_dx_cache", [{ ...r, updated_at: new Date().toISOString() }]); }
    catch (e) { errors["gnl:" + g] = String((e as Error).message || e); }
  }
  const results: Record<string, unknown> = {};
  codes.forEach((c) => {
    const m = map[c];
    if (!m) { results[c] = { dx: [], ...(pendingCode.has(c) ? { pending: true } : errors[c] ? { error: errors[c] } : { note: "약가 정보에서 성분코드를 찾지 못했어요" }) }; return; }
    const d = dxBy[m.gnl_nm_cd];
    results[c] = { gnlNmCd: m.gnl_nm_cd, itmNm: m.itm_nm, dx: d ? d.dx : [], ...(pendingGnl.has(m.gnl_nm_cd) ? { pending: true } : {}), ...(errors["gnl:" + m.gnl_nm_cd] ? { error: errors["gnl:" + m.gnl_nm_cd] } : {}) };
  });
  return results;
}

// 자주 처방되는 약 이름(제품명 앞부분). 이 이름으로 약가목록을 찾아 내복약 성분코드를 모은 뒤 진단코드를 미리 저장해 둔다.
const WARM_NAMES = [
  // 수면·정신·신경
  "스틸녹스","졸피드","자낙스","리보트릴","아티반","데파스","렉사프로","프로작","졸로푸트","팍실","웰부트린","쎄로켈","아빌리파이","리스페달","인데놀","트라조돈","미르탁스","리리카","뉴론틴","데파코트","라믹탈","케프라","아리셉트","콘서타","메디키넷",
  // 해열진통소염·근육
  "타이레놀","펠루비","록소닌","록소프로펜","에어탈","아세클로페낙","쎄레브렉스","낙센","부루펜","덱시부프로펜","울트라셋","트리돌","잘레톤","소론도","메치론","엠솔론","리렉스","에페리손","뮤코펙트",
  // 호흡기·알레르기
  "코대원","시네츄라","슈다페드","액티피드","씨잘","지르텍","알레그라","페니라민","몬테루카스트","싱귤레어","뮤테란","엘도스","코푸","레보투스","아셀렉스",
  // 소화기
  "가스모틴","모사프리드","무코스타","레바미피드","스티렌","넥시움","란스톤","오메프라졸","판토록","파리에트","케이캡","펙수클루","큐란","알마겔","겔포스","트리메부틴","포리부틴","비오플","메디락","락토","둘코락스","마그밀","스멕타","로페린","맥페란","돔페리돈","우루사",
  // 항생·항바이러스·항진균
  "오구멘틴","아목시실린","세파클러","세프라딘","바난","후라시닐","클래리시드","지스로맥스","레보프록사신","크라비트","시프로","독시사이클린","미노씬","플루코나졸","타미플루","발트렉스","아시클로버",
  // 순환기·고혈압·고지혈·항응고
  "노바스크","아모잘탄","트윈스타","세비카","엑스포지","코자","디오반","올메텍","미카르디스","아타칸","카나브","콩코르","딜라트렌","라식스","알닥톤","리피토","크레스토","리바로","아토젯","로수젯","바이토린","오마코","플라빅스","아스피린","와파린","엘리퀴스","자렐토","니세르골린","기넥신",
  // 당뇨·갑상선·호르몬·비뇨기
  "다이아벡스","글루코파지","자누비아","자누메트","트라젠타","제미글로","포시가","자디앙","아마릴","액토스","씬지로이드","안티로이드","하루날","베시케어","프로스카","아보다트","트라스트","네가박트",
];
async function warm(key: string) {
  const st = await loadState();
  const t0 = Date.now();
  if (st.userBusyAt && Date.now() - Date.parse(st.userBusyAt) < 120000) return { paused: true, names: `${st.warmIdx || 0}/${WARM_NAMES.length}`, ingredients: (st.queue || []).length, done: false };
  st.warmIdx = st.warmIdx || 0;
  st.queue = Array.isArray(st.queue) ? st.queue : [];
  let named = 0, fetched = 0;
  // 1) 약 이름 → 성분코드(내복약, 성분코드 7번째 글자 A) 모으기
  while (st.warmIdx < WARM_NAMES.length && Date.now() - t0 < 30000) {
    const nm = WARM_NAMES[st.warmIdx];
    try {
      const r = await callApi(`${DG}?ServiceKey=${key}&numOfRows=100&pageNo=1&_type=json&itmNm=${encodeURIComponent(nm)}`);
      const its = itemsOf(r.text).filter((x) => x.mdsCd && x.gnlNmCd);
      const rows = new Map<string, any>();
      its.forEach((x) => rows.set(String(x.mdsCd), { mds_cd: String(x.mdsCd), gnl_nm_cd: String(x.gnlNmCd), itm_nm: String(x.itmNm || ""), meft_div_no: String(x.meftDivNo || ""), updated_at: new Date().toISOString() }));
      await dbUpsert("drug_gnl_map", Array.from(rows.values()));
      Array.from(new Set(its.map((x) => String(x.gnlNmCd)).filter((g) => g.charAt(6) === "A"))).slice(0, 2).forEach((g) => { if (!st.queue.includes(g)) st.queue.push(g); });
    } catch (_) { /* 다음 이름으로 */ }
    st.warmIdx++; named++;
  }
  // 2) 모인 성분 중 아직 저장 안 된 것의 진단코드 조회
  const have = new Set<string>();
  for (let i = 0; i < st.queue.length; i += 200) {
    const rs = await dbSelect("drug_dx_cache", `select=gnl_nm_cd&gnl_nm_cd=${inList(st.queue.slice(i, i + 200))}`);
    rs.forEach((r) => have.add(r.gnl_nm_cd));
  }
  const todo = st.queue.filter((g: string) => !have.has(g));
  if (todo.length) await findYm(key, todo[0]).catch(() => "");
  for (const g of todo) {
    if (Date.now() - t0 > 60000) break;
    try { const r = await dxOf(key, g); await dbUpsert("drug_dx_cache", [{ ...r, updated_at: new Date().toISOString() }]); fetched++; } catch (_) { /* 다음 성분 */ }
  }
  const cur = await loadState(); // findYm이 저장한 진료년월을 덮어쓰지 않게
  await saveState({ ...cur, warmIdx: st.warmIdx, queue: st.queue });
  const remaining = todo.length - fetched;
  const done = st.warmIdx >= WARM_NAMES.length && remaining <= 0;
  return { names: `${st.warmIdx}/${WARM_NAMES.length}`, ingredients: st.queue.length, saved: st.queue.length - remaining, remaining, fetched, named, done, diagYm: cachedYm };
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
      const t0 = Date.now();
      const r = await call(`${base}?ServiceKey=${key}&${qs}`, 50000);
      return json({ status: r.status, ms: Date.now() - t0, region: Deno.env.get("SB_REGION") || "", text: r.text.slice(0, 4000) });
    }
    const codes: string[] = Array.from(new Set(((body && body.codes) || []).map((c: unknown) => String(c).trim()).filter(Boolean))).slice(0, 60) as string[];
    const results = await lookup(key, codes, !!(body && body.quick));
    const errs = Object.values(results).map((r: any) => r.error).filter(Boolean);
    if (codes.length && errs.length === codes.length) return json({ error: errs[0], results, diagYm: cachedYm });
    return json({ results, diagYm: cachedYm });
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 200);
  }
});
