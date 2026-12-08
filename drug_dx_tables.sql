-- 병력정리 「3개월 이내」 진단명 후보 저장소 (drug-dx Edge Function 전용, 브라우저에서는 직접 못 읽음)
create table if not exists public.drug_gnl_map (
  mds_cd      text primary key,          -- 제품코드(투약이력 "약품코드")
  gnl_nm_cd   text not null,             -- 주성분코드
  itm_nm      text,
  meft_div_no text,                      -- 약효분류번호
  updated_at  timestamptz not null default now()
);
create index if not exists drug_gnl_map_gnl_idx  on public.drug_gnl_map (gnl_nm_cd);
create index if not exists drug_gnl_map_meft_idx on public.drug_gnl_map (meft_div_no);

create table if not exists public.drug_dx_cache (
  gnl_nm_cd  text primary key,           -- 성분코드 (같은 성분의 다른 제품도 이 결과를 같이 씀)
  dx         jsonb not null default '[]'::jsonb,  -- [{code, name, qty}] 사용량 순
  diag_ym    text,
  updated_at timestamptz not null default now()
);

create table if not exists public.drug_warm_state (
  id         int primary key,
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- 서버(Edge Function, service role)만 읽고 쓴다
alter table public.drug_gnl_map    enable row level security;
alter table public.drug_dx_cache   enable row level security;
alter table public.drug_warm_state enable row level security;
