-- Invite codes are stored as lowercase hex, while the app sends uppercase.
CREATE OR REPLACE FUNCTION join_space_by_invite(p_invite_code TEXT)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_space_id UUID;
  v_user_id UUID;
BEGIN
  v_user_id := auth.uid();

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Você precisa estar logado';
  END IF;

  IF p_invite_code IS NULL OR trim(p_invite_code) = '' THEN
    RAISE EXCEPTION 'Digite o código do convite';
  END IF;

  SELECT id INTO v_space_id
  FROM spaces
  WHERE lower(invite_code) = lower(trim(p_invite_code));

  IF v_space_id IS NULL THEN
    RAISE EXCEPTION 'Código de convite inválido';
  END IF;

  IF EXISTS (
    SELECT 1 FROM space_members
    WHERE space_id = v_space_id AND user_id = v_user_id
  ) THEN
    RAISE EXCEPTION 'Você já faz parte deste espaço';
  END IF;

  INSERT INTO space_members (space_id, user_id, role)
  VALUES (v_space_id, v_user_id, 'member');

  INSERT INTO activity (space_id, user_id, activity_type)
  VALUES (v_space_id, v_user_id, 'member_joined');

  RETURN v_space_id;
END;
$$;

REVOKE ALL ON FUNCTION join_space_by_invite(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION join_space_by_invite(TEXT) TO authenticated;

ALTER TABLE tasks ADD COLUMN IF NOT EXISTS description TEXT;

ALTER TABLE rewards ADD COLUMN IF NOT EXISTS reward_scope TEXT NOT NULL DEFAULT 'familia';
ALTER TABLE rewards DROP CONSTRAINT IF EXISTS rewards_reward_scope_check;
ALTER TABLE rewards ADD CONSTRAINT rewards_reward_scope_check
  CHECK (reward_scope IN ('familia', 'pessoal'));

ALTER TABLE space_members ADD COLUMN IF NOT EXISTS personal_points INTEGER NOT NULL DEFAULT 0;
ALTER TABLE space_members DROP CONSTRAINT IF EXISTS space_members_personal_points_check;
ALTER TABLE space_members ADD CONSTRAINT space_members_personal_points_check
  CHECK (personal_points >= 0);

-- Split the old mixed balance. Past redemptions were family rewards, so spend
-- comes out of family points first and only then out of personal points.
WITH earned AS (
  SELECT
    tc.space_id,
    tc.completed_by AS user_id,
    COALESCE(SUM(tc.points_awarded) FILTER (WHERE t.type = 'pessoal'), 0)::integer AS personal_earned,
    COALESCE(SUM(tc.points_awarded) FILTER (WHERE t.type IS DISTINCT FROM 'pessoal'), 0)::integer AS family_earned
  FROM task_completions tc
  JOIN tasks t ON t.id = tc.task_id
  GROUP BY tc.space_id, tc.completed_by
),
spent AS (
  SELECT space_id, redeemed_by AS user_id, COALESCE(SUM(cost), 0)::integer AS spent
  FROM redemptions
  GROUP BY space_id, redeemed_by
)
UPDATE space_members sm
SET
  personal_points = GREATEST(
    COALESCE(e.personal_earned, 0) - GREATEST(COALESCE(s.spent, 0) - COALESCE(e.family_earned, 0), 0),
    0
  ),
  points = GREATEST(COALESCE(e.family_earned, 0) - COALESCE(s.spent, 0), 0)
FROM space_members sm2
LEFT JOIN earned e ON e.space_id = sm2.space_id AND e.user_id = sm2.user_id
LEFT JOIN spent s ON s.space_id = sm2.space_id AND s.user_id = sm2.user_id
WHERE sm.id = sm2.id;

CREATE OR REPLACE FUNCTION protect_space_members_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF NEW.points IS DISTINCT FROM OLD.points THEN
      RAISE EXCEPTION 'Cannot change points directly';
    END IF;
    IF NEW.personal_points IS DISTINCT FROM OLD.personal_points THEN
      RAISE EXCEPTION 'Cannot change personal_points directly';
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

  IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'Cannot change user_id';
  END IF;
  IF NEW.space_id IS DISTINCT FROM OLD.space_id THEN
    RAISE EXCEPTION 'Cannot change space_id';
  END IF;

  RETURN NEW;
END;
$$;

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
GRANT EXECUTE ON FUNCTION complete_task(UUID, TEXT) TO authenticated;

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
    IF v_task.type = 'pessoal' THEN
      UPDATE space_members
      SET personal_points = GREATEST(personal_points - v_completion.points, 0)
      WHERE user_id = v_completion.completed_by AND space_id = v_task.space_id;
    ELSE
      UPDATE space_members
      SET points = GREATEST(points - v_completion.points, 0)
      WHERE user_id = v_completion.completed_by AND space_id = v_task.space_id;
    END IF;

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
      SELECT tc.completed_by, tc.space_id, t.type, SUM(tc.points_awarded) AS points
      FROM task_completions tc
      JOIN tasks t ON t.id = tc.task_id
      WHERE tc.task_id = ANY(v_ids)
      GROUP BY tc.completed_by, tc.space_id, t.type
    LOOP
      IF v_completion.type = 'pessoal' THEN
        UPDATE space_members
        SET personal_points = GREATEST(personal_points - v_completion.points, 0)
        WHERE user_id = v_completion.completed_by AND space_id = v_completion.space_id;
      ELSE
        UPDATE space_members
        SET points = GREATEST(points - v_completion.points, 0)
        WHERE user_id = v_completion.completed_by AND space_id = v_completion.space_id;
      END IF;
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

CREATE OR REPLACE FUNCTION redeem_reward(p_reward_id UUID)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_reward rewards;
  v_member space_members;
  v_redemption_id UUID;
  v_total INTEGER;
  v_period_count INTEGER;
  v_period_start DATE;
  v_today DATE;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Você precisa estar logado';
  END IF;

  SELECT * INTO v_reward
  FROM rewards
  WHERE id = p_reward_id AND is_active = true
  FOR UPDATE;

  IF v_reward.id IS NULL THEN
    RAISE EXCEPTION 'Recompensa não encontrada';
  END IF;

  SELECT * INTO v_member
  FROM space_members
  WHERE space_id = v_reward.space_id AND user_id = v_user_id
  FOR UPDATE;

  IF v_member.id IS NULL THEN
    RAISE EXCEPTION 'Você não faz parte deste espaço';
  END IF;

  IF v_reward.reward_scope = 'pessoal' THEN
    IF v_member.personal_points < v_reward.cost THEN
      RAISE EXCEPTION 'Pontos pessoais insuficientes';
    END IF;
  ELSIF v_member.points < v_reward.cost THEN
    RAISE EXCEPTION 'Pontos da família insuficientes';
  END IF;

  IF v_reward.max_redemptions IS NOT NULL THEN
    SELECT COUNT(*) INTO v_total
    FROM redemptions
    WHERE reward_id = v_reward.id;

    IF v_total >= v_reward.max_redemptions THEN
      RAISE EXCEPTION 'Essa recompensa já esgotou';
    END IF;
  END IF;

  IF v_reward.limit_period IN ('semana', 'mes') THEN
    v_today := (NOW() AT TIME ZONE 'America/Sao_Paulo')::date;

    IF v_reward.limit_period = 'semana' THEN
      v_period_start := v_today - EXTRACT(DOW FROM v_today)::int;
    ELSE
      v_period_start := date_trunc('month', v_today)::date;
    END IF;

    SELECT COUNT(*) INTO v_period_count
    FROM redemptions
    WHERE reward_id = v_reward.id
      AND redeemed_by = v_user_id
      AND (redeemed_at AT TIME ZONE 'America/Sao_Paulo')::date >= v_period_start;

    IF v_period_count >= COALESCE(v_reward.period_limit, 1) THEN
      IF v_reward.limit_period = 'semana' THEN
        RAISE EXCEPTION 'Você já usou o limite desta semana';
      ELSE
        RAISE EXCEPTION 'Você já usou o limite deste mês';
      END IF;
    END IF;
  END IF;

  IF v_reward.reward_scope = 'pessoal' THEN
    UPDATE space_members
    SET personal_points = personal_points - v_reward.cost
    WHERE id = v_member.id;
  ELSE
    UPDATE space_members
    SET points = points - v_reward.cost
    WHERE id = v_member.id;
  END IF;

  INSERT INTO redemptions (reward_id, space_id, redeemed_by, cost)
  VALUES (p_reward_id, v_reward.space_id, v_user_id, v_reward.cost)
  RETURNING id INTO v_redemption_id;

  INSERT INTO activity (space_id, user_id, activity_type, reward_id)
  VALUES (v_reward.space_id, v_user_id, 'reward_redeemed', p_reward_id);

  RETURN v_redemption_id;
END;
$$;

REVOKE ALL ON FUNCTION redeem_reward(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION redeem_reward(UUID) TO authenticated;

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
        space_id, title, description, type, assigned_to, anyone_can_complete,
        due_date, recurrence, recurrence_interval, priority, custom_points,
        reminder_time, reminder_enabled, created_by, parent_task_id
      ) VALUES (
        v_task.space_id, v_task.title, v_task.description, v_task.type, v_task.assigned_to, v_task.anyone_can_complete,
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
  FOR v_series IN
    SELECT
      COALESCE(parent_task_id, id) as root_id,
      recurrence
    FROM tasks
    WHERE recurrence IN ('diaria', 'semanal')
    GROUP BY COALESCE(parent_task_id, id), recurrence
  LOOP
    SELECT * INTO v_original_task
    FROM tasks
    WHERE id = v_series.root_id;

    IF v_original_task.due_date IS NULL THEN
      CONTINUE;
    END IF;

    SELECT COALESCE(MAX(due_date), v_original_task.due_date)
    INTO v_latest_due
    FROM tasks
    WHERE (id = v_series.root_id OR parent_task_id = v_series.root_id);

    IF v_series.recurrence = 'diaria' THEN
      v_next_due := v_latest_due + INTERVAL '1 day';
    ELSIF v_series.recurrence = 'semanal' THEN
      v_next_due := v_latest_due + INTERVAL '7 days';
    END IF;

    IF v_latest_due <= NOW() + INTERVAL '1 day' AND v_next_due <= NOW() + INTERVAL '1 day' THEN
      IF NOT EXISTS (
        SELECT 1 FROM tasks
        WHERE (id = v_series.root_id OR parent_task_id = v_series.root_id)
          AND due_date >= v_next_due
          AND due_date < v_next_due + INTERVAL '1 day'
      ) THEN
        INSERT INTO tasks (
          space_id, title, description, type, assigned_to, anyone_can_complete,
          due_date, recurrence, priority, reminder_time, reminder_enabled,
          created_by, parent_task_id, custom_points
        ) VALUES (
          v_original_task.space_id, v_original_task.title, v_original_task.description, v_original_task.type,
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
