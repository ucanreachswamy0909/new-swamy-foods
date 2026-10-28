-- MANUAL EXAMPLE ONLY. Do not run until the organization has approved a 90-day location retention policy.
-- This removes coordinates from old one-time check-in events while preserving the audit event itself.
-- Review table schema and test in staging first.
update public.sf_audit_events
set latitude = null,
    longitude = null,
    details = coalesce(details, '{}'::jsonb) || jsonb_build_object('location_redacted_at', now(), 'redaction_reason', 'approved_retention_policy')
where event_type = 'location_check_in'
  and created_at < now() - interval '90 days'
  and (latitude is not null or longitude is not null);
