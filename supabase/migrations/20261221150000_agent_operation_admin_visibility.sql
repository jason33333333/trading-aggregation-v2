-- Publish a staff-safe projection of enabled Agent handlers for the approval console.
CREATE TABLE IF NOT EXISTS public.agent_operation_handler_summaries (
  action text PRIMARY KEY,
  enabled boolean NOT NULL,
  requires_approval boolean NOT NULL,
  description text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.agent_operation_handler_summaries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.agent_operation_handler_summaries FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON TABLE public.agent_operation_handler_summaries TO authenticated;

DROP POLICY IF EXISTS agent_operation_handler_summaries_staff_select
  ON public.agent_operation_handler_summaries;
CREATE POLICY agent_operation_handler_summaries_staff_select
  ON public.agent_operation_handler_summaries FOR SELECT TO authenticated
  USING (public.is_staff());

CREATE OR REPLACE FUNCTION private.sync_agent_operation_handler_summary()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF TG_OP='DELETE' THEN
    DELETE FROM public.agent_operation_handler_summaries WHERE action=OLD.action;
    RETURN OLD;
  END IF;
  INSERT INTO public.agent_operation_handler_summaries(action,enabled,requires_approval,description,updated_at)
  VALUES (NEW.action,NEW.enabled,NEW.requires_approval,NEW.description,NEW.updated_at)
  ON CONFLICT (action) DO UPDATE
  SET enabled=EXCLUDED.enabled,
      requires_approval=EXCLUDED.requires_approval,
      description=EXCLUDED.description,
      updated_at=EXCLUDED.updated_at;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS agent_operation_handler_summary_sync
  ON private.agent_operation_action_handlers;
CREATE TRIGGER agent_operation_handler_summary_sync
  AFTER INSERT OR UPDATE OR DELETE
  ON private.agent_operation_action_handlers
  FOR EACH ROW
  EXECUTE FUNCTION private.sync_agent_operation_handler_summary();

INSERT INTO public.agent_operation_handler_summaries(action,enabled,requires_approval,description,updated_at)
SELECT action,enabled,requires_approval,description,updated_at
FROM private.agent_operation_action_handlers
ON CONFLICT (action) DO UPDATE
SET enabled=EXCLUDED.enabled,
    requires_approval=EXCLUDED.requires_approval,
    description=EXCLUDED.description,
    updated_at=EXCLUDED.updated_at;

REVOKE ALL ON FUNCTION private.sync_agent_operation_handler_summary() FROM PUBLIC,anon,authenticated,service_role;
