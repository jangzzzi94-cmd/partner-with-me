/* ============================================================================
   편의 > 연락처저장 — 2026-12
   1) team_contacts() : 가입 승인된 회원이면 누구나 팀원 이름·직급(팀벌금)·핸드폰 목록을 받는다
   2) contact_managers : 보험사 매니저 연락처(팀 공용). 누구나 보고 추가, 고치기·지우기는 올린 사람 또는 관리자
   여러 번 실행해도 안전합니다.
   ============================================================================ */

drop function if exists public.team_contacts();
create or replace function public.team_contacts()
returns table(uid uuid, name text, grade text, phone text, emp_no text, disabled boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다'; end if;
  if not exists (select 1 from public.profiles me where me.id = auth.uid() and (me.approval_status = 'approved' or me.role = 'admin')) then
    raise exception '가입 승인 후 이용할 수 있습니다';
  end if;
  return query
    select p.id,
           coalesce(nullif(trim(p.name), ''), p.nickname)::text,
           case when p.role = 'admin' then 'SM' else coalesce(ap.grade, '후보자') end::text,
           p.phone, p.emp_no, coalesce(ap.disabled, false)
    from public.profiles p
    left join public.attendance_profiles ap on ap.uid = p.id
    where nullif(trim(coalesce(p.phone, '')), '') is not null;
end $$;
revoke all on function public.team_contacts() from public, anon;
grant execute on function public.team_contacts() to authenticated;

create table if not exists public.contact_managers (
  id         uuid primary key default gen_random_uuid(),
  company    text not null default '',
  name       text not null default '',
  title      text not null default '',
  phone      text not null default '',
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.contact_managers enable row level security;
drop policy if exists contact_managers_sel on public.contact_managers;
drop policy if exists contact_managers_ins on public.contact_managers;
drop policy if exists contact_managers_upd on public.contact_managers;
drop policy if exists contact_managers_del on public.contact_managers;
create policy contact_managers_sel on public.contact_managers for select to authenticated using (true);
create policy contact_managers_ins on public.contact_managers for insert to authenticated with check (created_by = auth.uid());
create policy contact_managers_upd on public.contact_managers for update to authenticated
  using (created_by = auth.uid() or public.is_admin(auth.uid())) with check (true);
create policy contact_managers_del on public.contact_managers for delete to authenticated
  using (created_by = auth.uid() or public.is_admin(auth.uid()));
grant select, insert, update, delete on public.contact_managers to authenticated;

select 'ok' as result;
