-- Prevent tasks with no enabled implementation from becoming claimable or stuck pending.
CREATE OR REPLACE FUNCTION private.enforce_enabled_agent_operation_handler()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF NEW.status IN ('pending','in_progress')
     AND NOT EXISTS (
       SELECT 1
       FROM private.agent_operation_action_handlers h
       WHERE h.action=NEW.action AND h.enabled=true
     ) THEN
    RAISE EXCEPTION USING
      errcode='42501',
      message='No enabled worker handler is registered for this agent action';
  END IF;
  -- The retry request itself must not recursively retry when its target scan fails.
  IF NEW.action='retry_idempotent_job' THEN
    NEW.retryable := false;
    NEW.max_attempts := 1;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS agent_operation_task_requires_enabled_handler
  ON public.agent_operation_tasks;
CREATE TRIGGER agent_operation_task_requires_enabled_handler
  BEFORE INSERT OR UPDATE OF status,action
  ON public.agent_operation_tasks
  FOR EACH ROW
  EXECUTE FUNCTION private.enforce_enabled_agent_operation_handler();

REVOKE ALL ON FUNCTION private.enforce_enabled_agent_operation_handler() FROM PUBLIC,anon,authenticated,service_role;
