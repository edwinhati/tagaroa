-- migration-guard: allow replaces two trigger functions with the same bodies plus an expires_at filter; a rollback keeps the new bodies, which only end fewer elevations.
-- An elevation past expires_at already ended. Stamping ended_at on it when a
-- membership goes or a user is banned would record a false end and void the
-- review taken of it (ended_at is in its review snapshot), so end live ones only,
-- as DELETE /access-control/break-glass/:id does.
CREATE OR REPLACE FUNCTION access_control.revoke_departed_membership() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'team_member' THEN
    UPDATE access_control.access_assignment SET revoked_at = CURRENT_TIMESTAMP
      WHERE user_id = OLD.user_id AND team_id = OLD.team_id AND revoked_at IS NULL;
    UPDATE access_control.break_glass_elevation SET ended_at = CURRENT_TIMESTAMP
      WHERE user_id = OLD.user_id AND team_id = OLD.team_id AND ended_at IS NULL
        AND expires_at > CURRENT_TIMESTAMP;
  ELSE
    UPDATE access_control.access_assignment SET revoked_at = CURRENT_TIMESTAMP
      WHERE user_id = OLD.user_id AND organization_id = OLD.organization_id AND revoked_at IS NULL;
    UPDATE access_control.break_glass_elevation SET ended_at = CURRENT_TIMESTAMP
      WHERE user_id = OLD.user_id AND organization_id = OLD.organization_id AND ended_at IS NULL
        AND expires_at > CURRENT_TIMESTAMP;
  END IF;
  RETURN OLD;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION access_control.revoke_suspended_access() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.banned IS TRUE AND OLD.banned IS DISTINCT FROM TRUE THEN
    UPDATE access_control.access_assignment SET revoked_at = CURRENT_TIMESTAMP
      WHERE user_id = NEW.id AND revoked_at IS NULL;
    UPDATE access_control.break_glass_elevation SET ended_at = CURRENT_TIMESTAMP
      WHERE user_id = NEW.id AND ended_at IS NULL
        AND expires_at > CURRENT_TIMESTAMP;
  END IF;
  RETURN NEW;
END;
$$;
