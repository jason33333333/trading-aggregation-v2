-- Public users may see only verified, unexpired exact-domain evidence.
insert into public.platform_official_domain_evidence (
  platform_id, website_host, website_url, evidence_source_url, evidence_summary,
  verification_status, submitted_by
) values (
  '22222222-2222-4222-8222-222222222222', 'broker.example', 'https://broker.example/',
  'https://registry.example/brand-record', 'Registry entry explicitly associates the brand with this official website.',
  'pending', '33333333-3333-4333-8333-333333333333'
);
insert into public.platform_official_domain_evidence (
  platform_id, website_host, website_url, evidence_source_url, evidence_summary,
  verification_status, reviewed_by, reviewed_at, review_note
) values (
  '22222222-2222-4222-8222-222222222222', 'broker.example', 'https://broker.example/',
  'https://registry.example/brand-record', 'Registry entry explicitly associates the brand with this official website.',
  'verified', '11111111-1111-4111-8111-111111111111', now(), 'Matched registry record and brand domain.'
);
insert into public.platform_official_domain_evidence (
  platform_id, website_host, website_url, evidence_source_url, evidence_summary,
  verification_status, reviewed_by, reviewed_at, review_note, expires_at
) values (
  '22222222-2222-4222-8222-222222222222', 'expired.example', 'https://expired.example/',
  'https://registry.example/old-record', 'Historical record explicitly associates the old brand domain.',
  'verified', '11111111-1111-4111-8111-111111111111', now(), 'Historical evidence is no longer current.', now() - interval '1 day'
);
set role anon;
do $$
declare visible_count integer;
begin
  select count(*) into visible_count from public.platform_official_domain_evidence;
  if visible_count <> 1 then raise exception 'anon should see only one verified unexpired row, got %', visible_count; end if;
end $$;
reset role;

set role authenticated;
select set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', false);
select set_config('app.is_staff', 'true', false);
do $$
declare visible_count integer;
begin
  select count(*) into visible_count from public.platform_official_domain_evidence;
  if visible_count <> 3 then raise exception 'staff should see pending, verified and expired rows, got %', visible_count; end if;
end $$;
do $$
declare changed_count integer;
begin
  update public.platform_official_domain_evidence
  set verification_status='verified', reviewed_by='33333333-3333-4333-8333-333333333333',
      reviewed_at=now(), review_note='Moderator cannot verify official domains.'
  where website_host='broker.example' and verification_status='pending';
  get diagnostics changed_count = row_count;
  if changed_count <> 0 then raise exception 'moderator unexpectedly changed official domain verification'; end if;
end $$;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
do $$
declare changed_count integer;
begin
  update public.platform_official_domain_evidence
  set verification_status='verified', reviewed_by='11111111-1111-4111-8111-111111111111',
      reviewed_at=now(), review_note='Admin matched the official brand-domain source.'
  where website_host='broker.example' and verification_status='pending';
  get diagnostics changed_count = row_count;
  if changed_count <> 1 then raise exception 'active admin could not verify official domain'; end if;
end $$;
reset role;

set role anon;
do $$
declare visible_count integer;
begin
  select count(*) into visible_count from public.platform_official_domain_evidence;
  if visible_count <> 2 then raise exception 'public should see two verified unexpired rows after admin review, got %', visible_count; end if;
end $$;
reset role;

-- Invalid domain-to-URL mappings and unaudited verified states must fail at the database layer.
do $$
begin
  begin
    insert into public.platform_official_domain_evidence (
      platform_id, website_host, website_url, evidence_source_url, evidence_summary
    ) values (
      '22222222-2222-4222-8222-222222222222', 'broker.example', 'https://attacker.example/',
      'https://registry.example/record', 'This evidence text is long enough to pass the length check.'
    );
    raise exception 'mismatched hostname unexpectedly accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.platform_official_domain_evidence (
      platform_id, website_host, website_url, evidence_source_url, evidence_summary,
      verification_status
    ) values (
      '22222222-2222-4222-8222-222222222222', 'unreviewed.example', 'https://unreviewed.example/',
      'https://registry.example/record', 'This evidence text is long enough to pass the length check.',
      'verified'
    );
    raise exception 'verified row without reviewer audit unexpectedly accepted';
  exception when check_violation then null;
  end;
end $$;
