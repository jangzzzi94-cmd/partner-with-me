/* ============================================================================
   팀원관리 (team.html) — 2026-12
   1) profiles 에 핸드폰/통신사/영문명/MBTI/사번 칸 추가 (팩스는 이미 있음)
   2) update_my_extra : 본인 추가정보만 저장하는 RPC (프로필 화면)
   3) 가입할 때 적은 추가정보(auth 메타데이터)를 profiles 에 옮겨 담는 트리거
   4) team_member_list : SM(관리자) 전용 팀원 목록
        - 관리자(role=admin) : 모든 회원
        - 팀벌금 직급이 SM 인 일반 회원 : 본인 + 팀벌금에서 지정한 담당 팀원(tl_members)
          그리고 그 팀원들의 담당 팀원까지(하부 전체)
        - 그 외 : 오류
   5) team_sheet : SM 별 팀원정보 표 설정(항목 순서·직접 만든 항목·그 칸의 값·첨부파일 정보)
   6) team-files : 팀원 첨부파일용 비공개 저장소 (올린 SM 본인만 열람)
   7) 명함용: 팀원 본인은 자기 사진 열람 가능 + my_team_photo()
   여러 번 실행해도 안전합니다.
   ============================================================================ */

-- 1) 칸 추가
alter table public.profiles
  add column if not exists phone    text,
  add column if not exists carrier  text,
  add column if not exists eng_name text,
  add column if not exists mbti     text,
  add column if not exists emp_no   text,
  add column if not exists fax      text,
  add column if not exists passport_no  text,
  add column if not exists passport_exp date;

-- 공통 정리 함수들 (형식이 틀리면 null)
create or replace function public._clean_eng_name(p text) returns text
language sql immutable as $$
  select case when x ~ '^[A-Z][A-Z \-]*$' then x else null end
  from (select nullif(regexp_replace(upper(trim(coalesce(p,''))), '\s+', ' ', 'g'), '') as x) s
$$;
create or replace function public._clean_emp_no(p text) returns text
language sql immutable as $$
  select case when x ~ '^A[0-9]{7}$' then x else null end
  from (select nullif(upper(regexp_replace(coalesce(p,''), '\s', '', 'g')), '') as x) s
$$;
create or replace function public._clean_mbti(p text) returns text
language sql immutable as $$
  select case when x ~ '^[EI][NS][TF][JP]$' then x else null end
  from (select nullif(upper(trim(coalesce(p,''))), '') as x) s
$$;

-- 2) 본인 추가정보 저장
create or replace function public.update_my_extra(
  p_phone text, p_carrier text, p_eng_name text, p_mbti text, p_emp_no text
) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception '로그인이 필요합니다'; end if;
  if nullif(trim(coalesce(p_eng_name,'')),'') is not null and public._clean_eng_name(p_eng_name) is null then
    raise exception '영문명은 영어 대문자로 입력해주세요 (예: HONG GIL DONG)';
  end if;
  if nullif(trim(coalesce(p_emp_no,'')),'') is not null and public._clean_emp_no(p_emp_no) is null then
    raise exception '사번은 A1234567 형식(A + 숫자 7자리)으로 입력해주세요';
  end if;
  if nullif(trim(coalesce(p_mbti,'')),'') is not null and public._clean_mbti(p_mbti) is null then
    raise exception 'MBTI 형식이 올바르지 않습니다 (예: ENFP)';
  end if;
  update public.profiles set
    phone    = left(nullif(trim(coalesce(p_phone,'')),''), 20),
    carrier  = left(nullif(trim(coalesce(p_carrier,'')),''), 20),
    eng_name = public._clean_eng_name(p_eng_name),
    mbti     = public._clean_mbti(p_mbti),
    emp_no   = public._clean_emp_no(p_emp_no)
  where id = v_uid;
end $$;
revoke all on function public.update_my_extra(text,text,text,text,text) from public, anon;
grant execute on function public.update_my_extra(text,text,text,text,text) to authenticated;

-- 2-1) 본인 여권번호/만료일 저장
create or replace function public.update_my_passport(p_no text, p_exp date)
returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_no text := nullif(upper(regexp_replace(coalesce(p_no,''), '\s', '', 'g')), '');
begin
  if v_uid is null then raise exception '로그인이 필요합니다'; end if;
  if v_no is not null and v_no !~ '^[A-Z0-9]{5,12}$' then
    raise exception '여권번호는 영문 대문자와 숫자로 입력해주세요 (예: M12345678)';
  end if;
  update public.profiles set passport_no = v_no, passport_exp = p_exp where id = v_uid;
end $$;
revoke all on function public.update_my_passport(text,date) from public, anon;
grant execute on function public.update_my_passport(text,date) to authenticated;

-- 3) 가입 때 적은 추가정보 → profiles (기존 가입 트리거 다음에 실행되도록 이름을 zz_ 로 시작)
create or replace function public.apply_signup_extra() returns trigger
language plpgsql security definer set search_path = public as $$
declare m jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
begin
  begin
    update public.profiles set
      phone    = coalesce(left(nullif(trim(m->>'phone'),''),20),   phone),
      carrier  = coalesce(left(nullif(trim(m->>'carrier'),''),20), carrier),
      eng_name = coalesce(public._clean_eng_name(m->>'eng_name'),  eng_name),
      mbti     = coalesce(public._clean_mbti(m->>'mbti'),          mbti),
      emp_no   = coalesce(public._clean_emp_no(m->>'emp_no'),      emp_no),
      fax      = coalesce(left(nullif(trim(m->>'fax'),''),20),     fax)
    where id = new.id;
  exception when others then
    null; -- 추가정보 때문에 가입이 막히는 일은 없게
  end;
  return new;
