-- Enable the read-only verified public source metadata handler.
-- This handler never fetches URLs or exposes internal allowlists/access notes.
INSERT INTO private.agent_operation_action_handlers
  (action, handler_version, enabled, requires_approval, description)
VALUES
  ('read_public_source', '1', true, false, 'Read bounded metadata for active verified public sources only')
ON CONFLICT (action) DO UPDATE
SET handler_version=EXCLUDED.handler_version,
    enabled=EXCLUDED.enabled,
    requires_approval=EXCLUDED.requires_approval,
    description=EXCLUDED.description,
    updated_at=now();
