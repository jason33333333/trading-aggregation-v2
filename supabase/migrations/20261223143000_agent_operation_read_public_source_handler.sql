-- Enable the first deferred read-only public-source handler.
-- The Worker queries only active records whose official domains are already verified.
-- It returns a bounded public projection; no arbitrary URL fetch or write permission is added.
INSERT INTO private.agent_operation_action_handlers
  (action, handler_version, enabled, requires_approval, description)
VALUES
  ('read_public_source', '1', true, false,
   'Return bounded public metadata for active verified regulator sources')
ON CONFLICT (action) DO UPDATE
SET handler_version = EXCLUDED.handler_version,
    enabled = EXCLUDED.enabled,
    requires_approval = EXCLUDED.requires_approval,
    description = EXCLUDED.description,
    updated_at = now();
