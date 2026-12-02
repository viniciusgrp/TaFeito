-- Create recurring tasks (idempotent)
CREATE OR REPLACE FUNCTION create_recurring_tasks()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_created_count INTEGER := 0;
  v_series RECORD;
  v_latest_due TIMESTAMPTZ;
  v_next_due TIMESTAMPTZ;
  v_original_task tasks;
BEGIN
  -- P1-7: For each recurrence series, find the original task and ensure next occurrence exists
  FOR v_series IN
    SELECT 
      COALESCE(parent_task_id, id) as root_id,
      recurrence
    FROM tasks
    WHERE recurrence IN ('diaria', 'semanal')
    GROUP BY COALESCE(parent_task_id, id), recurrence
  LOOP
    -- Get the original (root) task
    SELECT * INTO v_original_task
    FROM tasks
    WHERE id = v_series.root_id;
    
    -- P1-7: Handle NULL due_date - skip this series
    IF v_original_task.due_date IS NULL THEN
      CONTINUE;
    END IF;

    -- Find the latest due date in this series
    SELECT COALESCE(MAX(due_date), v_original_task.due_date)
    INTO v_latest_due
    FROM tasks
    WHERE (id = v_series.root_id OR parent_task_id = v_series.root_id);

    -- Calculate next occurrence
    IF v_series.recurrence = 'diaria' THEN
      v_next_due := v_latest_due + INTERVAL '1 day';
    ELSIF v_series.recurrence = 'semanal' THEN
      v_next_due := v_latest_due + INTERVAL '7 days';
    END IF;

    -- Only create if latest is in the past or within 1 day, and next doesn't exist yet (idempotent)
    IF v_latest_due <= NOW() + INTERVAL '1 day' AND v_next_due <= NOW() + INTERVAL '1 day' THEN
      IF NOT EXISTS (
        SELECT 1 FROM tasks
        WHERE (id = v_series.root_id OR parent_task_id = v_series.root_id)
          AND due_date >= v_next_due
          AND due_date < v_next_due + INTERVAL '1 day'
      ) THEN
        INSERT INTO tasks (
          space_id, title, type, assigned_to, anyone_can_complete,
          due_date, recurrence, priority, reminder_time, reminder_enabled,
          created_by, parent_task_id, custom_points
        ) VALUES (
          v_original_task.space_id, v_original_task.title, v_original_task.type, 
          v_original_task.assigned_to, v_original_task.anyone_can_complete,
          v_next_due, v_original_task.recurrence, v_original_task.priority, 
          v_original_task.reminder_time, v_original_task.reminder_enabled,
          v_original_task.created_by, v_series.root_id, v_original_task.custom_points
        );
        v_created_count := v_created_count + 1;
      END IF;
    END IF;
  END LOOP;

  RETURN v_created_count;
END;
$$;

REVOKE EXECUTE ON FUNCTION create_recurring_tasks FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION create_recurring_tasks FROM anon;
REVOKE EXECUTE ON FUNCTION create_recurring_tasks FROM authenticated;

-- Reset weekly rankings (Sunday in America/Sao_Paulo, idempotent)
CREATE OR REPLACE FUNCTION reset_weekly_rankings()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today DATE;
  v_last_sunday DATE;
  v_last_saturday DATE;
  v_upserted_count INTEGER;
BEGIN
  -- Get today in America/Sao_Paulo (P1-4: cast AT TIME ZONE result to date)
  v_today := (NOW() AT TIME ZONE 'America/Sao_Paulo')::date;
  
  -- Calculate last completed Sunday-Saturday week
  -- Saturday = today - DOW - 1 (DOW: 0=Sunday, 6=Saturday)
  v_last_saturday := v_today - EXTRACT(DOW FROM v_today)::int - 1;
  v_last_sunday := v_last_saturday - 6;

  -- Archive last week's rankings (idempotent via ON CONFLICT)
  WITH ranked_users AS (
    SELECT
      sm.space_id,
      sm.user_id,
      COALESCE(SUM(tc.points_awarded), 0) as total_points,
      COUNT(tc.id) as tasks_completed,
      ROW_NUMBER() OVER (PARTITION BY sm.space_id ORDER BY COALESCE(SUM(tc.points_awarded), 0) DESC) as rank
    FROM space_members sm
    LEFT JOIN task_completions tc ON tc.completed_by = sm.user_id AND tc.space_id = sm.space_id
      -- P1-4: cast completed_at to date in Sao Paulo TZ, compare dates
      AND (tc.completed_at AT TIME ZONE 'America/Sao_Paulo')::date >= v_last_sunday
      AND (tc.completed_at AT TIME ZONE 'America/Sao_Paulo')::date <= v_last_saturday
    GROUP BY sm.space_id, sm.user_id
  )
  INSERT INTO weekly_rankings (space_id, user_id, week_start, week_end, points, tasks_completed, rank)
  SELECT space_id, user_id, v_last_sunday, v_last_saturday, total_points, tasks_completed, rank
  FROM ranked_users
  ON CONFLICT (space_id, user_id, week_start) DO UPDATE
  SET points = EXCLUDED.points, tasks_completed = EXCLUDED.tasks_completed, rank = EXCLUDED.rank;

  GET DIAGNOSTICS v_upserted_count = ROW_COUNT;
  RETURN v_upserted_count;
