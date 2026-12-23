alter table public.page_visits
  add column if not exists asn text,
  add column if not exists asn_org text,
  add column if not exists asn_domain text,
  add column if not exists asn_type text,
  add column if not exists is_hosting_network boolean,
  add column if not exists is_anonymous_network boolean,
  add column if not exists network_checked_at timestamp with time zone,
  add column if not exists network_check_status text not null default 'pending';

alter table public.page_visits
  drop constraint if exists page_visits_network_check_status_check;

alter table public.page_visits
  add constraint page_visits_network_check_status_check
  check (network_check_status = any (array[
    'pending'::text,
    'checked'::text,
    'no-asn'::text,
    'no-ip'::text,
    'unavailable'::text,
    'private-ip'::text
  ]));

comment on column public.page_visits.asn is
  'ASN identifier returned by the server-side visitor network lookup.';
comment on column public.page_visits.asn_org is
  'Organization name associated with the visitor ASN; this does not prove the request was automated.';
comment on column public.page_visits.network_check_status is
  'Result of the server-side visitor ASN lookup: pending, checked, no-asn, no-ip, unavailable, or private-ip.';

create index if not exists idx_page_visits_network_check_created_at
  on public.page_visits (network_check_status, created_at asc)
  where network_check_status in ('pending', 'unavailable');
