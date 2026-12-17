drop trigger if exists audit_profile_privilege_change on public.profiles;

create trigger audit_profile_privilege_change
after update of role, account_status on public.profiles
for each row
when (old.role is distinct from new.role or old.account_status is distinct from new.account_status)
execute function audit_private.capture_content_mutation_audit();

comment on trigger audit_profile_privilege_change on public.profiles is
  'Records only role/account-status changes; profile text and preferences are intentionally excluded.';