END;
$$;

REVOKE EXECUTE ON FUNCTION reset_weekly_rankings FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION reset_weekly_rankings FROM anon;
REVOKE EXECUTE ON FUNCTION reset_weekly_rankings FROM authenticated;

DROP TRIGGER IF EXISTS protect_space_members_before_update ON space_members;
DROP TRIGGER IF EXISTS protect_task_before_update ON tasks;

-- Protect space_members from unauthorized updates (points/streaks only via SECURITY DEFINER functions)
CREATE OR REPLACE FUNCTION protect_space_members_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
BEGIN
  -- Check if this is a trusted update from a SECURITY DEFINER function
  -- SECURITY DEFINER functions run as the function owner (postgres/owner), not as authenticated/anon
  IF current_user IN ('authenticated', 'anon') THEN
    -- Client is trying to UPDATE directly - block all protected columns
    IF NEW.points IS DISTINCT FROM OLD.points THEN
      RAISE EXCEPTION 'Cannot change points directly';
    END IF;
    IF NEW.current_streak IS DISTINCT FROM OLD.current_streak THEN
      RAISE EXCEPTION 'Cannot change current_streak directly';
    END IF;
    IF NEW.longest_streak IS DISTINCT FROM OLD.longest_streak THEN
      RAISE EXCEPTION 'Cannot change longest_streak directly';
    END IF;
    IF NEW.last_completion_date IS DISTINCT FROM OLD.last_completion_date THEN
      RAISE EXCEPTION 'Cannot change last_completion_date directly';
    END IF;
  END IF;

  -- Prevent changes to immutable columns (always, even from SECURITY DEFINER)
  IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'Cannot change user_id';
  END IF;
  IF NEW.space_id IS DISTINCT FROM OLD.space_id THEN
    RAISE EXCEPTION 'Cannot change space_id';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER protect_space_members_before_update
  BEFORE UPDATE ON space_members
  FOR EACH ROW
  EXECUTE FUNCTION protect_space_members_update();

-- Protect tasks from unauthorized assignment changes
CREATE OR REPLACE FUNCTION protect_task_assignment()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_is_creator BOOLEAN;
  v_is_owner BOOLEAN;
BEGIN
  -- SECURITY DEFINER functions run as owner, not authenticated/anon
  -- Allow them to change completion fields
  IF current_user NOT IN ('authenticated', 'anon') THEN
    -- Trusted update from SECURITY DEFINER RPC - allow completion fields
    -- But still block immutables
    IF NEW.space_id IS DISTINCT FROM OLD.space_id THEN
      RAISE EXCEPTION 'Cannot change space_id';
    END IF;
    IF NEW.created_by IS DISTINCT FROM OLD.created_by THEN
      RAISE EXCEPTION 'Cannot change created_by';
    END IF;
    RETURN NEW;
  END IF;

  -- Client UPDATE - enforce all restrictions
  v_is_creator := (OLD.created_by = auth.uid());
  v_is_owner := EXISTS (SELECT 1 FROM spaces WHERE id = OLD.space_id AND owner_id = auth.uid());

  -- Only creator or owner of THIS task's space can change assignment/anyone_can_complete
  IF NOT (v_is_creator OR v_is_owner) THEN
    IF NEW.assigned_to IS DISTINCT FROM OLD.assigned_to THEN
      RAISE EXCEPTION 'Only task creator or space owner can change assignment';
    END IF;
    IF NEW.anyone_can_complete IS DISTINCT FROM OLD.anyone_can_complete THEN
      RAISE EXCEPTION 'Only task creator or space owner can change anyone_can_complete';
    END IF;
  END IF;

  -- Nobody (client) can change these via UPDATE (only via complete_task RPC)
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'Cannot change status directly - use complete_task RPC';
  END IF;
  IF NEW.completed_at IS DISTINCT FROM OLD.completed_at THEN
    RAISE EXCEPTION 'Cannot change completed_at directly';
  END IF;
  IF NEW.completed_by IS DISTINCT FROM OLD.completed_by THEN
    RAISE EXCEPTION 'Cannot change completed_by directly';
  END IF;

  -- Immutable fields
  IF NEW.space_id IS DISTINCT FROM OLD.space_id THEN
    RAISE EXCEPTION 'Cannot change space_id';
  END IF;
  IF NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'Cannot change created_by';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER protect_task_before_update
  BEFORE UPDATE ON tasks
  FOR EACH ROW
  WHEN (OLD.status = 'pending')
  EXECUTE FUNCTION protect_task_assignment();
