-- Bounded retry for idempotent internal-task enqueue operations.
-- A parent may retry once when the child enqueue fails during a transient deployment
-- window (for example, while the database action allowlist is being migrated).
-- Child task creation is idempotent by its own idempotency_key and only permits
-- read-only or draft-only handlers. Approval-gated and other actions are unchanged.

CREATE OR REPLACE FUNCTION private.set_agent_operation_internal_task_retry_policy()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'private'
AS $function$
BEGIN
  IF NEW.action = 'create_internal_task'
     AND NEW.risk_level = 'low'
     AND NEW.requires_approval = false
     AND jsonb_typeof(NEW.payload) = 'object'
     AND NEW.payload->>'action' IN (
       'read_health',
       'read_queue',
       'read_logs',
       'analyze_operations',
       'read_public_source',
       'draft_user_reply'
     )
     AND NEW.payload->>'idempotency_key' ~ '^[A-Za-z0-9:_-]{8,180}$' THEN
    NEW.retryable := true;
    NEW.max_attempts := 2;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.set_agent_operation_internal_task_retry_policy() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS agent_operation_internal_task_retry_policy
  ON public.agent_operation_tasks;

CREATE TRIGGER agent_operation_internal_task_retry_policy
BEFORE INSERT ON public.agent_operation_tasks
FOR EACH ROW
EXECUTE FUNCTION private.set_agent_operation_internal_task_retry_policy();
