const SUPABASE_URL = "https://njtibtadrzayerkpevep.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_uL6-M0dJ5m1EXFNl0cWkqw_QTHTj-DC";
const supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

async function requireLogin(){
    const { data:{ session } } = await supabaseClient.auth.getSession();
    if(!session){
        window.location.href = "login.html";
        return null;
    }
    return session;
}

async function logout(){
    await supabaseClient.auth.signOut();
    window.location.href = "login.html";
}

async function getMyProfile(){
    const { data:{ session } } = await supabaseClient.auth.getSession();
    if(!session) return null;
    const BASE_COLS = "id, email, role, approval_status, points, nickname, name, created_at, cover_style_id";
    // 팀원관리용 추가정보(핸드폰/통신사/영문명/MBTI/사번) 칸이 있으면 함께 읽고, 아직 없으면 예전 칸만 읽는다
    let { data, error } = await supabaseClient
        .from("profiles")
        .select(BASE_COLS + ", fax, phone, carrier, eng_name, mbti, emp_no, passport_no, passport_exp")
        .eq("id", session.user.id)
        .single();
    if(error){
        ({ data, error } = await supabaseClient.from("profiles").select(BASE_COLS + ", fax, phone, carrier, eng_name, mbti, emp_no").eq("id", session.user.id).single());
    }
    if(error){
        ({ data, error } = await supabaseClient.from("profiles").select(BASE_COLS + ", fax").eq("id", session.user.id).single());
    }
    if(error){
        // profiles에 fax 칸이 아직 없는 경우에도 로그인/프로필이 멈추지 않게 한 번 더 읽는다
        ({ data, error } = await supabaseClient.from("profiles").select(BASE_COLS).eq("id", session.user.id).single());
    }
    if(error){
        console.error(error);
        return null;
    }
    return data;
}

// 내 팩스번호만 저장한다 (보장분석표 > 해지리스트의 "FAX :"에 쓰인다)
async function updateMyFax(fax){
    const { error } = await supabaseClient.rpc("update_my_fax", { p_fax: String(fax || "").trim() });
    if(error){
        console.error(error);
        return { ok:false, message: /update_my_fax/.test(error.message || "") ? "팩스번호 저장 기능이 아직 준비되지 않았어요(관리자에게 문의)" : error.message };
    }
    return { ok:true };
}

// 내 추가정보(핸드폰/통신사/영문명/MBTI/사번)만 저장한다. 비워두면 지워진다.
async function updateMyExtra(extra){
    const e = extra || {};
    const { error } = await supabaseClient.rpc("update_my_extra", {
        p_phone: String(e.phone || "").trim(),
        p_carrier: String(e.carrier || "").trim(),
        p_eng_name: String(e.eng_name || "").trim(),
        p_mbti: String(e.mbti || "").trim(),
        p_emp_no: String(e.emp_no || "").trim(),
    });
    if(error){
        console.error(error);
        return { ok:false, message: /update_my_extra/.test(error.message || "") ? "추가정보 저장 기능이 아직 준비되지 않았어요(관리자에게 문의)" : error.message };
    }
    return { ok:true };
}

// 내 여권번호/만료일 저장 (만료일은 1994-05-06 형태, 비우면 null)
async function updateMyPassport(no, expIso){
    const { error } = await supabaseClient.rpc("update_my_passport", { p_no: String(no || "").trim(), p_exp: expIso || null });
    if(error){
        console.error(error);
        return { ok:false, message: /update_my_passport/.test(error.message || "") ? "여권정보 저장 기능이 아직 준비되지 않았어요(관리자에게 문의)" : error.message };
    }
    return { ok:true };
}

// 팀벌금(근태)에 설정된 내 직급. 관리자(admin)는 팀벌금과 똑같이 SM으로 본다.
async function getMyTeamGrade(profile){
    const p = profile || await getMyProfile();
    if(!p) return null;
    if(p.role === "admin") return "SM";
    const { data, error } = await supabaseClient.from("attendance_profiles").select("grade").eq("uid", p.id).maybeSingle();
    if(error){ console.error(error); return null; }
    return data ? data.grade : null;
}

async function requireAdmin(){
    const session = await requireLogin();
    if(!session) return null;
    const profile = await getMyProfile();
    if(!profile || profile.role !== "admin"){
        window.location.href = "dashboard.html";
        return null;
    }
    return profile;
}

async function spendPoints(feature){
    const { data, error } = await supabaseClient.rpc("spend_points", { p_feature: feature });
    if(error){
        console.error(error);
        return false;
    }
    try{ if(data === true && window.__wpTopPoints) window.__wpTopPoints(); }catch(e){}
    return data === true;
}

/* ---- 아래 세 함수는 coverage.html의 "보장분석표 다운로드 작업(coverage_jobs)"
   에서 씁니다. 저장해둔 파일을 다시 불러와 이어서 수정할 때, 실제로 결제(포인트
   차감)했던 작업인지를 서버에 물어서 재차감 없이 이어갈 수 있는지 판단하는 데 쓴다. ---- */

// 보장분석표 다운로드 1건을 결제(포인트 차감)하고, 성공했을 때만 새 작업(job)을 만들어
// 그 id를 돌려준다. DB 함수(create_coverage_job) 안에서 결제와 작업 생성이 하나의
// 트랜잭션으로 묶여 있어서, 결제 없이 job id만 만들어내는 것은 불가능하다.
// 실패(포인트 부족/미승인 등)하면 null을 돌려준다.
async function createCoverageJob(){
    const { data, error } = await supabaseClient.rpc("create_coverage_job");
    if(error){
        console.error(error);
        return null;
    }
    return data || null;
}

// 이미 결제된 작업을 이어서 다운로드할 때, 마지막으로 쓴 시각만 갱신한다(재차감 없음).
async function touchCoverageJob(jobId){
    if(!jobId) return false;
    const { data, error } = await supabaseClient.rpc("touch_coverage_job", { p_job_id: jobId });
    if(error){
        console.error(error);
        return false;
    }
    return data === true;
}

// 불러온 파일의 숨김 시트에 담긴 job id가 실제로 내 소유인지 확인한다.
// coverage_jobs 테이블은 RLS로 본인 행만 조회할 수 있게 되어 있어서, 다른 사람의
// job id를 넣어도(또는 값을 지어내도) 여기서 걸러진다.
async function getOwnCoverageJob(jobId){
    if(!jobId) return null;
    const { data, error } = await supabaseClient
        .from("coverage_jobs")
        .select("id")
        .eq("id", jobId)
        .maybeSingle();
    if(error){
        console.error(error);
        return null;
    }
    return data;
}

/* ---- 아래 두 함수는 관리자 전용(admin.html)입니다 ---- */

// 관리자가 특정 회원에게 포인트를 지급한다(기존 값을 덮어쓰는 게 아니라 더해서 지급).
// DB 함수(admin_add_points)가 지급과 동시에 point_logs 테이블에 기록을 남기고,
// 호출한 사람이 관리자가 아니면 서버 쪽에서 거부한다.
async function adminAddPoints(userId, amount, note){
    const { data, error } = await supabaseClient.rpc("admin_add_points", {
        p_user_id: userId, p_amount: amount, p_note: note || null,
    });
    if(error) return { ok:false, message: error.message };
    return { ok:true, points: data };
}

// 근태(출근보고) 페이지의 관리자가 벌금 "포인트납입" 처리 시 실제 포인트를 차감한다.
// DB 함수(attendance_deduct_points_for_fine)가 차감과 동시에 point_logs 테이블에 기록을 남기고,
// 호출한 사람이 관리자가 아니면 서버 쪽에서 거부한다.
async function attendanceDeductPointsForFine(userId, amount, note){
    const { data, error } = await supabaseClient.rpc("attendance_deduct_points_for_fine", {
        p_user_id: userId, p_amount: amount, p_note: note || null,
    });
    if(error) return { ok:false, message: error.message };
    return { ok:true, points: data };
}

// 근태(출근보고) 페이지에서 회원이 "다음 근무일" 보고를 "개직"으로 직접 선택/해제할 때
// 본인의 개직 잔여 수를 스스로 차감/환급한다. attendance_profiles 테이블은 수정 권한이
// 관리자로 한정돼 있어(RLS) 일반 회원이 직접 upsert하면 거부되므로, 본인 행만 건드리는
// 이 RPC(attendance_use_my_gaejik)를 통해서만 자기 개직을 쓸 수 있게 한다.
async function attendanceUseMyGaejik(delta, reason){
    const { data, error } = await supabaseClient.rpc("attendance_use_my_gaejik", {
        p_delta: delta, p_reason: reason || null,
    });
    if(error) return { ok:false, message: error.message };
    return { ok:true, gaejik: data };
}

// 포인트 지급/사용 로그를 최신순으로 가져온다(point_logs 테이블, RLS로 관리자만 조회 가능).
async function getPointLogs(limit){
    const { data, error } = await supabaseClient
        .from("point_logs")
        .select("id, user_id, delta, reason, note, actor_id, created_at")
        .order("created_at", { ascending:false })
        .limit(limit || 200);
    if(error){
        console.error(error);
        return [];
    }
    return data || [];
}

// 관리자가 포인트 로그의 "내용"을 직접 기록/수정할 수 있게 한다(note 컬럼을 덮어씀).
// 원래 "사용" 로그는 note가 비어있고 화면에 reason으로부터 자동 계산한 문구를 보여주는데,
// 관리자가 여기서 한 번 저장하면 그 다음부터는 이 note가 우선 표시된다.
async function adminUpdatePointLogNote(id, note){
    const { error } = await supabaseClient
        .from("point_logs")
        .update({ note: note })
        .eq("id", id);
    if(error){
        console.error(error);
        return { ok:false, message: error.message };
    }
    return { ok:true };
}

// 기능별 1회 이용 시 차감되는 포인트를 DB(point_costs 테이블, 관리자가 admin.html에서 수정)에서
// 읽어온다. 조회에 실패하면(테이블이 아직 없거나 네트워크 오류 등) 화면이 깨지지 않도록
// 기존 기본값(병력정리 1,000P / 보장분석표 3,000P)으로 대신한다.
async function getPointCosts(){
    const defaults = { history: 1000, coverage: 3000, family_coverage: 1000 };
    const { data, error } = await supabaseClient.from("point_costs").select("feature, cost");
    if(error || !data){
        console.error(error);
        return defaults;
    }
    const map = Object.assign({}, defaults);
    data.forEach(function(r){ map[r.feature] = r.cost; });
    return map;
}

// 내 별명(닉네임)만 안전하게 저장한다 (등급/포인트 등 다른 항목은 이 함수로 바꿀 수 없음).
async function updateMyNickname(nickname){
    const { error } = await supabaseClient.rpc("update_my_nickname", { p_nickname: nickname });
    if(error){
        console.error(error);
        return { ok:false, message: error.message };
    }
    return { ok:true };
}

