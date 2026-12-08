-- Allow active moderators as well as admins to append staff audit events.
-- Reading the administrative audit log remains admin-only.
begin;
drop policy if exists audit_admin_insert on public.admin_audit_logs;
drop policy if exists audit_staff_insert on public.admin_audit_logs;
create policy audit_staff_insert on public.admin_audit_logs
  for insert with check (actor_id=auth.uid() and public.is_staff());
commit;
