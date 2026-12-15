-- This function is only invoked by the auth.users trigger, never by client RPC.
-- Remove default PUBLIC/client execution while retaining the existing trigger.
revoke all on function public.handle_new_user() from public;
revoke all on function public.handle_new_user() from anon;
revoke all on function public.handle_new_user() from authenticated;
