-- Enable read_logs only after the Worker contains the bounded, redacted handler.
INSERT INTO private.agent_operation_action_handlers
  (action, handler_version, enabled, requires_approval, description)
VALUES
  ('read_logs', '1', true, false, 'Return a bounded, redacted projection of recent audit events')
ON CONFLICT (action) DO UPDATE
SET handler_version=EXCLUDED.handler_version,
    enabled=EXCLUDED.enabled,
    requires_approval=EXCLUDED.requires_approval,
    description=EXCLUDED.description,
    updated_at=now();
