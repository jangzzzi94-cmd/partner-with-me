/* 핸드폰·팩스 번호 모양 통일 (2026-12)
   - 010-1234-5678 / 팩스 0504-123-4567(050x), 02-123-4567, 031-123-4567
   - 앞으로 저장되는 값도 자동으로 맞춰지게 profiles 에 트리거
   - 지금 저장돼 있는 값도 한 번에 바꿈 */
create or replace function public._fmt_tel(p text) returns text
language plpgsql immutable as $$
declare d text := regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g');
begin
  if d = '' then return nullif(trim(coalesce(p, '')), ''); end if;
  if d ~ '^050' then
    if length(d) = 11 then return substr(d,1,4) || '-' || substr(d,5,3) || '-' || substr(d,8); end if;
    if length(d) = 12 then return substr(d,1,4) || '-' || substr(d,5,4) || '-' || substr(d,9); end if;
  elsif d ~ '^02' then
    if length(d) = 9  then return '02-' || substr(d,3,3) || '-' || substr(d,6); end if;
    if length(d) = 10 then return '02-' || substr(d,3,4) || '-' || substr(d,7); end if;
  else
    if length(d) = 10 then return substr(d,1,3) || '-' || substr(d,4,3) || '-' || substr(d,7); end if;
    if length(d) = 11 then return substr(d,1,3) || '-' || substr(d,4,4) || '-' || substr(d,8); end if;
  end if;
  return trim(p);
end $$;

create or replace function public.profiles_fmt_tel() returns trigger
language plpgsql as $$
begin
  new.phone := public._fmt_tel(new.phone);
  new.fax := public._fmt_tel(new.fax);
  return new;
end $$;
drop trigger if exists profiles_fmt_tel on public.profiles;
create trigger profiles_fmt_tel before insert or update of phone, fax on public.profiles
  for each row execute function public.profiles_fmt_tel();

update public.profiles set phone = public._fmt_tel(phone) where phone is not null and phone is distinct from public._fmt_tel(phone);
update public.profiles set fax = public._fmt_tel(fax) where fax is not null and fax is distinct from public._fmt_tel(fax);
update public.contact_managers set phone = coalesce(public._fmt_tel(phone), '') where phone is distinct from coalesce(public._fmt_tel(phone), '');

select count(*) filter (where phone is not null) as phones, count(*) filter (where fax is not null) as faxes from public.profiles;
