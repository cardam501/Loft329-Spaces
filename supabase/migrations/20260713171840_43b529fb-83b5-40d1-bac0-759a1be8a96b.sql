-- Store the dispatch secret in vault so pg_cron can read it
SELECT vault.create_secret($SECRET_VAL$__PLACEHOLDER__$SECRET_VAL$, 'email_dispatch_secret')
WHERE NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'email_dispatch_secret');