// 내 이름(실명)만 안전하게 저장한다. 별명과 별개 항목이며, 관리자 화면에서 별명 왼쪽에 표시된다.
async function updateMyName(name){
    const { error } = await supabaseClient.rpc("update_my_name", { p_name: name });
    if(error){
        console.error(error);
        return { ok:false, message: error.message };
    }
    return { ok:true };
}

// 내 생년월일(attendance_profiles.birth)을 읽어온다. 근태(팀벌금) 페이지를 한 번도
// 열지 않은 회원은 attendance_profiles 행 자체가 아직 없을 수 있어 null을 돌려줄 수 있다.
async function getMyAttendanceBirth(){
    const { data:{ session } } = await supabaseClient.auth.getSession();
    if(!session) return null;
    const { data, error } = await supabaseClient
        .from("attendance_profiles")
        .select("birth")
        .eq("uid", session.user.id)
        .maybeSingle();
    if(error){
        console.error(error);
        return null;
    }
    return data ? data.birth : null;
}

// 내 생년월일만 안전하게 저장한다(attendance_profiles.birth). RPC(attendance_update_my_birth)가
// 본인 행만 upsert하도록 서버에서 강제하므로, 근태 페이지를 아직 한 번도 안 열어본 회원이어도
// 여기서 저장하면 근태(팀벌금) 프로필에 자동으로 반영된다.
async function updateMyAttendanceBirth(birthIso){
    const { error } = await supabaseClient.rpc("attendance_update_my_birth", { p_birth: birthIso });
    if(error){
        console.error(error);
        return { ok:false, message: error.message };
    }
    return { ok:true };
}

// 일마감 체크리스트의 "항목 목록"을 다음날 다시 불러올 수 있게 attendance_profiles.checklist에
// 저장한다. attendance_profiles는 본인이라도 직접 update 할 수 없고(RLS가 관리자 전용) RPC로만
// 가능해서, birth/gaejik과 동일한 패턴으로 RPC(attendance_update_my_checklist)를 통해 저장한다.
async function updateMyAttendanceChecklist(items){
    const { error } = await supabaseClient.rpc("attendance_update_my_checklist", { p_checklist: items || [] });
    if(error){
        console.error(error);
        return { ok:false, message: error.message };
    }
    return { ok:true };
}

async function adminDeleteAccount(userId){
    const { error } = await supabaseClient.rpc("admin_delete_account", { p_user_id: userId });
    if(error){
        console.error(error);
        return { ok:false, message: error.message };
    }
    return { ok:true };
}

async function deleteMyAccount(){
    const { error } = await supabaseClient.rpc("delete_my_account");
    if(error){
        console.error(error);
        return { ok:false, message: error.message };
    }
    // 계정이 서버에서 이미 삭제되었으므로, 브라우저에 남아있는 로그인 세션도 정리한다.
    try{ await supabaseClient.auth.signOut(); }catch(e){ /* 세션이 이미 무효화된 경우 무시 */ }
    return { ok:true };
}

/* =========================================================================
   보장분석표 "표지" 스타일 -- Storage 버킷 cover-images의 styles/<id>.png 사용,
   DB 테이블 cover_styles(id, name, image_path, name_x_ratio, name_y_ratio,
   is_default, sort_order)로 관리한다.
     - 관리자가 admin.html에서 스타일을 여러 개 등록해두고(각 스타일마다 이미지 +
       고객명 배지를 표시할 위치), 그 중 하나를 "기본 스타일"로 지정한다.
     - 회원은 profile.html에서 그 중 하나를 골라 쓰거나(profiles.cover_style_id),
       고르지 않으면 기본 스타일이 자동으로 적용된다.
   회원이 개인 이미지를 직접 올리던 이전 방식은 더 이상 사용하지 않는다.
   업로드된 원본 파일은 형식에 관계없이(jpg/png 등) 캔버스로 다시 그려 PNG로
   변환한 뒤 저장한다.
   ========================================================================= */
function loadImageFromFile(file){
    return new Promise(function(resolve, reject){
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = function(){ URL.revokeObjectURL(url); resolve(img); };
        img.onerror = function(){ URL.revokeObjectURL(url); reject(new Error("이미지 파일을 읽을 수 없습니다.")); };
        img.src = url;
    });
}

// 업로드한 이미지를 캔버스에 그려 PNG Blob으로 변환한다. 용량이 지나치게 커지지
// 않도록 긴 변 기준 maxSize를 넘으면 비율을 유지한 채 축소한다.
async function fileToPngBlob(file, maxSize){
    const img = await loadImageFromFile(file);
    const w0 = img.naturalWidth, h0 = img.naturalHeight;
    if(!w0 || !h0) throw new Error("이미지 크기를 확인할 수 없습니다.");
    const scale = Math.min(1, (maxSize || 1600) / Math.max(w0, h0));
    const w = Math.max(1, Math.round(w0 * scale));
    const h = Math.max(1, Math.round(h0 * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    canvas.getContext("2d").drawImage(img, 0, 0, w, h);
    return new Promise(function(resolve, reject){
        canvas.toBlob(function(blob){
            if(blob) resolve(blob); else reject(new Error("이미지 변환에 실패했습니다."));
        }, "image/png");
    });
}

// Storage 경로를 공개 URL로 바꾼다. 관리자가 이미지를 교체해도 브라우저나 CDN에
// 캐시된 이전 이미지가 보이지 않도록 매번 캐시 무효화용 쿼리를 붙인다.
function getCoverImageUrl(path){
    const { data } = supabaseClient.storage.from("cover-images").getPublicUrl(path);
    return data.publicUrl + "?v=" + Math.floor(Date.now() / 1000);
}

// 등록된 표지 스타일 전체 목록을 가져온다(관리자 관리 화면 + 회원 선택 화면 공용).
// "5년내 중대질환" 진단코드 분류 규칙. 병력정리(history.html)의 실제 판정 로직이 이 값을
// 읽어서 쓴다(관리자 화면에서 직접 수정하는 UI는 없고, 필요 시 DB에서 직접 관리한다).
// 실패 시 빈 배열을 반환하며, 호출하는 쪽에서 기본값으로 대체한다.
async function getCriticalIllnessRules(){
    const { data, error } = await supabaseClient
        .from("critical_illness_rules")
        .select("id, category_name, codes, sort_order, updated_at")
        .order("sort_order", { ascending: true });
    if(error){
        console.error(error);
        return [];
    }
    return data || [];
}

async function adminSaveCriticalIllnessRule(id, categoryName, codes){
    const { error } = await supabaseClient
        .from("critical_illness_rules")
        .update({ category_name: categoryName, codes: codes, updated_at: new Date().toISOString() })
        .eq("id", id);
    if(error){
        console.error(error);
        return { ok:false, message: error.message };
    }
    return { ok:true };
}

async function adminAddCriticalIllnessRule(categoryName, codes, sortOrder){
    const { data, error } = await supabaseClient
        .from("critical_illness_rules")
        .insert({ category_name: categoryName, codes: codes, sort_order: sortOrder })
        .select("id, category_name, codes, sort_order")
        .single();
    if(error){
        console.error(error);
        return { ok:false, message: error.message };
    }
    return { ok:true, row:data };
}

async function adminDeleteCriticalIllnessRule(id){
    const { error } = await supabaseClient
        .from("critical_illness_rules")
        .delete()
        .eq("id", id);
    if(error){
        console.error(error);
        return { ok:false, message: error.message };
    }
    return { ok:true };
}

// 이용 규칙(사이트 이용 안내/규칙) -- 대시보드 "규칙" 버튼으로 회원 누구나 볼 수 있고,
// 관리자 페이지에서 추가/수정/삭제할 수 있다. "5년내 중대질환" 코드 분류와는 완전히
// 별개의 일반 안내문 목록이다.
async function getSiteRules(){
    const { data, error } = await supabaseClient
        .from("site_rules")
        .select("id, title, content, sort_order, updated_at")
        .order("sort_order", { ascending: true });
    if(error){
        console.error(error);
        return [];
    }
    return data || [];
}

async function adminSaveSiteRule(id, title, content){
    const { error } = await supabaseClient
        .from("site_rules")
        .update({ title: title, content: content, updated_at: new Date().toISOString() })
        .eq("id", id);
    if(error){
        console.error(error);
        return { ok:false, message: error.message };
    }
    return { ok:true };
}

async function adminAddSiteRule(title, content, sortOrder){
    const { data, error } = await supabaseClient
        .from("site_rules")
        .insert({ title: title, content: content, sort_order: sortOrder })
        .select("id, title, content, sort_order")
        .single();
    if(error){
        console.error(error);
        return { ok:false, message: error.message };
    }
    return { ok:true, row:data };
}

async function adminDeleteSiteRule(id){
    const { error } = await supabaseClient
        .from("site_rules")
        .delete()
        .eq("id", id);
    if(error){
        console.error(error);
        return { ok:false, message: error.message };
    }
    return { ok:true };
}

async function getCoverStyles(){
    const { data, error } = await supabaseClient
        .from("cover_styles")
        .select("id, name, image_path, name_x_ratio, name_y_ratio, is_default, sort_order, created_at")
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true });
    if(error){
        console.error(error);
        return [];
    }
    return data || [];
}

// profile(=getMyProfile() 결과)을 받아 지금 적용될 표지 스타일 행을 반환한다.
// 회원이 고른 스타일(cover_style_id)이 있으면 그것을, 없으면(또는 그 스타일이
// 삭제되어 더 없으면) 관리자가 지정한 기본 스타일을 반환한다. 관리자가 스타일을
// 하나도 등록하지 않았다면 null을 반환한다.
async function getMyEffectiveCoverStyle(profile){
    if(profile && profile.cover_style_id){
        const { data, error } = await supabaseClient
            .from("cover_styles")
            .select("id, name, image_path, name_x_ratio, name_y_ratio, is_default")
            .eq("id", profile.cover_style_id)
            .maybeSingle();
        if(!error && data) return data;
    }
    const { data, error } = await supabaseClient
        .from("cover_styles")
        .select("id, name, image_path, name_x_ratio, name_y_ratio, is_default")
        .eq("is_default", true)
        .maybeSingle();
    if(error){
        console.error(error);
        return null;
    }
    return data || null;
}

// 회원 본인이 사용할 표지 스타일을 고른다. styleId를 null로 주면 선택을 해제하고
// 관리자의 기본 스타일을 다시 따르게 된다.
async function updateMyCoverStyle(styleId){
    const { error } = await supabaseClient.rpc("update_my_cover_style", { p_style_id: styleId });
    if(error) return { ok:false, message: error.message };
    return { ok:true };
}

/* ---- 아래는 관리자 전용(admin.html) ---- */

