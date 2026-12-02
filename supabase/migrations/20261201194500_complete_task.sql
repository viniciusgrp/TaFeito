CREATE OR REPLACE FUNCTION update_user_streak(
  p_space_id UUID,
  p_completion_date DATE
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_last_date DATE;
  v_current_streak INTEGER;
  v_user_id UUID;
BEGIN
  v_user_id := auth.uid();

  SELECT last_completion_date, current_streak
  INTO v_last_date, v_current_streak
  FROM space_members
  WHERE user_id = v_user_id AND space_id = p_space_id
  FOR UPDATE;

  IF v_last_date IS NULL OR v_last_date < p_completion_date - INTERVAL '1 day' THEN
    v_current_streak := 1;
  ELSIF v_last_date = p_completion_date - INTERVAL '1 day' THEN
    v_current_streak := v_current_streak + 1;
  ELSIF v_last_date = p_completion_date THEN
    RETURN;
  ELSE
    v_current_streak := 1;
  END IF;

  UPDATE space_members
  SET
    current_streak = v_current_streak,
    longest_streak = GREATEST(longest_streak, v_current_streak),
    last_completion_date = p_completion_date
  WHERE user_id = v_user_id AND space_id = p_space_id;
END;
$$;

REVOKE ALL ON FUNCTION update_user_streak(UUID, DATE) FROM PUBLIC;
REVOKE ALL ON FUNCTION update_user_streak(UUID, DATE) FROM anon;
REVOKE ALL ON FUNCTION update_user_streak(UUID, DATE) FROM authenticated;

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

  v_was_on_time := (NOW() <= v_task.due_date) OR v_task.due_date IS NULL;
  CASE v_task.priority
    WHEN 'baixa' THEN v_points := 10;
    WHEN 'media' THEN v_points := 15;
    WHEN 'alta' THEN v_points := 20;
    ELSE v_points := 10;
  END CASE;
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

NOTIFY pgrst, 'reload schema';
