/* =========================================================================
   📋 일마감 도크 — 화면 오른쪽에 항상 붙어 있는 버튼(PC·휴대폰 공통).
   누르면 오른쪽에서 창이 열려, 팀벌금(attendance.html)의 "오늘 일마감 체크리스트"를
   어느 페이지에서든 보고 체크·저장할 수 있다. 본인 것만 보인다.

   데이터는 팀벌금과 똑같은 곳을 쓴다(여기서 체크하면 팀벌금 화면에도 그대로 반영):
   - attendance_daily  (id = uid__YYYY-MM-DD, data.closingItems / data.closingSavedAt)
   - attendance_profiles.checklist (항목 목록 - 다음날 다시 불러오기용, RPC로만 저장)
   - attendance_settings (id = "global", 인정 시간 closingFrom~closingTo, closingForAll)
   인정 시간 안에 저장하면 closingSavedAt이 찍혀서 일마감 완료로 인정된다(팀벌금과 같은 규칙).

   필요: assets/supabase-client.js (supabaseClient, updateMyAttendanceChecklist)
   휴대폰·앱(폭 760px 이하)에서도 오른쪽 아래에 작은 버튼으로 붙고, 누르면 창이 화면 가득 열린다.
   팀벌금 화면 자체에서는 붙이지 않는다. 이 파일을 직접 넣지 않은 화면에는 supabase-client.js 가 대신 불러온다.
   ========================================================================= */
