-- Public users may see only verified, unexpired exact-domain evidence.
insert into public.platform_official_domain_evidence (
  platform_id, website_host, website_url, evidence_source_url, evidence_summary,
  verification_status, submitted_by
) values (
  '22222222-2222-4222-8222-222222222222', 'broker.example', 'https://broker.example/',
  'https://registry.example/brand-record', 'Registry entry explicitly associates the brand with this official website.',
  'pending', '11111111-1111-4111-8111-111111111111'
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
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
select set_config('app.is_staff', 'false', false);
do $$
declare visible_count integer;
begin
  select count(*) into visible_count from public.platform_official_domain_evidence;
  if visible_count <> 1 then raise exception 'non-staff should see only public verified row, got %', visible_count; end if;
end $$;
select set_config('app.is_staff', 'true', false);
do $$
declare visible_count integer;
begin
  select count(*) into visible_count from public.platform_official_domain_evidence;
  if visible_count <> 3 then raise exception 'staff should see pending, verified and expired rows, got %', visible_count; end if;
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
