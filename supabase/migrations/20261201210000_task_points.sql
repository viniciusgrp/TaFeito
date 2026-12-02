ALTER TABLE spaces
  ADD COLUMN IF NOT EXISTS points_baixa INTEGER NOT NULL DEFAULT 10,
  ADD COLUMN IF NOT EXISTS points_media INTEGER NOT NULL DEFAULT 15,
  ADD COLUMN IF NOT EXISTS points_alta INTEGER NOT NULL DEFAULT 20;

ALTER TABLE spaces DROP CONSTRAINT IF EXISTS spaces_points_positive;
ALTER TABLE spaces ADD CONSTRAINT spaces_points_positive
  CHECK (points_baixa > 0 AND points_media > 0 AND points_alta > 0);

ALTER TABLE tasks
  ADD COLUMN IF NOT EXISTS custom_points INTEGER;

ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_custom_points_positive;
ALTER TABLE tasks ADD CONSTRAINT tasks_custom_points_positive
  CHECK (custom_points IS NULL OR custom_points > 0);

CREATE OR REPLACE FUNCTION complete_task(p_task_id UUID, p_photo_path TEXT DEFAULT NULL)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_task tasks;
  v_points INTEGER;
  v_baixa INTEGER;
  v_media INTEGER;
  v_alta INTEGER;
  v_was_on_time BOOLEAN;
  v_completion_id UUID;
BEGIN
  v_user_id := auth.uid();

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Você precisa estar logado';
  END IF;

  SELECT * INTO v_task
  FROM tasks
  WHERE id = p_task_id
  FOR UPDATE;

  IF v_task.id IS NULL THEN
    RAISE EXCEPTION 'Tarefa não encontrada';
  END IF;

  IF v_task.status = 'completed' THEN
    RAISE EXCEPTION 'Essa tarefa já foi concluída';
  END IF;

  IF NOT v_task.anyone_can_complete AND v_task.assigned_to IS DISTINCT FROM v_user_id THEN
    RAISE EXCEPTION 'Essa tarefa não está atribuída a você';
  END IF;

  IF NOT is_space_member(v_task.space_id) THEN
    RAISE EXCEPTION 'Você não faz parte deste espaço';
  END IF;

  SELECT points_baixa, points_media, points_alta
  INTO v_baixa, v_media, v_alta
  FROM spaces
  WHERE id = v_task.space_id;

  IF v_task.custom_points IS NOT NULL THEN
    v_points := v_task.custom_points;
  ELSE
    CASE v_task.priority
      WHEN 'baixa' THEN v_points := COALESCE(v_baixa, 10);
      WHEN 'media' THEN v_points := COALESCE(v_media, 15);
      WHEN 'alta' THEN v_points := COALESCE(v_alta, 20);
      ELSE v_points := COALESCE(v_media, 15);
    END CASE;
  END IF;

  v_was_on_time := (NOW() <= v_task.due_date) OR v_task.due_date IS NULL;
  IF v_was_on_time THEN
    v_points := v_points + 5;
  END IF;

  PERFORM 1 FROM space_members
  WHERE user_id = v_user_id AND space_id = v_task.space_id
  FOR UPDATE;

  UPDATE tasks
  SET
    status = 'completed',
    completed_at = NOW(),
    completed_by = v_user_id,
    updated_at = NOW()
  WHERE id = p_task_id;

  INSERT INTO task_completions (task_id, space_id, completed_by, photo_path, points_awarded, was_on_time)
  VALUES (p_task_id, v_task.space_id, v_user_id, p_photo_path, v_points, v_was_on_time)
  RETURNING id INTO v_completion_id;

  UPDATE space_members
  SET points = points + v_points
  WHERE user_id = v_user_id AND space_id = v_task.space_id;

  PERFORM update_user_streak(v_task.space_id, (NOW() AT TIME ZONE 'America/Sao_Paulo')::date);

  INSERT INTO activity (space_id, user_id, activity_type, task_id)
  VALUES (v_task.space_id, v_user_id, 'task_completed', p_task_id);

  RETURN v_completion_id;
END;
$$;

REVOKE ALL ON FUNCTION complete_task(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION complete_task(UUID, TEXT) TO authenticated;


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

NOTIFY pgrst, 'reload schema';