(function(){
  if(window.__wpClosingDock) return;
  window.__wpClosingDock = true;
  if(/attendance\.html$/i.test(location.pathname)) return;

  var DEF = { closingFrom: '13:00', closingTo: '23:59', closingForAll: true };
  var DOWK = ['일', '월', '화', '수', '목', '금', '토'];
  function pad(n){ return String(n).padStart(2, '0'); }
  function dstr(d){ return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parseD(s){ var p = s.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); }
  function atTime(s, hm){ var t = String(hm || '00:00').split(':').map(Number); var d = parseD(s); d.setHours(t[0], t[1], 0, 0); return d.getTime(); }
  function esc(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){ return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }
  function tsHM(ts){ var d = new Date(ts); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }

  var CSS = [
    '#wpDock{--wpd-navy:#0f2545;font-family:"Pretendard Variable",Pretendard,-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Malgun Gothic",sans-serif;}',
    '#wpDock .wpd-tab{position:fixed;right:0;top:38%;z-index:9990;background:var(--wpd-navy);color:#fff;border:none;border-radius:12px 0 0 12px;padding:14px 9px;cursor:pointer;box-shadow:-4px 4px 14px rgba(15,37,69,.25);display:flex;flex-direction:column;align-items:center;gap:8px;font-family:inherit;transition:right .25s;}',
    '#wpDock .wpd-tab:hover{background:#1b3a66;}',
    '#wpDock .wpd-tab{touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;transition:transform .15s,box-shadow .15s,opacity .15s;}',
    '#wpDock .wpd-tab.drag{transform:scale(1.08);transform-origin:right center;opacity:.88;box-shadow:-8px 8px 22px rgba(15,37,69,.4);cursor:grabbing;}',
    '#wpDock .wpd-tab .tx{writing-mode:vertical-rl;letter-spacing:2px;font-size:13.5px;font-weight:800;}',
    '#wpDock .wpd-tab .dot{width:9px;height:9px;border-radius:50%;background:#facc15;box-shadow:0 0 0 2px rgba(255,255,255,.35);}',
    '#wpDock .wpd-tab .dot.ok{background:#22c55e;}',
    '#wpDock .wpd-tab .dot.off{background:#94a3b8;}',
    '#wpDock.open .wpd-tab{right:360px;}',
    '#wpDock .wpd-pnl{position:fixed;top:0;right:0;bottom:0;width:360px;z-index:9989;background:#fff;box-shadow:-10px 0 30px rgba(15,37,69,.18);transform:translateX(100%);transition:transform .25s;display:flex;flex-direction:column;}',
    '#wpDock.open .wpd-pnl{transform:none;}',
    '#wpDock .wpd-hd{display:flex;align-items:center;gap:8px;padding:16px 16px 12px;border-bottom:1px solid #e5e9f0;}',
    '#wpDock .wpd-hd b{font-size:16px;color:var(--wpd-navy);}',
    '#wpDock .wpd-hd .x{margin-left:auto;border:none;background:none;font-size:22px;line-height:1;color:#8a94a6;cursor:pointer;padding:0 4px;}',
    '#wpDock .bdg{font-size:11.5px;font-weight:800;padding:3px 9px;border-radius:999px;background:#fef3c7;color:#92400e;}',
    '#wpDock .bdg.g{background:#dcfce7;color:#166534;}',
    '#wpDock .bdg.n{background:#e5e7eb;color:#4b5563;}',
    '#wpDock .wpd-bd{padding:14px 16px;overflow-y:auto;flex:1;}',
    '#wpDock .ban{font-size:12.5px;line-height:1.6;border-radius:10px;padding:9px 11px;margin-bottom:12px;background:#eef4ff;color:#1e3a8a;}',
    '#wpDock .ban.s{background:#ecfdf5;color:#166534;}',
    '#wpDock .ban.w{background:#fff7ed;color:#9a3412;}',
    '#wpDock .ck{display:flex;align-items:flex-start;gap:10px;padding:7px 4px;border-bottom:1px solid #f0f2f6;font-size:14px;line-height:1.45;color:#1b2a3d;}',
    '#wpDock .ck:hover{background:#f8fafc;}',
    '#wpDock .ck .bx{width:20px;height:20px;border-radius:6px;border:2px solid #b7c2d1;display:flex;align-items:center;justify-content:center;font-size:13px;color:#fff;flex:none;margin-top:2px;cursor:pointer;}',
    '#wpDock .ck .t{flex:1;min-width:0;padding:1px 4px;border-radius:5px;outline:none;word-break:break-all;cursor:text;}',
    '#wpDock .ck .t:focus{background:#fff;box-shadow:0 0 0 2px #2b6fd6;text-decoration:none !important;color:#1b2a3d !important;}',
    '#wpDock .ck .t:empty::before{content:"할 일을 입력하세요";color:#94a3b8;}',
    '#wpDock .ck .del{flex:none;border:none;background:none;color:#b0b8c5;font-size:13px;cursor:pointer;padding:3px 4px;border-radius:5px;line-height:1;}',
    '#wpDock .ck .del:hover{color:#dc2626;background:#fee2e2;}',
    '#wpDock .addrow{display:flex;align-items:center;justify-content:space-between;margin:10px 2px 12px;}',
    '#wpDock .add{border:1px dashed #b7c2d1;background:#fff;color:#334155;border-radius:8px;padding:6px 11px;font-size:12.5px;font-weight:700;cursor:pointer;font-family:inherit;}',
    '#wpDock .add:hover{border-color:#2b6fd6;color:#2b6fd6;}',
    '#wpDock .ck.done .bx{background:#2b6fd6;border-color:#2b6fd6;}',
    '#wpDock .ck.done .t{color:#8a94a6;text-decoration:line-through;}',
    '#wpDock .cnt{font-size:12px;color:#8a94a6;}',
    '#wpDock .save{width:100%;padding:12px;border:none;border-radius:10px;background:var(--wpd-navy);color:#fff;font-weight:800;font-size:14.5px;cursor:pointer;font-family:inherit;}',
    '#wpDock .save:disabled{background:#a9b6c6;cursor:default;}',
    '#wpDock .msg{font-size:12.5px;text-align:center;margin-top:8px;min-height:18px;color:#64748b;}',
    '#wpDock .msg.ok{color:#166534;font-weight:700;}',
    '#wpDock .msg.err{color:#b91c1c;font-weight:700;}',
    '#wpDock .empty{font-size:13px;color:#64748b;line-height:1.7;text-align:center;padding:18px 6px;}',
    '#wpDock .wpd-ft{padding:10px 16px 16px;border-top:1px solid #e5e9f0;font-size:12.5px;}',
    '#wpDock .wpd-ft a{color:#2b6fd6;text-decoration:none;font-weight:700;}',
    /* 휴대폰·앱: 오른쪽 끝에 작은 버튼으로 붙이고, 누르면 창이 화면 가득 열린다 */
    '@media (max-width:760px){#wpDock .wpd-tab{top:auto;bottom:calc(96px + env(safe-area-inset-bottom,0px));padding:10px 6px;gap:6px;border-radius:10px 0 0 10px;opacity:.94;}#wpDock .wpd-tab .tx{font-size:12px;letter-spacing:1px;}#wpDock .wpd-pnl{width:100%;max-width:100vw;padding-bottom:env(safe-area-inset-bottom,0px);}#wpDock.open .wpd-tab{display:none;}#wpDock .wpd-hd .x{font-size:28px;padding:4px 10px;}#wpDock .ck{padding:10px 4px;font-size:15px;}#wpDock .ck .bx{width:24px;height:24px;}}',
    '@media print{#wpDock{display:none !important;}}'
  ].join('\n');

  // supabase-client.js의 supabaseClient는 const라 window에 붙지 않는다 → 이름으로 직접 찾는다
  function getSb(){ try{ if(typeof supabaseClient !== 'undefined') return supabaseClient; }catch(e){} return window.supabaseClient || null; }

  var st = { uid: null, today: null, S: DEF, day: {}, items: [], prof: null, loaded: false, busy: false };
  var root = null;

  function windowOf(){ return { from: atTime(st.today, st.S.closingFrom || '13:00'), to: atTime(st.today, st.S.closingTo || '23:59') + 59000 }; }
  function isExempt(){ var d = st.day || {}; return !!d.gaejikTrip || (!st.S.closingForAll && d.type === '개직'); }
  function isDone(){ var w = windowOf(), s = (st.day && st.day.closingSavedAt) || 0; return s >= w.from && s <= w.to; }

  async function load(){
    var sb = getSb(); if(!sb) return false;
    var ses = (await sb.auth.getSession()).data.session;
    if(!ses) return false;
    st.uid = ses.user.id;
    st.today = dstr(new Date());
    var r = await Promise.all([
      sb.from('attendance_profiles').select('uid,checklist,disabled').eq('uid', st.uid).maybeSingle(),
      sb.from('attendance_settings').select('id,data').eq('id', 'global').maybeSingle(),
      sb.from('attendance_daily').select('id,data').eq('id', st.uid + '__' + st.today).maybeSingle(),
      sb.from('attendance_daily').select('date,data').eq('uid', st.uid).lt('date', st.today).order('date', { ascending: false }).limit(20)
    ]);
    if(r[0].error || !r[0].data || r[0].data.disabled) return false; // 팀벌금에 등록된 팀원만
    st.prof = r[0].data;
    st.S = Object.assign({}, DEF, (r[1].data && r[1].data.data) || {});
    st.day = (r[2].data && r[2].data.data) || {};
    // 오늘 체크한 기록이 있으면 그대로, 없으면 항목 목록을 쓰고 체크 상태는 가장 최근 날 것을 이어받는다(팀벌금과 같음)
    if(Array.isArray(st.day.closingItems) && st.day.closingItems.length){
      st.items = st.day.closingItems.map(function(x){ return { t: x.t, done: !!x.done }; });
    } else {
      var doneMap = {};
      var prev = (r[3].data || []).find(function(row){ return row.data && Array.isArray(row.data.closingItems) && row.data.closingItems.length; });
      if(prev) prev.data.closingItems.forEach(function(x){ if(x && x.t) doneMap[x.t] = !!x.done; });
      st.items = (st.prof.checklist || []).map(function(t){ var text = typeof t === 'string' ? t : (t && t.t) || ''; return { t: text, done: !!doneMap[text] }; });
    }
    st.loaded = true;
    return true;
  }

  function fmtToday(){ var d = parseD(st.today); return pad(d.getMonth() + 1) + '.' + pad(d.getDate()) + ' (' + DOWK[d.getDay()] + ')'; }

  function draw(){
    if(!root) return;
    var dot = root.querySelector('.wpd-tab .dot');
    var exempt = isExempt(), done = isDone();
    dot.className = 'dot' + (exempt ? ' off' : done ? ' ok' : '');
    root.querySelector('.wpd-tab').title = exempt ? '오늘은 일마감 면제' : done ? '오늘 일마감 완료' : '오늘 일마감 미완료';
    var bdg = root.querySelector('#wpdBdg');
    bdg.className = 'bdg' + (exempt ? ' n' : done ? ' g' : '');
    bdg.textContent = exempt ? '면제' : done ? '완료' : '미완료';
    root.querySelector('#wpdDate').textContent = '📋 일마감 · ' + fmtToday();
    var body = root.querySelector('.wpd-bd');
    // 항목 글자를 고치는 중이면 다시 그리지 않는다(입력 중인 글자가 날아가지 않게) - 다 고친 뒤에 그림
    if(isEditing()){ st.pendingDraw = true; return; }
    st.pendingDraw = false;
    var S = st.S;
    if(exempt){
      body.innerHTML = '<div class="ban s">오늘은 개직(휴가)이라 일마감이 면제예요.</div>';
      return;
    }
    var w = windowOf(), now = Date.now(), inWin = now >= w.from && now <= w.to;
    var ban = done
      ? '<div class="ban s">✅ ' + tsHM(st.day.closingSavedAt) + ' 저장 완료 — 이후 수정은 자유롭게 하셔도 벌금과 무관해요.</div>'
      : inWin ? '<div class="ban">오늘 <b>' + esc(S.closingFrom) + ' ~ ' + esc(S.closingTo) + '</b> 사이에 <b>저장하기</b>를 한 번 누르면 인정돼요.</div>'
      : '<div class="ban w">인정 시간은 <b>' + esc(S.closingFrom) + ' ~ ' + esc(S.closingTo) + '</b> 이에요.' + (now < w.from ? ' 체크는 미리 해두셔도 돼요.' : ' 지금 저장해도 벌금은 면제되지 않아요.') + '</div>';
    var n = st.items.filter(function(x){ return x.done; }).length;
    body.innerHTML = ban +
      st.items.map(function(x, i){
        return '<div class="ck' + (x.done ? ' done' : '') + '"><span class="bx" data-tog="' + i + '" title="체크">' + (x.done ? '✓' : '') + '</span>' +
          '<span class="t" contenteditable="true" spellcheck="false" data-tx="' + i + '">' + esc(x.t) + '</span>' +
          '<button class="del" type="button" data-del="' + i + '" title="이 항목 삭제">✕</button></div>';
      }).join('') +
      (st.items.length ? '' : '<div class="empty">항목을 추가해 나만의 일마감 목록을 만들어보세요.<br>한 번 만들면 다음날에도 그대로 불러와요.</div>') +
      '<div class="addrow"><button class="add" type="button" id="wpdAdd">＋ 항목 추가</button>' +
        (st.items.length ? '<span class="cnt">' + n + ' / ' + st.items.length + ' 완료</span>' : '') + '</div>' +
      (st.items.length ? '<button class="save" type="button" id="wpdSave">저장하기</button>' : '') +
      '<div class="msg" id="wpdMsg"></div>';
  }

  // 글자를 고치던 중에 다른 버튼(체크·삭제·추가·저장)을 누르면, 고치던 글자부터 반영한다
  function commitEdit(){
    var a = document.activeElement;
    if(!isEditing()) return;
    var i = +a.getAttribute('data-tx'); if(st.items[i]) st.items[i].t = a.textContent.replace(/\s+/g, ' ').trim();
    a.blur();
  }
  function isEditing(){ var a = document.activeElement; return !!(root && a && a.getAttribute && a.getAttribute('data-tx') != null && root.contains(a)); }
  function setMsg(t, k){ var m = root && root.querySelector('#wpdMsg'); if(m){ m.textContent = t || ''; m.className = 'msg' + (k ? ' ' + k : ''); } }

  /* 팀벌금의 saveClosing과 같은 방식: 서버의 최신 기록에 합쳐서 저장하고, 인정 시간 안이면 저장 시각을 찍는다 */
  async function save(showMsg){
    // 저장 중에 또 바꾸면, 지금 저장이 끝난 뒤 최신 상태로 한 번 더 저장한다
    if(st.busy){ st.again = true; if(showMsg) st.againMsg = true; return; }
    var sb = getSb();
    var id = st.uid + '__' + st.today, now = Date.now(), w = windowOf(), inWin = now >= w.from && now <= w.to;
    var patch = { uid: st.uid, date: st.today, closingItems: st.items.map(function(x){ return { t: x.t, done: !!x.done }; }), updatedAt: now };
    if(inWin) patch.closingSavedAt = now;
    st.busy = true;
    try{
      var cur = await sb.from('attendance_daily').select('data').eq('id', id).maybeSingle();
      var merged = Object.assign({}, (cur.data && cur.data.data) || st.day || {}, patch);
      delete merged.id;
      var up = await sb.from('attendance_daily').upsert({ id: id, uid: st.uid, date: st.today, data: merged }, { onConflict: 'id' });
      if(up.error) throw up.error;
      st.day = merged;
      if(typeof updateMyAttendanceChecklist === 'function'){
        var chk = await updateMyAttendanceChecklist(st.items.map(function(x){ return x.t; }));
        if(!chk.ok) throw new Error(chk.message);
      }
      st.busy = false; draw();
      if(showMsg) setMsg(isDone() ? '일마감 저장 완료 👍' : '저장됨 · 인정 시간(' + st.S.closingFrom + '~' + st.S.closingTo + ') 밖이에요', isDone() ? 'ok' : 'err');
    }catch(e){
      console.error(e); st.busy = false; draw();
      setMsg('저장하지 못했어요: ' + (e && e.message ? e.message : e), 'err');
    }
    if(st.again){ var m = st.againMsg; st.again = false; st.againMsg = false; save(m); }
  }

  async function refresh(){
    if(isEditing() || st.busy) return; // 고치는 중이거나 저장 중이면 서버 내용으로 덮어쓰지 않는다
    try{ if(await load()) draw(); }catch(e){ console.warn('일마감 도크:', e); }
  }

  function build(){
    var css = document.createElement('style'); css.id = 'wpDockCss'; css.textContent = CSS; document.head.appendChild(css);
    root = document.createElement('div'); root.id = 'wpDock';
    root.innerHTML =
      '<button class="wpd-tab" type="button" aria-label="일마감 열기"><span class="dot"></span><span class="tx">📋 일마감</span></button>' +
      '<div class="wpd-pnl" role="dialog" aria-label="일마감">' +
        '<div class="wpd-hd"><b id="wpdDate">📋 일마감</b><span class="bdg" id="wpdBdg">미완료</span><button class="x" type="button" aria-label="닫기">×</button></div>' +
        '<div class="wpd-bd"></div>' +
        '<div class="wpd-ft"><a href="attendance.html">팀벌금 화면에서 자세히 보기 →</a></div>' +
      '</div>';
    document.body.appendChild(root);
    var tab = root.querySelector('.wpd-tab');
    /* 꾹 누르면(약 0.35초) 버튼이 살짝 커지고, 그대로 위아래로 끌어 위치를 바꿀 수 있다. 위치는 이 기기에 기억한다. */
    var POSKEY = 'wp_dock_pos_v1', dg = null, justDragged = false;
    function clampTop(y){ var h = tab.offsetHeight || 90; return Math.max(64, Math.min((window.innerHeight || 600) - h - 12, y)); }
    function applyPos(){
      try{
        var r = parseFloat(localStorage.getItem(POSKEY));
        if(!(r >= 0 && r <= 1)) return;
        tab.style.top = clampTop(Math.round(r * (window.innerHeight || 600) - (tab.offsetHeight || 90) / 2)) + 'px'; tab.style.bottom = 'auto';
      }catch(e){}
    }
    function endDrag(saveIt){
      if(!dg) return; clearTimeout(dg.t);
      if(dg.on){
        tab.classList.remove('drag'); justDragged = true; setTimeout(function(){ justDragged = false; }, 400);
        if(saveIt){ try{ var b = tab.getBoundingClientRect(); localStorage.setItem(POSKEY, String(((b.top + b.height / 2) / (window.innerHeight || 600)).toFixed(4))); }catch(e){} }
      }
      try{ tab.releasePointerCapture(dg.id); }catch(e){}
      dg = null;
    }
    tab.addEventListener('pointerdown', function(e){
      if(e.button > 0 || root.classList.contains('open')) return;
      var b = tab.getBoundingClientRect();
      dg = { id: e.pointerId, x: e.clientX, y: e.clientY, off: e.clientY - b.top, on: false, t: 0 };
      dg.t = setTimeout(function(){
        if(!dg) return; dg.on = true; tab.classList.add('drag');
        try{ tab.setPointerCapture(dg.id); }catch(_){}
        try{ if(navigator.vibrate) navigator.vibrate(15); }catch(_){}
      }, e.pointerType === 'mouse' ? 250 : 350);
    });
    tab.addEventListener('pointermove', function(e){
      if(!dg || e.pointerId !== dg.id) return;
      if(!dg.on){ if(Math.abs(e.clientX - dg.x) > 10 || Math.abs(e.clientY - dg.y) > 10) endDrag(false); return; }
      e.preventDefault();
      tab.style.top = clampTop(e.clientY - dg.off) + 'px'; tab.style.bottom = 'auto';
    });
    tab.addEventListener('pointerup', function(){ endDrag(true); });
    tab.addEventListener('pointercancel', function(){ endDrag(true); });
    tab.addEventListener('contextmenu', function(e){ e.preventDefault(); });
    window.addEventListener('resize', applyPos);
    applyPos();
    tab.addEventListener('click', function(e){
      if(justDragged){ e.preventDefault(); return; }
      var open = !root.classList.contains('open');
      root.classList.toggle('open', open);
      if(open) refresh(); // 열 때마다 최신 상태로(다른 탭·휴대폰에서 체크했을 수 있음)
    });
    root.querySelector('.x').addEventListener('click', function(){ root.classList.remove('open'); });
    document.addEventListener('keydown', function(e){ if(e.key === 'Escape' && !isEditing()) root.classList.remove('open'); });
    var bd = root.querySelector('.wpd-bd');
    // 체크·추가·삭제·글자 수정 모두 바로 저장된다(팀벌금과 같음). 빈 항목도 지우지 않고 둔다 - 지우려면 ✕
    bd.addEventListener('mousedown', function(e){ if(e.target.closest('[data-tog],[data-del],#wpdAdd,#wpdSave') && isEditing()) e.preventDefault(); });
    bd.addEventListener('click', function(e){
      if(e.target.closest('#wpdSave')){ commitEdit(); save(true); return; }
      if(e.target.closest('#wpdAdd')){
        commitEdit();
        st.items.push({ t: '', done: false }); draw(); save(false);
        var list = bd.querySelectorAll('[data-tx]'), last = list[list.length - 1];
        if(last){ last.focus(); }
        return;
      }
      var d = e.target.closest('[data-del]');
      if(d){ commitEdit(); st.items.splice(+d.dataset.del, 1); draw(); save(false); return; }
      var t = e.target.closest('[data-tog]');
      if(t){ commitEdit(); var it = st.items[+t.dataset.tog]; if(!it) return; it.done = !it.done; draw(); save(false); }
    });
    // 글자 수정: 다른 곳을 누르거나 Enter를 치면 저장
    bd.addEventListener('focusout', function(e){
      var el = e.target; if(!el.getAttribute || el.getAttribute('data-tx') == null) return;
      var i = +el.getAttribute('data-tx'), it = st.items[i];
      setTimeout(function(){
        if(it){ var v = el.textContent.replace(/\s+/g, ' ').trim(); if(v !== it.t){ it.t = v; save(false); } }
        if(st.pendingDraw && !isEditing()) draw();
      }, 0);
    });
    bd.addEventListener('keydown', function(e){
      var el = e.target; if(!el.getAttribute || el.getAttribute('data-tx') == null) return;
      if(e.key === 'Enter' && !e.isComposing){ e.preventDefault(); el.blur(); }
      if(e.key === 'Escape'){ e.stopPropagation(); el.blur(); }
    });
    // 붙여넣기는 글자만(서식·줄바꿈 없이)
    bd.addEventListener('paste', function(e){
      var el = e.target; if(!el.getAttribute || el.getAttribute('data-tx') == null) return;
      e.preventDefault();
      var txt = ((e.clipboardData || window.clipboardData).getData('text') || '').replace(/\s+/g, ' ');
      document.execCommand('insertText', false, txt);
    });
    // 다른 탭에 갔다 오면 최신 상태로
    document.addEventListener('visibilitychange', function(){ if(!document.hidden && st.loaded) refresh(); });
    // 날짜가 바뀌거나 인정 시간이 시작·끝나면 상태 표시가 바뀌도록 1분마다 다시 그림
    setInterval(function(){ if(!st.loaded) return; if(dstr(new Date()) !== st.today) refresh(); else if(!st.busy && !isEditing()) draw(); }, 60000);
  }

  async function start(){
    try{
      if(!(await load())) return; // 로그인 안 했거나 팀벌금 팀원이 아니면 표시하지 않음
      build(); draw();
    }catch(e){ console.warn('일마감 도크를 띄우지 못했어요:', e); }
  }
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function(){ setTimeout(start, 300); });
  else setTimeout(start, 300);
})();
