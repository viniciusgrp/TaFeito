ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_recurrence_check;
ALTER TABLE tasks ADD CONSTRAINT tasks_recurrence_check
  CHECK (recurrence IN ('nao_repete', 'diaria', 'semanal', 'mensal', 'personalizada'));

ALTER TABLE tasks ADD COLUMN IF NOT EXISTS recurrence_interval INTEGER;
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_recurrence_interval_check;
ALTER TABLE tasks ADD CONSTRAINT tasks_recurrence_interval_check
  CHECK (
    (recurrence = 'personalizada' AND recurrence_interval BETWEEN 1 AND 365)
    OR (recurrence <> 'personalizada' AND recurrence_interval IS NULL)
  );

CREATE OR REPLACE FUNCTION materialize_task_occurrences_internal(
  p_task_id UUID,
  p_replace_following BOOLEAN
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_task tasks;
  v_root UUID;
  v_next TIMESTAMPTZ;
  v_horizon TIMESTAMPTZ;
  v_created INTEGER := 0;
  v_guard INTEGER := 0;
BEGIN
  SELECT * INTO v_task FROM tasks WHERE id = p_task_id;
  IF v_task.id IS NULL OR v_task.due_date IS NULL OR v_task.recurrence = 'nao_repete' THEN
    RETURN 0;
  END IF;
  IF v_task.recurrence = 'personalizada' AND COALESCE(v_task.recurrence_interval, 0) < 1 THEN
    RETURN 0;
  END IF;

  v_root := COALESCE(v_task.parent_task_id, v_task.id);

  IF p_replace_following THEN
    DELETE FROM tasks
    WHERE status = 'pending'
      AND id <> v_task.id
      AND (id = v_root OR parent_task_id = v_root)
      AND due_date >= v_task.due_date;
  END IF;

  v_horizon := CASE v_task.recurrence
    WHEN 'diaria' THEN v_task.due_date + INTERVAL '30 days'
    WHEN 'semanal' THEN v_task.due_date + INTERVAL '84 days'
    WHEN 'mensal' THEN v_task.due_date + INTERVAL '6 months'
    ELSE LEAST(
      v_task.due_date + (v_task.recurrence_interval || ' days')::INTERVAL * 30,
      v_task.due_date + INTERVAL '120 days'
    )
  END;

  v_next := CASE v_task.recurrence
    WHEN 'diaria' THEN v_task.due_date + INTERVAL '1 day'
    WHEN 'semanal' THEN v_task.due_date + INTERVAL '7 days'
    WHEN 'mensal' THEN v_task.due_date + INTERVAL '1 month'
    ELSE v_task.due_date + (v_task.recurrence_interval || ' days')::INTERVAL
  END;

  WHILE v_next <= v_horizon AND v_guard < 40 LOOP
    IF NOT EXISTS (
      SELECT 1 FROM tasks
      WHERE (id = v_root OR parent_task_id = v_root)
        AND due_date >= v_next - INTERVAL '12 hours'
        AND due_date < v_next + INTERVAL '12 hours'
    ) THEN
      INSERT INTO tasks (
        space_id, title, type, assigned_to, anyone_can_complete,
        due_date, recurrence, recurrence_interval, priority, custom_points,
        reminder_time, reminder_enabled, created_by, parent_task_id
      ) VALUES (
        v_task.space_id, v_task.title, v_task.type, v_task.assigned_to, v_task.anyone_can_complete,
        v_next, v_task.recurrence, v_task.recurrence_interval, v_task.priority, v_task.custom_points,
        v_task.reminder_time, v_task.reminder_enabled, v_task.created_by, v_root
      );
      v_created := v_created + 1;
    END IF;

    v_next := CASE v_task.recurrence
      WHEN 'diaria' THEN v_next + INTERVAL '1 day'
      WHEN 'semanal' THEN v_next + INTERVAL '7 days'
      WHEN 'mensal' THEN v_next + INTERVAL '1 month'
      ELSE v_next + (v_task.recurrence_interval || ' days')::INTERVAL
    END;
    v_guard := v_guard + 1;
  END LOOP;

  RETURN v_created;
END;
$$;

REVOKE ALL ON FUNCTION materialize_task_occurrences_internal(UUID, BOOLEAN) FROM PUBLIC;
REVOKE ALL ON FUNCTION materialize_task_occurrences_internal(UUID, BOOLEAN) FROM anon;
REVOKE ALL ON FUNCTION materialize_task_occurrences_internal(UUID, BOOLEAN) FROM authenticated;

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
  IF v_task.created_by IS DISTINCT FROM auth.uid()
     AND NOT EXISTS (SELECT 1 FROM spaces WHERE id = v_task.space_id AND owner_id = auth.uid()) THEN
    RAISE EXCEPTION 'Só quem criou a tarefa ou o dono do espaço pode alterar a repetição';
  END IF;

  RETURN materialize_task_occurrences_internal(p_task_id, p_replace_following);
END;
$$;

REVOKE ALL ON FUNCTION materialize_task_occurrences(UUID, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION materialize_task_occurrences(UUID, BOOLEAN) TO authenticated;

CREATE OR REPLACE FUNCTION uncomplete_task(p_task_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_task tasks;
  v_completion RECORD;
  v_last DATE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Você precisa estar logado';
  END IF;

  SELECT * INTO v_task FROM tasks WHERE id = p_task_id FOR UPDATE;
  IF v_task.id IS NULL THEN
    RAISE EXCEPTION 'Tarefa não encontrada';
  END IF;
  IF v_task.status <> 'completed' THEN
    RAISE EXCEPTION 'Essa tarefa não está concluída';
  END IF;
  IF NOT is_space_member(v_task.space_id) THEN
    RAISE EXCEPTION 'Você não faz parte deste espaço';
  END IF;
  IF v_task.completed_by IS DISTINCT FROM auth.uid()
     AND v_task.created_by IS DISTINCT FROM auth.uid()
     AND NOT EXISTS (SELECT 1 FROM spaces WHERE id = v_task.space_id AND owner_id = auth.uid()) THEN
    RAISE EXCEPTION 'Você não pode desfazer essa tarefa';
  END IF;

  FOR v_completion IN
    SELECT completed_by, SUM(points_awarded) AS points
    FROM task_completions
    WHERE task_id = p_task_id
    GROUP BY completed_by
  LOOP
    UPDATE space_members
    SET points = GREATEST(points - v_completion.points, 0)
    WHERE user_id = v_completion.completed_by AND space_id = v_task.space_id;

    SELECT MAX((completed_at AT TIME ZONE 'America/Sao_Paulo')::date)
    INTO v_last
    FROM task_completions
    WHERE space_id = v_task.space_id
      AND completed_by = v_completion.completed_by
      AND task_id <> p_task_id;

    UPDATE space_members
    SET
      last_completion_date = v_last,
      current_streak = CASE WHEN v_last IS NULL THEN 0 ELSE current_streak END
    WHERE user_id = v_completion.completed_by AND space_id = v_task.space_id;
  END LOOP;

  DELETE FROM task_completions WHERE task_id = p_task_id;

  UPDATE tasks
  SET status = 'pending', completed_at = NULL, completed_by = NULL, updated_at = NOW()
  WHERE id = p_task_id;
END;
$$;

REVOKE ALL ON FUNCTION uncomplete_task(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION uncomplete_task(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION delete_task(
  p_task_id UUID,
  p_scope TEXT,
  p_keep_history BOOLEAN
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_task tasks;
  v_root UUID;
  v_ids UUID[];
  v_completion RECORD;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Você precisa estar logado';
  END IF;
  IF p_scope NOT IN ('one', 'following') THEN
    RAISE EXCEPTION 'Escopo inválido';
  END IF;

  SELECT * INTO v_task FROM tasks WHERE id = p_task_id;
  IF v_task.id IS NULL THEN
    RAISE EXCEPTION 'Tarefa não encontrada';
  END IF;
  IF NOT is_space_member(v_task.space_id) THEN
    RAISE EXCEPTION 'Você não faz parte deste espaço';
  END IF;
  IF v_task.created_by IS DISTINCT FROM auth.uid()
     AND NOT EXISTS (SELECT 1 FROM spaces WHERE id = v_task.space_id AND owner_id = auth.uid()) THEN
    RAISE EXCEPTION 'Só quem criou a tarefa ou o dono do espaço pode excluir';
  END IF;

  v_root := COALESCE(v_task.parent_task_id, v_task.id);

  SELECT array_agg(id) INTO v_ids
  FROM tasks
  WHERE (
    p_scope = 'one' AND id = p_task_id
  ) OR (
    p_scope = 'following'
    AND (id = v_root OR parent_task_id = v_root)
    AND (due_date IS NULL OR v_task.due_date IS NULL OR due_date >= v_task.due_date)
  );

  IF v_ids IS NULL THEN
    RETURN;
  END IF;

  IF NOT p_keep_history THEN
    FOR v_completion IN
      SELECT tc.completed_by, tc.space_id, SUM(tc.points_awarded) AS points
      FROM task_completions tc
      WHERE tc.task_id = ANY(v_ids)
      GROUP BY tc.completed_by, tc.space_id
    LOOP
      UPDATE space_members
      SET points = GREATEST(points - v_completion.points, 0)
      WHERE user_id = v_completion.completed_by AND space_id = v_completion.space_id;
    END LOOP;

    DELETE FROM tasks WHERE id = ANY(v_ids);
  ELSE
    DELETE FROM tasks
    WHERE status = 'pending'
      AND id = ANY(v_ids);
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION delete_task(UUID, TEXT, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION delete_task(UUID, TEXT, BOOLEAN) TO authenticated;

DO $$
DECLARE
  v_task_id UUID;
BEGIN
  FOR v_task_id IN
    SELECT id FROM tasks
    WHERE recurrence IN ('diaria', 'semanal', 'mensal', 'personalizada')
      AND parent_task_id IS NULL
  LOOP
    PERFORM materialize_task_occurrences_internal(v_task_id, FALSE);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
