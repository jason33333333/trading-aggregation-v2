-- Match the production hardening migration: staff task summaries execute with
-- the caller's permissions so the underlying RLS policy remains authoritative.
ALTER VIEW public.agent_operation_task_summaries
  SET (security_invoker = true, security_barrier = true);