// 새 스타일 이미지를 Storage에 올린다(styles/<uuid>.png). 실제 cover_styles 행 생성은
// createCoverStyle에서 같은 id로 한 번에 처리한다.
async function uploadCoverStyleImage(styleId, file){
    const blob = await fileToPngBlob(file, 1600);
    const path = "styles/" + styleId + ".png";
    const { error } = await supabaseClient.storage
        .from("cover-images")
        .upload(path, blob, { upsert:true, contentType:"image/png" });
    if(error) throw new Error(error.message);
    return path;
}

// 새 표지 스타일을 등록한다(이미지 업로드 + cover_styles 행 생성을 한 번에 처리).
async function createCoverStyle(name, file, nameXRatio, nameYRatio){
    try{
        const styleId = (crypto.randomUUID ? crypto.randomUUID() : (Date.now() + "-" + Math.random().toString(16).slice(2)));
        const path = await uploadCoverStyleImage(styleId, file);
        const { data: existing } = await supabaseClient.from("cover_styles").select("id");
        const isFirst = !existing || existing.length === 0;
        const { error } = await supabaseClient.from("cover_styles").insert({
            id: styleId,
            name: name,
            image_path: path,
            name_x_ratio: nameXRatio,
            name_y_ratio: nameYRatio,
            is_default: isFirst, // 첫 스타일은 자동으로 기본 스타일로 지정
        });
        if(error) return { ok:false, message: error.message };
        return { ok:true, id: styleId };
    }catch(err){
        return { ok:false, message: err.message };
    }
}

// 기존 스타일의 이름/고객명 배지 위치를 수정한다. changes에는 { name?, name_x_ratio?, name_y_ratio? }.
async function updateCoverStyle(styleId, changes){
    const { error } = await supabaseClient.from("cover_styles").update(changes).eq("id", styleId);
    if(error) return { ok:false, message: error.message };
    return { ok:true };
}

// 스타일을 삭제한다(Storage의 이미지 파일도 함께 지운다).
async function deleteCoverStyle(styleId){
    await supabaseClient.storage.from("cover-images").remove(["styles/" + styleId + ".png"]);
    const { error } = await supabaseClient.from("cover_styles").delete().eq("id", styleId);
    if(error) return { ok:false, message: error.message };
    return { ok:true };
}

// 주어진 스타일을 "기본 스타일"로 지정한다(다른 스타일의 기본 지정은 자동으로 해제됨).
async function setDefaultCoverStyle(styleId){
    const { error } = await supabaseClient.rpc("set_default_cover_style", { p_style_id: styleId });
    if(error) return { ok:false, message: error.message };
    return { ok:true };
}

// 포인트 순위(누적/현재) -- 대시보드에서 회원 누구나 볼 수 있도록, profiles 테이블을
// 직접 열람할 수 없는 일반 회원도 별명+포인트만 안전하게 조회할 수 있는 전용 함수를 쓴다.
// (profiles 테이블 자체는 RLS상 본인 것 또는 관리자만 조회 가능하다.)
async function getPointRankings(){
    const { data, error } = await supabaseClient.rpc("get_point_rankings");
    if(error){
        console.error(error);
        return [];
    }
    return data || [];
}

// 관리자(wkdwlstn3@naver.com)가 등록해둔 마스터 플랜 목록을 가져온다.
// 회원이 자신의 마스터 탭에서 "관리자 마스터 불러오기" 버튼을 눌렀을 때 사용한다.
// (coverage_master_plans는 본인 소유 행만 조회 가능한 RLS이므로, 이 RPC를 통해
// 관리자 계정의 플랜만 안전하게 조회한다.)
async function getAdminMasterPlans(){
    const { data, error } = await supabaseClient.rpc("get_admin_master_plans");
    if(error){
        console.error(error);
        return [];
    }
    return data || [];
}

// 누적포인트 상품 안내 -- "특정 누적 포인트를 달성하면 무엇을 주는지"를 관리자가 자유
// 텍스트로 적어두면, 대시보드의 누적 포인트 순위 카드에서 회원 누구나 볼 수 있다.
// 행이 하나만 존재하는 단일 텍스트 상자이며, 없으면 빈 문자열을 반환한다.
async function getCumulativeRewardInfo(){
    const { data, error } = await supabaseClient
        .from("cumulative_reward_info")
        .select("id, content, updated_at")
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();
    if(error){
        console.error(error);
        return "";
    }
    return (data && data.content) || "";
}

// 기존 행이 있으면 덮어쓰고, 없으면 새로 만든다(항상 한 행만 유지).
async function adminSaveCumulativeRewardInfo(content){
    const { data: existing, error: selErr } = await supabaseClient
        .from("cumulative_reward_info")
        .select("id")
        .limit(1)
        .maybeSingle();
    if(selErr){
        console.error(selErr);
        return { ok:false, message: selErr.message };
    }
    if(existing && existing.id){
        const { error } = await supabaseClient
            .from("cumulative_reward_info")
            .update({ content: content, updated_at: new Date().toISOString() })
            .eq("id", existing.id);
        if(error){
            console.error(error);
            return { ok:false, message: error.message };
        }
        return { ok:true };
    } else {
        const { error } = await supabaseClient
            .from("cumulative_reward_info")
            .insert({ content: content });
        if(error){
            console.error(error);
            return { ok:false, message: error.message };
        }
        return { ok:true };
    }
}

// ===== Market J (포인트로 상품을 구매하는 페이지) =====

// 등록된 상품 전체 목록을 가져온다(관리자 관리 화면은 판매중지 상품도 함께 보여줘야 하므로
// 활성/비활성 구분 없이 전부 반환한다 -- 회원용 화면에서는 호출하는 쪽에서 is_active로 걸러쓴다).
async function getMarketItems(){
    const { data, error } = await supabaseClient
        .from("market_items")
        .select("id, name, description, point_cost, is_active, sort_order, updated_at")
        .order("sort_order", { ascending: true });
    if(error){
        console.error(error);
        return [];
    }
    return data || [];
}

async function adminAddMarketItem(name, description, pointCost, sortOrder){
    const { data, error } = await supabaseClient
        .from("market_items")
        .insert({ name: name, description: description, point_cost: pointCost, sort_order: sortOrder })
        .select("id, name, description, point_cost, is_active, sort_order")
        .single();
    if(error){
        console.error(error);
        return { ok:false, message: error.message };
    }
    return { ok:true, row:data };
}

async function adminSaveMarketItem(id, name, description, pointCost, isActive){
    const { error } = await supabaseClient
        .from("market_items")
        .update({ name: name, description: description, point_cost: pointCost, is_active: isActive, updated_at: new Date().toISOString() })
        .eq("id", id);
    if(error){
        console.error(error);
        return { ok:false, message: error.message };
    }
    return { ok:true };
}

async function adminDeleteMarketItem(id){
    const { error } = await supabaseClient
        .from("market_items")
        .delete()
        .eq("id", id);
    if(error){
        console.error(error);
        return { ok:false, message: error.message };
    }
    return { ok:true };
}

// 회원이 상품을 구매한다. 포인트 확인/차감과 주문 기록/포인트 로그 기록을 서버(DB 함수)에서
// 한번에 안전하게 처리한다(클라이언트에서 포인트를 직접 깎지 않음).
async function purchaseMarketItem(itemId){
    const { data, error } = await supabaseClient.rpc("purchase_market_item", { p_item_id: itemId });
    if(error){
        console.error(error);
        return { ok:false, message: error.message };
    }
    return data; // { ok, message } 또는 { ok:true, order_id }
}

// 내가 구매한 내역(Market J 페이지 하단에 표시).
async function getMyMarketOrders(){
    const { data:{ session } } = await supabaseClient.auth.getSession();
    if(!session) return [];
    const { data, error } = await supabaseClient
        .from("market_orders")
        .select("id, item_name, point_cost, status, created_at")
        .eq("user_id", session.user.id)
        .order("created_at", { ascending: false });
    if(error){
        console.error(error);
        return [];
    }
    return data || [];
}

// 관리자용: 전체 구매 내역(누가 무엇을 구매했는지 확인 + 처리 상태 변경).
async function getAllMarketOrders(){
    const { data, error } = await supabaseClient
        .from("market_orders")
        .select("id, item_name, point_cost, status, created_at, user_id")
        .order("created_at", { ascending: false });
    if(error){
        console.error(error);
        return [];
    }
    return data || [];
}

async function adminUpdateMarketOrderStatus(id, status){
    const { error } = await supabaseClient
        .from("market_orders")
        .update({ status: status })
        .eq("id", id);
    if(error){
        console.error(error);
        return { ok:false, message: error.message };
    }
    return { ok:true };
}

/* ============================================================================
   당겨서 새로고침 (휴대폰 앱 전용)
   화면 맨 위에서 아래로 끝까지 당기면 동그란 새로고침 버튼이 내려오고, 손을 떼면 새로고침된다.
   - 위드파트너 앱(WebView)과 아이폰 홈 화면 앱에서만 켠다. 일반 크롬은 원래 이 기능이 있어서
     겹치지 않게 뺀다.
   - 표·목록 안쪽을 스크롤하던 중이거나, 그림판(캔버스)·입력칸·창(모달) 위에서는 동작하지 않는다.
   ============================================================================ */
