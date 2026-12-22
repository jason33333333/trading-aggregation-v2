-- Match the production hardening migration: staff task summaries execute with
-- caller permissions, while raw payload/result columns remain inaccessible.
ALTER VIEW public.agent_operation_task_summaries
  SET (security_invoker = true, security_barrier = true);

GRANT SELECT (
  id, agent_key, action, target_type, target_id, risk_level, status,
  policy_reason, requires_approval, retryable, attempt_count, max_attempts,
  next_attempt_at, lease_until, error_code, approved_by, approved_at,
  created_at, updated_at, completed_at
) ON TABLE public.agent_operation_tasks TO authenticated;

DROP POLICY IF EXISTS agent_operation_tasks_staff_summary_read
  ON public.agent_operation_tasks;
CREATE POLICY agent_operation_tasks_staff_summary_read
  ON public.agent_operation_tasks FOR SELECT TO authenticated
  USING (public.is_staff());
