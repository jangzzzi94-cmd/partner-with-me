-- 정상외 계약: 계약리스트 엑셀의 계약을 고객리스트와 맞든 안 맞든 전부 저장하는 표
-- (고객과 맞은 계약은 지금처럼 그 고객에도 붙고, 여기에는 모든 계약이 들어간다)
create table if not exists public.team_contracts (
  ins         text not null,
  no          text not null,
  insured     text,
  holder      text,
  nm          text,
  prem        numeric,
  st          text,
  dt          text,
  lp          text,
  rc          text,
  owner_uid   uuid references auth.users(id) on delete set null,
  owner_name  text,
  customer_id uuid,
  updated_at  timestamptz not null default now(),
  updated_by  uuid,
  primary key (ins, no)
);

alter table public.team_contracts enable row level security;

-- 읽기: SM(admin)은 전부, 팀원은 본인 담당 계약만 (담당자 = 엑셀 A열 모집자명, 띄어쓰기 무시하고 프로필 이름과 비교)
drop policy if exists team_contracts_select on public.team_contracts;
create policy team_contracts_select on public.team_contracts
  for select to authenticated using (
    is_admin(auth.uid())
    or owner_uid = auth.uid()
    or regexp_replace(coalesce(owner_name, ''), '\s', '', 'g') <> '' and
       regexp_replace(coalesce(owner_name, ''), '\s', '', 'g') =
       (select regexp_replace(coalesce(p.name, ''), '\s', '', 'g') from public.profiles p where p.id = auth.uid())
  );

-- 지우기: SM만
drop policy if exists team_contracts_delete_admin on public.team_contracts;
create policy team_contracts_delete_admin on public.team_contracts
  for delete to authenticated using (is_admin(auth.uid()));

-- 저장: 아래 함수로만 (SM은 전부, 팀원은 본인 담당이거나 아직 담당자가 없는 계약만)
-- 다시 실행해도 괜찮아요 (표는 그대로 두고 규칙·함수만 새로 고침)
create or replace function public.upsert_team_contracts(p_items jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  adm boolean := is_admin(auth.uid());
  it jsonb;
  cur_owner uuid;
  n integer := 0;
  new_owner uuid;
begin
  if me is null then raise exception 'not signed in'; end if;
  for it in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    if coalesce(it->>'ins', '') = '' or coalesce(it->>'no', '') = '' then continue; end if;
    new_owner := case when adm then nullif(it->>'owner_uid', '')::uuid else me end;
    select owner_uid into cur_owner from team_contracts where ins = it->>'ins' and no = it->>'no';
    if found then
      if not adm and cur_owner is not null and cur_owner <> me then continue; end if;
      update team_contracts set
        insured     = coalesce(nullif(it->>'insured', ''), insured),
        holder      = coalesce(nullif(it->>'holder', ''), holder),
        nm          = coalesce(nullif(it->>'nm', ''), nm),
        prem        = coalesce(nullif(it->>'prem', '')::numeric, prem),
        st          = coalesce(nullif(it->>'st', ''), st),
        dt          = coalesce(nullif(it->>'dt', ''), dt),
        lp          = coalesce(nullif(it->>'lp', ''), lp),
        rc          = coalesce(nullif(it->>'rc', ''), rc),
        owner_uid   = case when adm then new_owner else me end,
        owner_name  = coalesce(nullif(it->>'owner_name', ''), owner_name),
        customer_id = coalesce(nullif(it->>'customer_id', '')::uuid, customer_id),
        updated_at  = now(),
        updated_by  = me
      where ins = it->>'ins' and no = it->>'no';
    else
      insert into team_contracts (ins, no, insured, holder, nm, prem, st, dt, lp, rc, owner_uid, owner_name, customer_id, updated_by)
      values (it->>'ins', it->>'no', it->>'insured', it->>'holder', it->>'nm', nullif(it->>'prem', '')::numeric,
              it->>'st', it->>'dt', nullif(it->>'lp', ''), it->>'rc', new_owner, it->>'owner_name',
              nullif(it->>'customer_id', '')::uuid, me);
    end if;
    n := n + 1;
  end loop;
  return n;
end;
$$;

grant execute on function public.upsert_team_contracts(jsonb) to authenticated;