(function wpPullToRefresh(){
  try{
    var ua = navigator.userAgent || '';
    var inApp = /WithPartnersApp/i.test(ua) || window.navigator.standalone === true;
    if(!inApp || window.__wpPtr) return;
    window.__wpPtr = true;
    var THRESH = 84, MAX = 130;
    var startY = 0, startX = 0, pull = 0, tracking = false, active = false, busy = false, el = null;

    function make(){
      if(el) return el;
      el = document.createElement('div');
      el.setAttribute('aria-hidden', 'true');
      el.style.cssText = 'position:fixed;left:50%;top:0;z-index:2147483000;width:44px;height:44px;margin-left:-22px;' +
        'border-radius:50%;background:#fff;box-shadow:0 3px 12px rgba(15,37,69,.28);display:flex;align-items:center;' +
        'justify-content:center;transform:translateY(-60px);opacity:0;pointer-events:none;will-change:transform,opacity;';
      el.innerHTML = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="#1d3f7a" stroke-width="2.4" ' +
        'stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg>';
      document.body.appendChild(el);
      return el;
    }
    function paint(p, animate){
      var e = make();
      e.style.transition = animate ? 'transform .2s ease, opacity .2s ease' : 'none';
      e.style.transform = 'translateY(' + (p - 60) + 'px) rotate(' + Math.round(p * 2.6) + 'deg)';
      e.style.opacity = String(Math.min(1, p / 50));
      var ready = p >= THRESH;
      e.style.background = ready ? '#1d3f7a' : '#fff';
      e.firstChild.setAttribute('stroke', ready ? '#fff' : '#1d3f7a');
    }
    // 손가락 아래에 따로 스크롤되는 칸(표, 목록, 창)이 있고 그 칸이 맨 위가 아니면 당김으로 치지 않는다
    function blocked(t){
      for(var n = t; n && n !== document.body && n.nodeType === 1; n = n.parentElement){
        var tag = n.tagName;
        if(tag === 'CANVAS' || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
        if(n.isContentEditable || n.getAttribute('draggable') === 'true') return true;
        var cs = getComputedStyle(n);
        if(cs.position === 'fixed') return true;                       // 창(모달)·고정 메뉴 위
        if(cs.touchAction === 'none') return true;
        if(/(auto|scroll)/.test(cs.overflowY) && n.scrollHeight > n.clientHeight + 1 && n.scrollTop > 0) return true;
      }
      return false;
    }
    function topY(){ return window.scrollY || document.documentElement.scrollTop || 0; }

    document.addEventListener('touchstart', function(e){
      tracking = false; active = false; pull = 0;
      if(busy || e.touches.length !== 1 || topY() > 0) return;
      if(blocked(e.target)) return;
      tracking = true; startY = e.touches[0].clientY; startX = e.touches[0].clientX;
    }, { passive: true });
    document.addEventListener('touchmove', function(e){
      if(!tracking || e.touches.length !== 1) return;
      var dy = e.touches[0].clientY - startY, dx = e.touches[0].clientX - startX;
      if(!active){
        if(dy < 0 || topY() > 0 || Math.abs(dx) > Math.abs(dy)){ tracking = false; return; }
        if(dy < 12) return;
        active = true;
      }
      if(topY() > 0){ active = false; tracking = false; paint(0, true); return; }
      pull = Math.max(0, Math.min(MAX, (dy - 12) * 0.5));
      paint(pull, false);
    }, { passive: true });
    function end(){
      if(!active){ tracking = false; return; }
      tracking = false; active = false;
      if(pull >= THRESH){
        busy = true;
        var e = make();
        e.style.transition = 'transform .2s ease';
        e.style.transform = 'translateY(24px)';
        e.firstChild.style.animation = 'wpPtrSpin .7s linear infinite';
        if(!document.getElementById('wpPtrKf')){
          var st = document.createElement('style'); st.id = 'wpPtrKf';
          st.textContent = '@keyframes wpPtrSpin{to{transform:rotate(360deg)}}';
          document.head.appendChild(st);
        }
        setTimeout(function(){ location.reload(); }, 250);
      } else {
        paint(0, true);
      }
      pull = 0;
    }
    document.addEventListener('touchend', end, { passive: true });
    document.addEventListener('touchcancel', function(){ tracking = false; active = false; pull = 0; if(el) paint(0, true); }, { passive: true });
  }catch(e){}
})();

/* ============================================================================
   앱 업데이트 버튼 (휴대폰 앱 전용)
   앱을 켤 때 뜨는 자동 업데이트를 놓쳤어도, 새 버전이 있으면 화면 맨 위에 안내 줄이 뜨고
   「업데이트」를 누르면 앱이 새 버전을 받아 설치 화면을 띄운다. 최신 버전이면 아무것도 안 뜬다.
   (앱 1.16부터 지원 — 그 전 버전은 앱이 자기 버전을 알려 주지 못해서 표시하지 않는다)
   ============================================================================ */
(function wpAppUpdateBar(){
  try{
    var br = window.AndroidAutoFill;
    if(!br || typeof br.getAppVersionCode !== 'function' || typeof br.updateApp !== 'function') return;
    if(window.__wpUpdBar) return; window.__wpUpdBar = true;
    var mine = Number(br.getAppVersionCode()) || 0;
    fetch('app-version.json?t=' + Date.now(), { cache: 'no-store' }).then(function(r){ return r.json(); }).then(function(j){
      var latest = Number(j && j.versionCode) || 0;
      if(!(latest > mine)) return;
      function show(){
        if(document.getElementById('wpUpdBar')) return;
        var bar = document.createElement('div');
        bar.id = 'wpUpdBar';
        bar.style.cssText = 'display:flex;align-items:center;gap:10px;padding:9px 14px;background:#fff7e6;color:#7a4b00;' +
          'border-bottom:1px solid #f0d9a8;font-size:13.5px;line-height:1.4;font-family:inherit;position:relative;z-index:50;';
        var t = document.createElement('span');
        t.style.cssText = 'flex:1;min-width:0;';
        t.textContent = '📲 앱 새 버전' + (j.versionName ? ' ' + j.versionName : '') + '이 있어요' + (j.notes ? ' · ' + j.notes : '');
        var b = document.createElement('button');
        b.type = 'button';
        b.textContent = '업데이트';
        b.style.cssText = 'flex:none;border:0;border-radius:8px;background:#1d3f7a;color:#fff;font:inherit;font-weight:700;font-size:13.5px;padding:8px 14px;';
        b.addEventListener('click', function(){
          b.disabled = true; b.textContent = '받는 중…';
          try{ br.updateApp(); }catch(e){}
          setTimeout(function(){ b.disabled = false; b.textContent = '업데이트'; }, 15000);
        });
        bar.appendChild(t); bar.appendChild(b);
        document.body.insertBefore(bar, document.body.firstChild);
      }
      if(document.body) show(); else document.addEventListener('DOMContentLoaded', show);
    }).catch(function(){});
  }catch(e){}
})();

/* =========================================================================
   작은 움직임(디자인은 그대로, 움직임만) -- 모든 페이지 공통
   1) 버튼 눌림: 누르면 살짝 작아졌다가 튕기듯 돌아온다
   2) 창 열림: 팝업 창이 살짝 커지면서 나타난다
   3) 마우스 조명: 대시보드 기능 카드 위에 마우스를 올리면 그 자리만 은은하게 밝아진다(PC)
   - 기기에서 「동작 줄이기」를 켜 두면 전부 꺼진다.
   - scale 속성만 쓰기 때문에 각 페이지가 transform으로 잡아 둔 위치는 건드리지 않는다.
   - :where()로 우선순위를 0으로 두어, 페이지마다 따로 정한 스타일이 항상 이긴다.
   ========================================================================= */
(function wpMotion(){
  try{
    if(window.__wpMotion) return; window.__wpMotion = true;
    var css = '@media (prefers-reduced-motion: no-preference){' +
      ':where(button,.feature-card,.cu-btn,[role="button"]):where(:not([draggable="true"])){transition:scale .26s cubic-bezier(.34,1.56,.64,1);}' +
      ':where(button,.cu-btn,[role="button"]):where(:not(:disabled):not([draggable="true"])):active{scale:.95;transition-duration:.07s;}' +
      ':where(.feature-card):active{scale:.975;transition-duration:.07s;}' +
      '@keyframes wpPopIn{from{opacity:0;scale:.95;}to{opacity:1;scale:1;}}' +
      ':where(.modal-card,.md-card,.cm-card,.dxm-card){animation:wpPopIn .2s cubic-bezier(.2,.85,.3,1.15);}' +
      '}' +
      '@media (hover:hover) and (prefers-reduced-motion: no-preference){' +
      '.feature-card:hover{background-image:radial-gradient(circle 170px at var(--wp-mx,50%) var(--wp-my,50%),rgba(28,58,110,.11),rgba(28,58,110,0) 72%);}' +
      '}';
    var st = document.createElement('style'); st.id = 'wpMotionStyle'; st.textContent = css;
    (document.head || document.documentElement).appendChild(st);
    document.addEventListener('pointermove', function(e){
      if(e.pointerType && e.pointerType !== 'mouse') return;
      var c = e.target && e.target.closest ? e.target.closest('.feature-card') : null;
      if(!c) return;
      var r = c.getBoundingClientRect();
      c.style.setProperty('--wp-mx', (e.clientX - r.left) + 'px');
      c.style.setProperty('--wp-my', (e.clientY - r.top) + 'px');
    }, { passive: true });
  }catch(e){}
})();

/* =========================================================================
   왼쪽 메뉴 -- 모든 페이지 공통. 어느 화면에서든 다른 기능으로 바로 갈 수 있다.
   - 묶음(업무/기능 …)과 순서는 관리자 → 「대시보드 카드 분류 · 순서」에서 정한 값을 그대로 쓴다.
     (site_settings 의 dashboard_card_groups / dashboard_card_order)
   - 위쪽 줄은 흰색이고(왼쪽: 지금 위치, 오른쪽: 보유 포인트와 내 사진·이름 — 누르면 프로필/이용 규칙/로그아웃),
     내 사진은 프로필 화면에서 올린다(저장소 team-files 의 {내 uid}/profile/avatar.jpg, 본인만 볼 수 있음).
   - 위쪽 줄은 화면을 내려도 맨 위에 붙어 있고, 그 줄 왼쪽의 ☰ 를 누르면 메뉴가 옆에서 나온다(PC·휴대폰 공통).
   - PC(폭 1100px 이상): 왼쪽에 메뉴가 펼쳐져 있다. 화면을 내리면 메뉴는 화면과 함께 올라가고(따라오지 않음),
     내려간 상태에서는 위쪽 줄의 ☰ 로 메뉴를 연다. 맨 위에서 ☰ 나 「«」를 누르면 메뉴가 접히고,
     접힌 상태에서는 화면 왼쪽 끝에 마우스를 대면 메뉴가 나왔다가 벗어나면 다시 들어간다(📌 로 다시 고정).
   - 휴대폰·좁은 화면: 메뉴는 숨겨져 있고 ☰ 를 누르면 나온다.
   - 로그인 화면 등에는 붙이지 않는다. 로그인이 안 돼 있으면 보이지 않는다.
   ========================================================================= */
(function wpSideNav(){
  try{
    if(window.__wpSideNav) return; window.__wpSideNav = true;
    var page = (location.pathname.split('/').pop() || 'index.html').toLowerCase();
    var SKIP = ['', 'index.html', 'login.html', 'signup.html', 'reset-password.html', 'update-password.html', 'email-confirmed.html', 'view.html', 'mobile-app.html'];
    if(SKIP.indexOf(page) >= 0 || typeof supabaseClient === 'undefined') return;
    var ITEMS = {
      history:     { i: '📋', n: '병력정리',        h: 'history.html' },
      coverage:    { i: '📊', n: '보장분석표',      h: 'coverage.html' },
      analysis:    { i: '🔎', n: '보장 한눈에 보기', h: 'analysis.html' },
      family:      { i: '👨‍👩‍👧‍👦', n: '가족보장분석',    h: 'family-coverage.html' },
      confirm:     { i: '✅', n: '3종확인서',       h: 'confirm-helper.html' },
      customers:   { i: '👥', n: '고객리스트',      h: 'customers.html' },
      attendance:  { i: '🗓️', n: '팀 벌금',         h: 'attendance.html' },
      schedule:    { i: '📅', n: '일정',            h: 'schedule.html' },
      convenience: { i: '🧰', n: '편의',            h: 'convenience.html' },
      games:       { i: '🎮', n: '게임',            h: 'games.html' },
      team:        { i: '🧑‍💼', n: '팀원관리',        h: 'team.html', sm: true }
    };
    var DEF = ['history', 'coverage', 'analysis', 'family', 'confirm', 'customers', 'attendance', 'schedule', 'convenience', 'games', 'team'];
    var KEY = 'wp_side_v1', W = 240, WIDE = '(min-width:1100px)';
    var st = { uid: '', groups: [], order: [], admin: false, sm: false, fold: {}, hidden: false, name: '', points: null, role: '', off: [], lock: 0 };
    try{ var j = JSON.parse(localStorage.getItem(KEY) || 'null'); if(j && typeof j === 'object') for(var k in st) if(k in j) st[k] = j[k]; }catch(e){}
    function save(){ try{ localStorage.setItem(KEY, JSON.stringify(st)); }catch(e){} }
    var root = document.documentElement, mq = window.matchMedia ? window.matchMedia(WIDE) : { matches: true };
    root.classList.add('wp-pg-' + page.replace(/\.html$/, '').replace(/[^a-z0-9-]/g, ''));
    // 고정된 위쪽 줄의 높이를 재서, 그 아래에 붙는 것들(시트 탭 등)의 위치와 ☰ 버튼의 세로 위치를 맞춘다
    function measure(){
      try{
        var bar = document.querySelector('.navbar,.wpnav,.topbar'), h = 0;
        if(bar && getComputedStyle(bar).display !== 'none'){
          h = bar.offsetHeight;
          root.style.setProperty('--wp-btn-top', Math.max(4, Math.round((Math.min(h, 64) - 40) / 2)) + 'px');
        }
        root.style.setProperty('--wp-top', (bar && bar.className.indexOf('topbar') < 0 ? h : 0) + 'px');
      }catch(e){}
    }
    function sync(){
      var on = !!st.uid && mq.matches && !st.hidden;
      root.classList.toggle('wp-side', !!st.uid);
      root.classList.toggle('wp-side-on', on);
      measure();
    }
    var css = '#wpSide{position:fixed;left:0;top:0;bottom:0;width:' + W + 'px;z-index:300;background:#fff;border-right:1px solid #e3e7ef;display:none;flex-direction:column;padding:20px 12px 12px;overflow-y:auto;overscroll-behavior:contain;transform:translateX(-102%);transition:transform .22s ease;font-family:"Pretendard Variable",Pretendard,"Noto Sans KR",-apple-system,BlinkMacSystemFont,"Malgun Gothic",sans-serif;font-size:14.5px;line-height:1.3;color:#3a4660;box-sizing:border-box;text-align:left;}' +
      '#wpSide *{box-sizing:border-box;}' +
      'html.wp-side #wpSide{display:flex;}' +
      'html.wp-side-on #wpSide,html.wp-side-open #wpSide{transform:none;}' +
      '#wpSide .wps-brand{font-size:19px;font-weight:800;color:#12264a;letter-spacing:-.02em;padding:4px 12px 16px;text-decoration:none;display:block;}' +
      '#wpSide .wps-brand span{color:#2c4f9c;}' +
      '#wpSide a.wps-i{display:flex;align-items:center;gap:12px;padding:10px 12px;margin:2px 0;border-radius:12px;color:#3a4660;text-decoration:none;font-weight:500;cursor:pointer;}' +
      '#wpSide a.wps-i em{font-style:normal;width:22px;text-align:center;flex:none;font-size:16px;}' +
      '#wpSide a.wps-i span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}' +
      '#wpSide a.wps-i:hover{background:#f1f4f9;}' +
      '#wpSide a.wps-i.on{background:#12264a;color:#fff;font-weight:700;box-shadow:0 6px 16px rgba(18,38,74,.24);}' +
      '#wpSide .wps-g{margin-top:12px;}' +
      '#wpSide .wps-gt{display:flex;align-items:center;width:100%;border:0;background:none;padding:8px 12px 6px;font:inherit;font-size:13.5px;font-weight:800;color:#12264a;cursor:pointer;text-align:left;}' +
      '#wpSide .wps-gt i{margin-left:auto;font-style:normal;color:#8a94a8;font-size:12px;transition:rotate .18s;}' +
      '#wpSide .wps-g.fold .wps-gt i{rotate:-90deg;}' +
      '#wpSide .wps-g.fold .wps-list{display:none;}' +
      '#wpSide .wps-foot{margin-top:auto;padding-top:10px;}' +
      '#wpSide .wps-foot::before{content:"";display:block;border-top:1px solid #e3e7ef;margin:10px 4px 8px;}' +
      '#wpSide .wps-hide{display:none;width:100%;border:0;background:none;font:inherit;font-size:12.5px;color:#8a94a8;padding:8px 12px;text-align:left;cursor:pointer;border-radius:10px;}' +
      '#wpSide .wps-hide:hover{background:#f1f4f9;color:#3a4660;}' +
      '#wpSideBtn{position:fixed;left:10px;top:var(--wp-btn-top,8px);z-index:299;width:40px;height:40px;border-radius:11px;border:0;background:#f1f4f9;color:#3a4660;font-size:18px;line-height:1;display:none;align-items:center;justify-content:center;cursor:pointer;padding:0;}' +
      /* 위쪽 네이비 줄은 항상 화면 위에 고정하고, ☰ 버튼은 그 줄 안에 둔다 */
      'html.wp-side .navbar,html.wp-side .wpnav{position:sticky;top:0;z-index:250;}' +
      'html.wp-side .sheettabs,html.wp-side .sch-toolbar,html.wp-side .lk-nav{top:var(--wp-top,0px);}' +
      /* 보장분석표는 휴대폰에서 가로 넘침을 hidden 으로 막는데, 그러면 위쪽 고정이 안 먹는다. 같은 효과의 clip 으로 바꾼다 */
      '@media (max-width:700px){html.wp-pg-coverage,html.wp-pg-coverage body{overflow-x:clip;}}' +
      'html.wp-side #wpSideBtn{display:flex;}' +
      'html.wp-side-open #wpSideBtn{display:none;}' +
      '#wpSideDim{position:fixed;inset:0;z-index:2090;background:rgba(8,16,32,.45);display:none;}' +
      'html.wp-side-open #wpSideDim{display:block;}' +
      'html.wp-side .topbar{padding-left:60px;}' +
      /* ---- 위쪽 줄: 흰색. 왼쪽은 지금 위치, 오른쪽은 보유 포인트와 내 사진·이름 ---- */
      'html.wp-side .navbar,html.wp-side .wpnav{background:#fff !important;color:#16223a;border-bottom:1px solid #e3e7ef;height:56px;min-height:56px;padding:0 20px 0 60px !important;justify-content:flex-start !important;gap:10px;box-sizing:border-box;font-family:"Pretendard Variable",Pretendard,"Noto Sans KR",-apple-system,BlinkMacSystemFont,"Malgun Gothic",sans-serif;}' +
      'html.wp-side .navbar>.brand,html.wp-side .navbar>nav,html.wp-side .wpnav>.brand,html.wp-side .wpnav>nav{display:none !important;}' +
      'html.wp-side.wp-pg-analysis .app{min-height:calc(100vh - 56px);}' +
      '.wpt-crumb{font-size:14px;color:#8a94a8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;letter-spacing:-.01em;}' +
      '.wpt-crumb i{font-style:normal;color:#c3cad6;margin:0 8px;}' +
      '.wpt-crumb b{color:#16223a;font-weight:700;}' +
      '.wpt-r{margin-left:auto;display:flex;align-items:center;gap:10px;flex:none;}' +
      '.wpt-pt{background:#eef3ff;color:#2c4f9c;font-weight:700;border-radius:999px;padding:6px 12px;font-size:13px;line-height:1.3;white-space:nowrap;}' +
      '.wpt-pt small{font-weight:500;opacity:.75;margin-right:5px;font-size:12px;}' +
      '.wpt-me{display:flex;align-items:center;gap:8px;padding:4px 12px 4px 4px;border-radius:999px;border:1px solid #e3e7ef;background:#fff;color:#16223a;font:inherit;font-size:14px;font-weight:600;line-height:1.2;cursor:pointer;max-width:220px;}' +
      '.wpt-me:hover{background:#f6f8fc;}' +
      '.wpt-me .wpt-nm{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}' +
      '.wpt-me small{opacity:.55;font-size:10px;}' +
      '.wpt-av{display:inline-flex;align-items:center;justify-content:center;border-radius:50%;background:#2c4f9c center/cover no-repeat;color:#fff;font-weight:700;flex:none;overflow:hidden;line-height:1;}' +
      '.wpt-av.has{color:transparent;}' +
      '#wpMenu{position:fixed;right:16px;top:60px;width:236px;max-width:calc(100vw - 24px);z-index:2200;background:#fff;border:1px solid #e3e7ef;border-radius:14px;box-shadow:0 14px 34px rgba(18,38,74,.16);padding:8px;color:#16223a;font-family:"Pretendard Variable",Pretendard,"Noto Sans KR",-apple-system,BlinkMacSystemFont,"Malgun Gothic",sans-serif;font-size:14px;line-height:1.35;text-align:left;}' +
      '#wpMenu[hidden]{display:none;}' +
      '#wpMenu .wpm-hd{display:flex;gap:10px;align-items:center;padding:10px 10px 12px;border-bottom:1px solid #eef1f6;margin-bottom:4px;}' +
      '#wpMenu .wpm-hd b{display:block;font-size:14.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:150px;}' +
      '#wpMenu .wpm-hd small{color:#8a94a8;font-size:12px;}' +
      '#wpMenu a{display:block;padding:10px 12px;border-radius:9px;color:#16223a;text-decoration:none;cursor:pointer;}' +
      '#wpMenu a:hover,#wpMenu a:focus{background:#f1f4f9;outline:none;}' +
      '#wpMenu a.out{color:#c0392b;}' +
      /* 팀 벌금 화면은 자체 위쪽 줄을 쓰므로 색만 맞추고, 동그라미에 내 사진을 넣는다 */
      'html.wp-side .topbar{background:#fff;border-bottom:1px solid #e3e7ef;}' +
      'html.wp-side .topbar .logo{display:none;}html.wp-side .topbar::before{content:"팀 벌금";font-weight:700;font-size:15px;color:#16223a;white-space:nowrap;}html.wp-side .topbar .chip-user{white-space:nowrap;}' +
      'html.wp-has-av .topbar .chip-user .avatar{background:var(--wp-av) center/cover no-repeat;color:transparent;}' +
      '@media (max-width:700px){html.wp-side .navbar,html.wp-side .wpnav{padding:0 12px 0 58px !important;gap:8px;}.wpt-crumb{font-size:15px;}.wpt-crumb span,.wpt-crumb i{display:none;}.wpt-pt small{display:none;}.wpt-me{padding:3px;border:0;}.wpt-me .wpt-nm,.wpt-me small{display:none;}.wpt-r{gap:6px;}#wpMenu{right:10px;}}' +
      /* 프로필 화면의 사진 칸 */
      '#wpAvCard{background:#fff;border:1px solid #e3e7ef;border-radius:16px;padding:22px;text-align:center;margin-bottom:20px;}' +
      '#wpAvCard .wpt-av{margin:0 auto 12px;}#wpAvCard b{display:block;font-size:17px;color:#12264a;}#wpAvCard .wpa-sub{color:#8a94a8;font-size:13px;}' +
      '#wpAvCard .wpa-btns{display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:16px;}' +
      '#wpAvCard button{padding:10px 16px;border-radius:10px;font:inherit;font-weight:700;font-size:13.5px;border:0;cursor:pointer;}' +
      '#wpAvCard button.p{background:#12264a;color:#fff;}#wpAvCard button.g{background:#f1f4f9;color:#3a4660;}#wpAvCard button:disabled{opacity:.5;cursor:default;}' +
      '#wpAvCard .wpa-msg{font-size:12.5px;color:#8a94a8;margin-top:10px;min-height:18px;}#wpAvCard .wpa-msg.err{color:#c0392b;}' +
      '@media ' + WIDE + '{' +
        /* PC: 메뉴는 왼쪽에 펼쳐 두되 화면과 함께 올라간다(고정 아님). 왼쪽 흰 칸은 본문 배경으로 끝까지 이어 그린다 */
        'html.wp-side-on body{padding-left:' + W + 'px;background-image:linear-gradient(to right,#fff ' + (W - 1) + 'px,#e3e7ef ' + (W - 1) + 'px,#e3e7ef ' + W + 'px,rgba(255,255,255,0) ' + W + 'px);background-repeat:repeat-y;}' +
        'html.wp-side-on:not(.wp-side-open):not(.wp-side-peek) #wpSide{position:absolute;bottom:auto;min-height:100vh;overflow:visible;border-right:0;background:transparent;z-index:200;}' +
        'html.wp-side-on #wpSideBtn{left:' + (W + 10) + 'px;}' +
        'html.wp-side-on #app .nav{left:' + W + 'px;}' +
        '#wpSide .wps-hide{display:block;}' +
        'html.wp-side #wpSideEdge{display:block;}' +
      '}' +
      'html.wp-side-open #wpSide{position:fixed;bottom:0;z-index:2100;background:#fff;box-shadow:14px 0 40px rgba(8,16,32,.25);}' +
      /* PC: 메뉴를 접어 둔 상태에서 화면 왼쪽 끝에 마우스를 대면 메뉴가 옆에서 나오고, 벗어나면 다시 들어간다 */
      '#wpSideEdge{position:fixed;left:0;top:0;bottom:0;width:10px;z-index:298;display:none;}' +
      'html.wp-side-peek #wpSide{position:fixed;top:0;bottom:0;min-height:0;overflow-y:auto;transform:none;z-index:2100;background:#fff;border-right:1px solid #e3e7ef;box-shadow:14px 0 40px rgba(8,16,32,.18);}' +
      '#wpSide .wps-pin{position:absolute;right:10px;top:18px;width:30px;height:30px;border:0;border-radius:8px;background:none;color:#8a94a8;font-size:15px;line-height:1;cursor:pointer;padding:0;}' +
      '#wpSide .wps-pin:hover{background:#f1f4f9;color:#3a4660;}' +
      '@media (max-width:1099px){#wpSide .wps-pin{display:none;}}' +
      '@media print{#wpSide,#wpSideBtn,#wpSideDim,#wpMenu{display:none !important;}html.wp-side-on body{padding-left:0 !important;}}' +
      '@media (prefers-reduced-motion: reduce){#wpSide{transition:none;}}';
    var stEl = document.createElement('style'); stEl.id = 'wpSideStyle'; stEl.textContent = css;
    (document.head || root).appendChild(stEl);
    sync();
    var side = null, btn = null, dim = null, edge = null, peekT = null;
    function peekOn(){
      clearTimeout(peekT);
      if(!mq.matches || root.classList.contains('wp-side-open')) return;
      if(!st.hidden && (window.scrollY || 0) < 120) return;   // 메뉴가 이미 보이는 상태
      root.classList.add('wp-side-peek');
    }
    function peekOff(){ clearTimeout(peekT); peekT = setTimeout(function(){ root.classList.remove('wp-side-peek'); }, 280); }
    function setPinned(on){ st.hidden = !on; save(); clearTimeout(peekT); root.classList.remove('wp-side-open'); root.classList.remove('wp-side-peek'); sync(); build(); }
    function el(tag, cls, text){ var e = document.createElement(tag); if(cls) e.className = cls; if(text != null) e.textContent = text; return e; }
    /* 벌금 미납 사용 제한: 지난달까지의 벌금이 미납인 회원은 아래 5가지 기능을 못 쓴다.
       대상자 명단은 팀 벌금 화면이 site_settings 의 fine_lock 에 올려 둔다({ month, users: { uid: 미납액 } }). */
    var LOCK_IDS = ['history', 'coverage', 'analysis', 'family', 'confirm'];
    function lockedPage(h){
      if(!st.lock || st.admin) return false;
      h = String(h || '').split('#')[0].split('?')[0].split('/').pop().toLowerCase();
      for(var i = 0; i < LOCK_IDS.length; i++) if(ITEMS[LOCK_IDS[i]].h === h) return true;
      return false;
    }
    function lockBox(full){
      var old = document.getElementById('wpLock'); if(old) old.remove();
      var o = el('div'); o.id = 'wpLock';
      o.style.cssText = 'position:fixed;inset:0;z-index:5000;display:flex;align-items:center;justify-content:center;padding:20px;background:' + (full ? '#f4f6fb' : 'rgba(8,16,32,.55)') + ';font-family:"Pretendard Variable",Pretendard,sans-serif;';
      var b = el('div'); b.style.cssText = 'background:#fff;border-radius:18px;max-width:380px;width:100%;padding:28px 22px 20px;text-align:center;box-shadow:0 24px 60px rgba(8,16,32,.25);';
      var ic = el('div', '', '🔒'); ic.style.cssText = 'font-size:40px;line-height:1;margin-bottom:10px;';
      var t = el('div', '', '벌금 미납으로 사용 금지'); t.style.cssText = 'font-size:19px;font-weight:800;color:#b91c1c;letter-spacing:-.02em;';
      var d = el('div', '', '지난달까지의 벌금 ' + Number(st.lock).toLocaleString('ko-KR') + '원이 미납이에요. 납부하고 관리자 확인이 끝나면 다시 쓸 수 있어요.'); d.style.cssText = 'font-size:14px;line-height:1.6;color:#4a566b;margin:10px 0 18px;';
      var row = el('div'); row.style.cssText = 'display:flex;gap:8px;justify-content:center;flex-wrap:wrap;';
      function bt(txt, pri, fn){ var x = el('button', '', txt); x.type = 'button'; x.style.cssText = 'border:1px solid ' + (pri ? '#12264a' : '#d5dbe7') + ';background:' + (pri ? '#12264a' : '#fff') + ';color:' + (pri ? '#fff' : '#16223a') + ';border-radius:10px;padding:10px 16px;font:inherit;font-weight:700;font-size:14px;cursor:pointer;'; x.addEventListener('click', fn); row.appendChild(x); }
      bt('벌금 내러 가기', true, function(){ location.href = 'attendance.html'; });
      if(full) bt('대시보드로', false, function(){ location.href = 'dashboard.html'; });
      else bt('닫기', false, function(){ o.remove(); });
      b.appendChild(ic); b.appendChild(t); b.appendChild(d); b.appendChild(row); o.appendChild(b);
      (document.body || document.documentElement).appendChild(o);
    }
    function lockCheck(){
      var o = document.getElementById('wpLock');
      if(lockedPage(page)){ if(!o || !o.getAttribute('data-full')){ lockBox(true); document.getElementById('wpLock').setAttribute('data-full', '1'); } }
      else if(o && o.getAttribute('data-full')) o.remove();
    }
    // 막힌 기능으로 가는 링크(왼쪽 메뉴·대시보드 카드 등)를 누르면 이동하지 않고 안내만 띄운다
    document.addEventListener('click', function(e){
      try{
        var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
        if(!a || !lockedPage(a.getAttribute('href'))) return;
        e.preventDefault(); e.stopPropagation(); lockBox(false);
      }catch(err){}
    }, true);
    function link(icon, name, href, on){
      var a = el('a', 'wps-i' + (on ? ' on' : '')); a.href = href;
      a.appendChild(el('em', '', icon)); a.appendChild(el('span', '', name));
      if(lockedPage(href)){ a.style.opacity = '.45'; var lk = el('small', '', '🔒'); lk.style.cssText = 'margin-left:auto;font-size:12px;'; a.appendChild(lk); a.title = '벌금 미납으로 사용 금지'; }
      if(on) a.setAttribute('aria-current', 'page');
      return a;
    }
    // 관리자가 숨긴 기능(site_settings 의 dashboard_card_hidden)은 회원 메뉴에서 뺀다. 관리자에게는 그대로 보인다.
    function isOff(id){ return Array.isArray(st.off) && st.off.indexOf(id) >= 0; }
    function visible(id){ var it = ITEMS[id]; return !!it && (!it.sm || st.sm) && (st.admin || !isOff(id)); }
    function build(){
      if(!document.body) return;
      if(!side){
        side = el('aside'); side.id = 'wpSide'; side.setAttribute('aria-label', '메뉴');
        btn = el('button', '', '☰'); btn.id = 'wpSideBtn'; btn.type = 'button'; btn.setAttribute('aria-label', '메뉴 열기');
        dim = el('div'); dim.id = 'wpSideDim';
        document.body.appendChild(dim); document.body.appendChild(side); document.body.appendChild(btn);
        btn.addEventListener('click', function(){
          // PC에서 「메뉴 접기」로 숨겨 둔 상태면 다시 펼치고, 그 밖에는 옆에서 나오는 메뉴를 연다
          if(mq.matches && !st.hidden && (window.scrollY || 0) < 120) setPinned(false);
          else { root.classList.remove('wp-side-peek'); root.classList.add('wp-side-open'); }
        });
        dim.addEventListener('click', function(){ root.classList.remove('wp-side-open'); });
        edge = el('div'); edge.id = 'wpSideEdge'; edge.setAttribute('aria-hidden', 'true'); document.body.appendChild(edge);
        edge.addEventListener('mouseenter', peekOn);
        edge.addEventListener('mouseleave', peekOff);
        side.addEventListener('mouseenter', function(){ clearTimeout(peekT); });
        side.addEventListener('mouseleave', function(){ if(root.classList.contains('wp-side-peek')) peekOff(); });
        document.addEventListener('keydown', function(e){ if(e.key === 'Escape') root.classList.remove('wp-side-open'); });
      }
      side.innerHTML = '';
      var brand = el('a', 'wps-brand'); brand.href = 'dashboard.html'; brand.appendChild(document.createTextNode('With ')); brand.appendChild(el('span', '', 'Partners'));
      side.appendChild(brand);
      var pin = el('button', 'wps-pin', st.hidden ? '📌' : '«'); pin.type = 'button';
      pin.title = st.hidden ? '메뉴 고정' : '메뉴 접기'; pin.setAttribute('aria-label', pin.title);
      pin.addEventListener('click', function(){ setPinned(!!st.hidden); });
      side.appendChild(pin);
      side.appendChild(link('🏠', '대시보드', 'dashboard.html', page === 'dashboard.html'));
      var used = {}, order = [];
      (Array.isArray(st.order) ? st.order : []).concat(DEF).forEach(function(id){ if(ITEMS[id] && order.indexOf(id) < 0) order.push(id); });
      function group(name, ids, plain){
        ids = ids.filter(visible); if(!ids.length) return;
        var g = el('div', 'wps-g' + (!plain && st.fold && st.fold[name] ? ' fold' : ''));
        if(!plain){
          var t = el('button', 'wps-gt'); t.type = 'button'; t.appendChild(document.createTextNode(name)); t.appendChild(el('i', '', '⌄'));
          t.setAttribute('aria-expanded', g.classList.contains('fold') ? 'false' : 'true');
          t.addEventListener('click', function(){
            var f = !g.classList.contains('fold'); g.classList.toggle('fold', f); t.setAttribute('aria-expanded', f ? 'false' : 'true');
            st.fold = st.fold || {}; if(f) st.fold[name] = 1; else delete st.fold[name]; save();
          });
          g.appendChild(t);
        }
        var list = el('div', 'wps-list');
        ids.forEach(function(id){ var it = ITEMS[id]; list.appendChild(link(it.i, it.n, it.h, page === it.h)); });
        // 지금 보고 있는 페이지가 접힌 묶음 안에 있으면 펼쳐서 보여 준다
        if(g.classList.contains('fold') && ids.some(function(id){ return ITEMS[id].h === page; })) g.classList.remove('fold');
        g.appendChild(list); side.appendChild(g);
      }
      var groups = (Array.isArray(st.groups) ? st.groups : []).filter(function(g){ return g && g.name && Array.isArray(g.cards); });
      groups.forEach(function(g){
        var ids = []; g.cards.forEach(function(id){ if(ITEMS[id] && !used[id]){ used[id] = true; ids.push(id); } });
        group(g.name, ids, false);
      });
      var rest = order.filter(function(id){ return !used[id]; });
      group(groups.length ? '기타' : '', rest, !groups.length);
      if(st.admin){
        var ga = el('div', 'wps-g'); var ta = el('div', 'wps-gt', '관리'); ta.style.cursor = 'default'; ga.appendChild(ta);
        ga.appendChild(link('⚙️', '관리자', 'admin.html', page === 'admin.html'));
        ga.appendChild(link('📑', '당타사한도', 'admin-limits.html', page === 'admin-limits.html'));
        side.appendChild(ga);
      }
      var foot = el('div', 'wps-foot');
      foot.appendChild(link('👤', '프로필', 'profile.html', page === 'profile.html'));
      var out = link('↩', '로그아웃', '#', false);
      out.addEventListener('click', function(e){ e.preventDefault(); try{ localStorage.removeItem(KEY); localStorage.removeItem('covview_last_v1'); }catch(_){} if(typeof logout === 'function') logout(); });
      foot.appendChild(out);
      var hide = el('button', 'wps-hide', st.hidden ? '📌 메뉴 고정' : '« 메뉴 접기'); hide.type = 'button';
      hide.addEventListener('click', function(){ setPinned(!!st.hidden); });
      foot.appendChild(hide);
      side.appendChild(foot);
      var cur = side.querySelector('a.on'); if(cur && cur.scrollIntoView) try{ cur.scrollIntoView({ block: 'nearest' }); }catch(e){}
      try{ buildTop(); }catch(e){ try{ console.warn('top bar', e); }catch(_){} }
      measure();
    }

    /* ---------- 위쪽 줄(지금 위치 · 보유 포인트 · 내 사진과 이름) ---------- */
    var AVKEY = 'wp_avatar_v1', AVB = 'team-files', AVF = 'profile/avatar.jpg';
    var topL = null, topR = null, menu = null;
    function avGet(){ try{ var a = JSON.parse(localStorage.getItem(AVKEY) || 'null'); if(a && a.uid === st.uid) return a; }catch(e){} return { uid: st.uid, d: '', t: '', c: 0 }; }
    function avPut(a){ try{ localStorage.setItem(AVKEY, JSON.stringify(a)); }catch(e){} }
    function initialOf(){ var n = String(st.name || '').trim(); return n ? n.charAt(0).toUpperCase() : '·'; }
    function avEl(size){ var e = el('span', 'wpt-av'); e.style.width = e.style.height = size + 'px'; e.style.fontSize = Math.round(size * 0.42) + 'px'; return e; }
    function avPaint(){
      var a = avGet(), has = !!a.d;
      root.classList.toggle('wp-has-av', has);
      if(has) root.style.setProperty('--wp-av', 'url("' + a.d + '")'); else root.style.removeProperty('--wp-av');
      var list = document.querySelectorAll('.wpt-av');
      for(var i = 0; i < list.length; i++){
        list[i].classList.toggle('has', has);
        list[i].style.backgroundImage = has ? 'url("' + a.d + '")' : '';
        list[i].textContent = has ? '' : initialOf();
      }
    }
    function blobToData(b){ return new Promise(function(ok, no){ var r = new FileReader(); r.onload = function(){ ok(String(r.result || '')); }; r.onerror = no; r.readAsDataURL(b); }); }
    // 다른 기기에서 바꾼 사진도 따라오도록, 10분에 한 번 저장소의 사진이 바뀌었는지 확인한다
    function avCheck(force){
      try{
        var uid = st.uid, a = avGet(); if(!uid) return Promise.resolve();
        if(!force && a.c && Date.now() - a.c < 600000) return Promise.resolve();
        var box = supabaseClient.storage.from(AVB);
        return box.list(uid + '/profile', { limit: 20 }).then(function(r){
          if(!r || r.error || st.uid !== uid) return;
          var f = (r.data || []).filter(function(x){ return x && x.name === 'avatar.jpg'; })[0];
          if(!f){ avPut({ uid: uid, d: '', t: '', c: Date.now() }); avPaint(); return; }
          var t = String(f.updated_at || f.created_at || '');
          if(a.d && a.t === t){ a.c = Date.now(); avPut(a); return; }
          return box.download(uid + '/' + AVF).then(function(d){
            if(!d || d.error || !d.data || st.uid !== uid) return;
            return blobToData(d.data).then(function(url){ avPut({ uid: uid, d: url, t: t, c: Date.now() }); avPaint(); });
          });
        }).catch(function(){});
      }catch(e){ return Promise.resolve(); }
    }
    // 고른 사진을 가운데 기준 정사각형으로 잘라 256px 로 줄인다
    function avShrink(file){
      return new Promise(function(ok, no){
        var url = URL.createObjectURL(file), img = new Image();
        img.onload = function(){
          try{
            var S = 256, c = document.createElement('canvas'); c.width = c.height = S;
            var w = img.naturalWidth, h = img.naturalHeight, m = Math.min(w, h), g = c.getContext('2d');
            g.fillStyle = '#fff'; g.fillRect(0, 0, S, S);
            g.drawImage(img, (w - m) / 2, (h - m) / 2, m, m, 0, 0, S, S);
            URL.revokeObjectURL(url);
            c.toBlob(function(b){ if(b) ok(b); else no(new Error('변환 실패')); }, 'image/jpeg', 0.86);
          }catch(e){ no(e); }
        };
        img.onerror = function(){ URL.revokeObjectURL(url); no(new Error('이 파일은 사진으로 읽을 수 없어요')); };
        img.src = url;
      });
    }
    function avSave(file){
      var uid = st.uid, box = supabaseClient.storage.from(AVB), path = uid + '/' + AVF;
      return avShrink(file).then(function(blob){
        return box.remove([path]).then(function(){}, function(){}).then(function(){
          return box.upload(path, blob, { contentType: 'image/jpeg', upsert: true, cacheControl: '0' });
        }).then(function(u){
          if(u && u.error) throw new Error(u.error.message || '올리기 실패');
          return blobToData(blob);
        }).then(function(url){ avPut({ uid: uid, d: url, t: '', c: 0 }); avPaint(); return avCheck(true); });
      });
    }
    function avClear(){
      var uid = st.uid;
      return supabaseClient.storage.from(AVB).remove([uid + '/' + AVF]).then(function(r){
        if(r && r.error) throw new Error(r.error.message || '지우기 실패');
        avPut({ uid: uid, d: '', t: '', c: Date.now() }); avPaint();
      });
    }
    function pageInfo(){
      var name = '', grp = '';
      if(page === 'dashboard.html') name = '대시보드';
      else if(page === 'profile.html') name = '프로필';
      else if(page === 'admin.html'){ name = '관리자'; grp = '관리'; }
      else if(page === 'admin-limits.html'){ name = '당타사한도'; grp = '관리'; }
      else {
        for(var id in ITEMS) if(ITEMS[id].h === page){
          name = ITEMS[id].n;
          (Array.isArray(st.groups) ? st.groups : []).forEach(function(g){ if(!grp && g && g.name && Array.isArray(g.cards) && g.cards.indexOf(id) >= 0) grp = g.name; });
          break;
        }
        if(!name) name = String(document.title || '').split('|')[0].trim();
      }
      return { name: name, grp: grp };
    }
    function showPoints(){ return typeof st.points === 'number' && st.role !== 'admin' && st.role !== 'gold'; }
    function ptText(){ return Number(st.points || 0).toLocaleString('ko-KR') + 'P'; }
    function closeMenu(){ if(menu) menu.hidden = true; var b = document.querySelector('.wpt-me'); if(b) b.setAttribute('aria-expanded', 'false'); }
    function openMenu(bar){
      if(!menu){
        menu = el('div'); menu.id = 'wpMenu'; menu.hidden = true; menu.setAttribute('role', 'menu'); document.body.appendChild(menu);
        document.addEventListener('click', function(e){ if(menu && !menu.hidden && !menu.contains(e.target) && !(e.target.closest && e.target.closest('.wpt-me'))) closeMenu(); });
        document.addEventListener('keydown', function(e){ if(e.key === 'Escape') closeMenu(); });
      }
      menu.innerHTML = '';
      var hd = el('div', 'wpm-hd'); hd.appendChild(avEl(44));
      var tx = el('div'); tx.appendChild(el('b', '', st.name || '내 계정'));
      if(showPoints()) tx.appendChild(el('small', '', '보유 포인트 ' + ptText()));
      hd.appendChild(tx); menu.appendChild(hd);
      function item(text, href, fn, cls){
        var a = el('a', cls || '', text); a.href = href || '#'; a.setAttribute('role', 'menuitem');
        if(fn) a.addEventListener('click', function(e){ e.preventDefault(); closeMenu(); fn(); });
        menu.appendChild(a);
      }
      item('👤 프로필 · 사진 바꾸기', 'profile.html');
      var rb = document.getElementById('showRulesBtn');
      if(page === 'dashboard.html' && rb) item('📌 이용 규칙', '#', function(){ rb.click(); }); else item('📌 이용 규칙', 'dashboard.html#rules');
      // 그 화면의 원래 위쪽 줄에만 있던 링크(예: 앱 설치)는 여기로 옮겨 보여 준다
      var known = { 'dashboard.html': 1, 'profile.html': 1, 'admin.html': 1, 'admin-limits.html': 1 }; for(var id in ITEMS) known[ITEMS[id].h] = 1;
      var olds = bar ? bar.querySelectorAll('nav a') : [];
      for(var i = 0; i < olds.length; i++){ (function(o){
        var file = String(o.getAttribute('href') || '').split('?')[0].split('#')[0].toLowerCase();
        if(o.id === 'logoutLink' || o.style.display === 'none' || known[file] || !file) return;
        item(o.textContent.trim(), o.getAttribute('href'));
      })(olds[i]); }
      item('↩ 로그아웃', '#', function(){ try{ localStorage.removeItem(KEY); localStorage.removeItem('covview_last_v1'); localStorage.removeItem(AVKEY); }catch(_){} if(typeof logout === 'function') logout(); }, 'out');
      var r = bar ? bar.getBoundingClientRect() : null; menu.style.top = (r ? Math.max(8, Math.round(r.bottom) + 4) : 60) + 'px';
      menu.hidden = false; avPaint();
    }
    function buildTop(){
      var bar = document.querySelector('.navbar,.wpnav');
      if(bar){
        if(!topL || topL.parentNode !== bar){
          topL = el('div', 'wpt-crumb'); topR = el('div', 'wpt-r'); bar.appendChild(topL); bar.appendChild(topR);
        }
        var info = pageInfo(); topL.innerHTML = '';
        if(info.grp){ topL.appendChild(el('span', '', info.grp)); topL.appendChild(el('i', '', '/')); }
        topL.appendChild(el('b', '', info.name));
        topR.innerHTML = '';
        if(showPoints()){ var pt = el('span', 'wpt-pt'); pt.appendChild(el('small', '', '보유')); pt.appendChild(document.createTextNode(ptText())); pt.title = '보유 포인트'; topR.appendChild(pt); }
        var me = el('button', 'wpt-me'); me.type = 'button'; me.setAttribute('aria-haspopup', 'menu'); me.setAttribute('aria-expanded', 'false'); me.setAttribute('aria-label', '내 계정 메뉴');
        me.appendChild(avEl(30)); me.appendChild(el('span', 'wpt-nm', st.name || '내 계정')); me.appendChild(el('small', '', '▾'));
        me.addEventListener('click', function(){ if(menu && !menu.hidden) closeMenu(); else { openMenu(bar); me.setAttribute('aria-expanded', 'true'); } });
        topR.appendChild(me);
      }
      if(page === 'profile.html') buildAvCard();
      avPaint();
    }
    function dropTop(){ try{ if(topL) topL.remove(); if(topR) topR.remove(); if(menu) menu.remove(); topL = topR = menu = null; root.classList.remove('wp-has-av'); }catch(e){} }
    // 프로필 화면 맨 위에 사진 올리는 칸을 붙인다
    function buildAvCard(){
      var wrap = document.querySelector('.dash-wrap'); if(!wrap) return;
      var card = document.getElementById('wpAvCard');
      if(!card){
        card = el('div'); card.id = 'wpAvCard';
        var first = wrap.querySelector('.auth-card'); if(first) wrap.insertBefore(card, first); else wrap.appendChild(card);
        card.appendChild(avEl(96));
        card.appendChild(el('b', 'wpa-name', ''));
        card.appendChild(el('div', 'wpa-sub', '사진을 올리면 모든 화면 오른쪽 위에 표시돼요'));
        var btns = el('div', 'wpa-btns'), pick = el('button', 'p', '📷 사진 바꾸기'), reset = el('button', 'g', '기본 그림으로');
        pick.type = reset.type = 'button'; reset.className = 'g wpa-reset';
        var input = el('input'); input.type = 'file'; input.accept = 'image/*'; input.hidden = true; input.id = 'wpAvFile';
        var msg = el('div', 'wpa-msg', '');
        btns.appendChild(pick); btns.appendChild(reset); card.appendChild(btns); card.appendChild(input); card.appendChild(msg);
        function busy(on, text, err){ pick.disabled = reset.disabled = on; msg.textContent = text || ''; msg.className = 'wpa-msg' + (err ? ' err' : ''); }
        pick.addEventListener('click', function(){ input.click(); });
        input.addEventListener('change', function(){
          var f = input.files && input.files[0]; input.value = ''; if(!f) return;
          if(!/^image\//.test(f.type || '')){ busy(false, '사진 파일만 올릴 수 있어요', true); return; }
          busy(true, '올리는 중...');
          avSave(f).then(function(){ busy(false, '사진을 바꿨어요'); }, function(e){ busy(false, '올리지 못했어요: ' + ((e && e.message) || ''), true); });
        });
        reset.addEventListener('click', function(){
          busy(true, '지우는 중...');
          avClear().then(function(){ busy(false, '기본 그림으로 바꿨어요'); }, function(e){ busy(false, '지우지 못했어요: ' + ((e && e.message) || ''), true); });
        });
      }
      var nm = card.querySelector('.wpa-name'); if(nm) nm.textContent = st.name || '';
    }
    // 포인트를 쓴 직후 위쪽 줄의 숫자를 다시 읽어 온다
    window.__wpTopPoints = function(){
      try{
        if(!st.uid) return;
        supabaseClient.from('profiles').select('points').eq('id', st.uid).maybeSingle().then(function(r){
          if(r && !r.error && r.data && typeof r.data.points === 'number'){ st.points = r.data.points; save(); buildTop(); }
        }, function(){});
      }catch(e){}
    };
    function start(){
      if(st.uid) build();
      supabaseClient.auth.getSession().then(function(res){
        var s = res && res.data && res.data.session;
        if(!s){ st.uid = ''; sync(); if(side){ side.remove(); btn.remove(); dim.remove(); if(edge) edge.remove(); side = null; } dropTop(); return; }
        var changed = st.uid !== s.user.id; st.uid = s.user.id;
        if(changed){ st.admin = false; st.sm = false; st.name = ''; st.points = null; st.role = ''; st.lock = 0; }
        sync(); build(); lockCheck();
        var gotProfile = false, gotSettings = false;
        var jobs = [
          (typeof getMyProfile === 'function' ? getMyProfile() : Promise.resolve(null)).then(function(p){
            st.admin = !!p && p.role === 'admin'; if(p) gotProfile = true;
            if(p){ st.role = p.role || ''; st.points = typeof p.points === 'number' ? p.points : null; st.name = p.nickname || p.name || String(p.email || '').split('@')[0] || ''; }
            return (typeof getMyTeamGrade === 'function' ? getMyTeamGrade(p) : Promise.resolve(null)).then(function(g){ st.sm = g === 'SM'; });
          }, function(){}),
          supabaseClient.from('site_settings').select('key,value').in('key', ['dashboard_card_order', 'dashboard_card_groups', 'dashboard_card_hidden', 'fine_lock']).then(function(r){
            if(r && !r.error) gotSettings = true;
            if(!r || r.error) return;
            var by = {}; (r.data || []).forEach(function(x){ by[x.key] = x.value; });
            st.order = Array.isArray(by.dashboard_card_order) ? by.dashboard_card_order : [];
            st.groups = Array.isArray(by.dashboard_card_groups) ? by.dashboard_card_groups : [];
            st.off = Array.isArray(by.dashboard_card_hidden) ? by.dashboard_card_hidden.map(String) : [];
            // 명단이 이번 달 것일 때만 적용한다(달이 바뀌고 아직 새로 계산되지 않았으면 막지 않는다). 날짜는 한국 시간 기준.
            var fl = by.fine_lock, mon = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 7);
            st.lock = (fl && fl.month === mon && fl.users && Number(fl.users[st.uid])) || 0;
          }, function(){})
        ];
        Promise.all(jobs).then(function(){
          save(); build(); if(gotProfile && gotSettings) lockCheck();
          // 숨긴 기능의 주소로 직접 들어온 회원은 대시보드로 돌려보낸다(프로필과 설정을 둘 다 제대로 읽었을 때만)
          try{
            if(gotProfile && gotSettings && !st.admin){
              var here = ''; for(var id in ITEMS) if(ITEMS[id].h === page) here = id;
              if(page === 'jmarket.html') here = 'market';
              if(/^game-/.test(page)) here = 'games';
              if(here && isOff(here)) location.replace('dashboard.html');
            }
          }catch(e){}
        }, function(){ save(); build(); });
        avCheck();
        // 일마감 버튼(오른쪽)을 직접 넣지 않은 화면에도 붙인다. 팀 벌금 화면은 자체 일마감이 있어 제외.
        try{
          if(page !== 'attendance.html' && !window.__wpClosingDock && !document.querySelector('script[src*="closing-dock"]')){
            var ds = document.createElement('script'); ds.src = 'assets/closing-dock.js'; ds.async = true; document.body.appendChild(ds);
          }
        }catch(e){}
        if(page === 'dashboard.html' && location.hash === '#rules') setTimeout(function(){ var rb = document.getElementById('showRulesBtn'); if(rb) rb.click(); }, 700);
      }, function(){});
    }
    if(mq.addEventListener) mq.addEventListener('change', sync); else if(mq.addListener) mq.addListener(sync);
    window.addEventListener('resize', measure);
    window.addEventListener('load', measure);
    setTimeout(measure, 800);
    if(document.body) start(); else document.addEventListener('DOMContentLoaded', start);
  }catch(e){ try{ console.warn('side nav', e); }catch(_){} }
})();