end $$;
drop trigger if exists zz_on_auth_user_created_extra on auth.users;
create trigger zz_on_auth_user_created_extra
  after insert on auth.users
  for each row execute function public.apply_signup_extra();

-- 4) SM 전용 팀원 목록 (disabled = 팀벌금에서 비활성 → 팀원관리의 「B코드」 표로)
drop function if exists public.team_member_list();
create or replace function public.team_member_list()
returns table(
  uid uuid, name text, nickname text, email text, role text, grade text,
  emp_no text, phone text, carrier text, eng_name text, birth date,
  fax text, mbti text, created_at timestamptz, disabled boolean,
  passport_no text, passport_exp date
)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  v_admin boolean := false;
  v_grade text;
begin
  if v_uid is null then raise exception '로그인이 필요합니다'; end if;
  select (p.role = 'admin') into v_admin from public.profiles p where p.id = v_uid;
  select ap.grade into v_grade from public.attendance_profiles ap where ap.uid = v_uid;

  if coalesce(v_admin, false) then
    return query
      select p.id, p.name::text, p.nickname::text, p.email::text, p.role::text,
             case when p.role = 'admin' then 'SM' else coalesce(ap.grade, '후보자') end::text,
             p.emp_no, p.phone, p.carrier, p.eng_name, ap.birth, p.fax, p.mbti, p.created_at,
             coalesce(ap.disabled, false), p.passport_no, p.passport_exp
      from public.profiles p
      left join public.attendance_profiles ap on ap.uid = p.id;
  elsif v_grade = 'SM' then
    return query
      with recursive t(id) as (
        select v_uid
        union
        select x::uuid
        from t
        join public.attendance_profiles a on a.uid = t.id
        cross join lateral jsonb_array_elements_text(coalesce(a.tl_members, '[]'::jsonb)) x
        where x ~* '^[0-9a-f-]{36}$'
      )
      select p.id, p.name::text, p.nickname::text, p.email::text, p.role::text,
             case when p.role = 'admin' then 'SM' else coalesce(ap.grade, '후보자') end::text,
             p.emp_no, p.phone, p.carrier, p.eng_name, ap.birth, p.fax, p.mbti, p.created_at,
             coalesce(ap.disabled, false), p.passport_no, p.passport_exp
      from (select distinct id from t) tt
      join public.profiles p on p.id = tt.id
      left join public.attendance_profiles ap on ap.uid = p.id;
  else
    raise exception '팀원관리는 SM만 볼 수 있습니다';
  end if;
end $$;
revoke all on function public.team_member_list() from public, anon;
grant execute on function public.team_member_list() to authenticated;

-- 5) SM 별 표 설정
create table if not exists public.team_sheet (
  owner      uuid primary key references public.profiles(id) on delete cascade,
  columns    jsonb not null default '[]'::jsonb,
  cells      jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.team_sheet enable row level security;
drop policy if exists team_sheet_sel on public.team_sheet;
drop policy if exists team_sheet_ins on public.team_sheet;
drop policy if exists team_sheet_upd on public.team_sheet;
create policy team_sheet_sel on public.team_sheet for select to authenticated using (owner = auth.uid());
create policy team_sheet_ins on public.team_sheet for insert to authenticated with check (owner = auth.uid());
create policy team_sheet_upd on public.team_sheet for update to authenticated using (owner = auth.uid()) with check (owner = auth.uid());
grant select, insert, update on public.team_sheet to authenticated;

-- 6) 팀원 첨부파일(프로필사진·여권사진 등) — 비공개 저장소. 경로 첫 폴더가 올린 SM 본인 uid 인 파일만 그 SM이 다룰 수 있다.
insert into storage.buckets (id, name, public) values ('team-files', 'team-files', false)
  on conflict (id) do nothing;
drop policy if exists team_files_sel on storage.objects;
drop policy if exists team_files_ins on storage.objects;
drop policy if exists team_files_upd on storage.objects;
drop policy if exists team_files_del on storage.objects;
create policy team_files_sel on storage.objects for select to authenticated
  using (bucket_id = 'team-files' and (storage.foldername(name))[1] = auth.uid()::text);
create policy team_files_ins on storage.objects for insert to authenticated
  with check (bucket_id = 'team-files' and (storage.foldername(name))[1] = auth.uid()::text);
create policy team_files_upd on storage.objects for update to authenticated
  using (bucket_id = 'team-files' and (storage.foldername(name))[1] = auth.uid()::text);
create policy team_files_del on storage.objects for delete to authenticated
  using (bucket_id = 'team-files' and (storage.foldername(name))[1] = auth.uid()::text);

-- 7) 명함(편의 > 명함)용: 팀원 본인은 자기에 대한 첨부파일(경로 두 번째 폴더 = 내 uid)을 볼 수 있다
drop policy if exists team_files_sel_self on storage.objects;
create policy team_files_sel_self on storage.objects for select to authenticated
  using (bucket_id = 'team-files' and (storage.foldername(name))[2] = auth.uid()::text);

-- 팀원관리에서 SM이 올린 「내」 첨부파일 경로(가장 최근 것). 기본은 프로필사진 흑(f_black)
create or replace function public.my_team_photo(p_key text default 'f_black')
returns text
language sql stable security definer set search_path = public as $$
  select ts.cells -> (auth.uid()::text) -> '__files' -> p_key ->> 'path'
  from public.team_sheet ts
  where auth.uid() is not null
    and (ts.cells -> (auth.uid()::text) -> '__files' -> p_key ->> 'path') is not null
  order by (ts.cells -> (auth.uid()::text) -> '__files' -> p_key ->> 'at') desc nulls last
  limit 1
$$;
revoke all on function public.my_team_photo(text) from public, anon;
grant execute on function public.my_team_photo(text) to authenticated;

select 'ok' as result;
