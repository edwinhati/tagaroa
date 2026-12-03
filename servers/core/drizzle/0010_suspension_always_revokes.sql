-- migration-guard: allow replaces one trigger function with the same body minus a condition; a rollback keeps the new body, which only revokes more.
-- A timed ban that ran out leaves `banned` true until the next sign-in. The old
-- condition took suspending such a person again for no change and kept what they
-- had been granted since. Any write that sets `banned` revokes now; rows already
-- revoked or ended are left as they are.
CREATE OR REPLACE FUNCTION access_control.revoke_suspended_access() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.banned IS TRUE THEN
    UPDATE access_control.access_assignment SET revoked_at = CURRENT_TIMESTAMP
      WHERE user_id = NEW.id AND revoked_at IS NULL;
    UPDATE access_control.break_glass_elevation SET ended_at = CURRENT_TIMESTAMP
      WHERE user_id = NEW.id AND ended_at IS NULL
        AND expires_at > CURRENT_TIMESTAMP;
  END IF;
  RETURN NEW;
END;
$$;
