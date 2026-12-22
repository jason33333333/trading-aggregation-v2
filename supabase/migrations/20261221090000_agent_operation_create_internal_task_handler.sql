-- Enable only the bounded idempotent internal-task enqueue handler.
-- Child actions are restricted in the Worker to registered read-only handlers.
INSERT INTO private.agent_operation_action_handlers
  (action, handler_version, enabled, requires_approval, description)
VALUES
  ('create_internal_task', '1', true, false, 'Enqueue an idempotent child task limited to registered read-only handlers')
ON CONFLICT (action) DO UPDATE
SET handler_version=EXCLUDED.handler_version,
    enabled=EXCLUDED.enabled,
    requires_approval=EXCLUDED.requires_approval,
    description=EXCLUDED.description,
    updated_at=now();
