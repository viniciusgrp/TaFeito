-- Family members may complete a task assigned to someone else, and may
-- change who is responsible. Outsiders still cannot. Status, points and
-- completion fields stay writable only through the SECURITY DEFINER RPCs.
-- This does not use a set_config / trusted_update flag.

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

  -- Any member of this space may complete the task, even when it is
  -- assigned to somebody else. completed_by and the points go to the
  -- member who completes it. The app confirms before calling this.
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

  IF v_task.type = 'pessoal' THEN
    UPDATE space_members
    SET personal_points = personal_points + v_points
    WHERE user_id = v_user_id AND space_id = v_task.space_id;
  ELSE
    UPDATE space_members
    SET points = points + v_points
    WHERE user_id = v_user_id AND space_id = v_task.space_id;
  END IF;

  PERFORM update_user_streak(v_task.space_id, (NOW() AT TIME ZONE 'America/Sao_Paulo')::date);

  INSERT INTO activity (space_id, user_id, activity_type, task_id)
  VALUES (v_task.space_id, v_user_id, 'task_completed', p_task_id);

  RETURN v_completion_id;
END;
$$;

REVOKE ALL ON FUNCTION complete_task(UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION complete_task(UUID, TEXT) FROM anon;
GRANT EXECUTE ON FUNCTION complete_task(UUID, TEXT) TO authenticated;

-- Editing a repeating task offers "esta e as próximas". That path calls
-- this RPC. Any member of the space may do it; someone outside may not.
CREATE OR REPLACE FUNCTION materialize_task_occurrences(
  p_task_id UUID,
  p_replace_following BOOLEAN DEFAULT FALSE
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_task tasks;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Você precisa estar logado';
  END IF;

  SELECT * INTO v_task FROM tasks WHERE id = p_task_id;
  IF v_task.id IS NULL THEN
    RAISE EXCEPTION 'Tarefa não encontrada';
  END IF;
  IF NOT is_space_member(v_task.space_id) THEN
    RAISE EXCEPTION 'Você não faz parte deste espaço';
  END IF;

  RETURN materialize_task_occurrences_internal(p_task_id, p_replace_following);
END;
$$;

REVOKE ALL ON FUNCTION materialize_task_occurrences(UUID, BOOLEAN) FROM PUBLIC;
REVOKE ALL ON FUNCTION materialize_task_occurrences(UUID, BOOLEAN) FROM anon;
GRANT EXECUTE ON FUNCTION materialize_task_occurrences(UUID, BOOLEAN) TO authenticated;

CREATE OR REPLACE FUNCTION protect_task_assignment()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  -- SECURITY DEFINER RPCs (complete_task and the like) run as the owner,
  -- not as authenticated/anon. They are the only path that may change
  -- completion fields. This is the role of the caller, not a GUC flag.
  IF current_user NOT IN ('authenticated', 'anon') THEN
    IF NEW.space_id IS DISTINCT FROM OLD.space_id THEN
      RAISE EXCEPTION 'Cannot change space_id';
    END IF;
    IF NEW.created_by IS DISTINCT FROM OLD.created_by THEN
      RAISE EXCEPTION 'Cannot change created_by';
    END IF;
    RETURN NEW;
  END IF;

  IF NOT is_space_member(OLD.space_id) THEN
    RAISE EXCEPTION 'Você não faz parte deste espaço';
  END IF;

  -- Any member of this space may change who is responsible, including
  -- anyone_can_complete. The new person must belong to the same space.
  IF NEW.assigned_to IS DISTINCT FROM OLD.assigned_to
     AND NEW.assigned_to IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM space_members
       WHERE space_id = OLD.space_id AND user_id = NEW.assigned_to
     ) THEN
    RAISE EXCEPTION 'O responsável precisa ser um membro deste espaço';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'Cannot change status directly - use complete_task RPC';
  END IF;
  IF NEW.completed_at IS DISTINCT FROM OLD.completed_at THEN
    RAISE EXCEPTION 'Cannot change completed_at directly';
  END IF;
  IF NEW.completed_by IS DISTINCT FROM OLD.completed_by THEN
    RAISE EXCEPTION 'Cannot change completed_by directly';
  END IF;

  IF NEW.space_id IS DISTINCT FROM OLD.space_id THEN
    RAISE EXCEPTION 'Cannot change space_id';
  END IF;
  IF NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'Cannot change created_by';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS protect_task_before_update ON tasks;
CREATE TRIGGER protect_task_before_update
  BEFORE UPDATE ON tasks
  FOR EACH ROW
  WHEN (OLD.status = 'pending')
  EXECUTE FUNCTION protect_task_assignment();

NOTIFY pgrst, 'reload schema';
