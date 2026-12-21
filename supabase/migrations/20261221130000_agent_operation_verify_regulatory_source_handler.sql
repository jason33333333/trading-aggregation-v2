-- Enable the bounded single-source regulator scan handler.
INSERT INTO private.agent_operation_action_handlers
  (action,handler_version,enabled,requires_approval,description)
VALUES
  ('verify_regulatory_source','1',true,false,'Scan one active official-domain-verified regulator source and persist evidence candidates without changing existing platform verification'),
  ('retry_idempotent_job','1',true,false,'Retry one failed, idempotent regulator source scan after its database-enforced cooldown')
ON CONFLICT (action) DO UPDATE
SET handler_version=EXCLUDED.handler_version,
    enabled=EXCLUDED.enabled,
    requires_approval=EXCLUDED.requires_approval,
    description=EXCLUDED.description,
    updated_at=now();
