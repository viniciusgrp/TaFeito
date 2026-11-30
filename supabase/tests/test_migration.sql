-- Minimal migration for testing core logic without full Supabase
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Auth schema mock
CREATE SCHEMA IF NOT EXISTS auth;
CREATE TABLE IF NOT EXISTS auth.users (
  id UUID PRIMARY KEY,
  email TEXT NOT NULL
);

CREATE OR REPLACE FUNCTION auth.uid()
RETURNS UUID
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('request.jwt.claims', true)::json->>'sub', '')::uuid;
$$;

-- Core tables
CREATE TABLE profiles (
  id UUID PRIMARY KEY,
  email TEXT NOT NULL,
  full_name TEXT,
  avatar_color TEXT NOT NULL DEFAULT '#FDE68A',
  reminder_tone TEXT NOT NULL DEFAULT 'leve' CHECK (reminder_tone IN ('leve', 'firme')),
  reminder_enabled BOOLEAN NOT NULL DEFAULT true,
  nudge_when_late BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE spaces (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL,
  invite_code TEXT UNIQUE NOT NULL DEFAULT encode(gen_random_bytes(6), 'hex'),
  owner_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE space_members (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  space_id UUID NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
  points INTEGER NOT NULL DEFAULT 0,
  current_streak INTEGER NOT NULL DEFAULT 0,
  longest_streak INTEGER NOT NULL DEFAULT 0,
  last_completion_date DATE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(space_id, user_id)
);

CREATE TABLE tasks (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  space_id UUID NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('casa', 'pessoal')),
  assigned_to UUID REFERENCES profiles(id) ON DELETE SET NULL,
  anyone_can_complete BOOLEAN NOT NULL DEFAULT false,
  due_date TIMESTAMPTZ,
  recurrence TEXT NOT NULL DEFAULT 'nao_repete' CHECK (recurrence IN ('nao_repete', 'diaria', 'semanal')),
  priority TEXT NOT NULL DEFAULT 'media' CHECK (priority IN ('baixa', 'media', 'alta')),
  reminder_time TIME,
  reminder_enabled BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'skipped')),
  completed_at TIMESTAMPTZ,
  completed_by UUID REFERENCES profiles(id),
  created_by UUID NOT NULL REFERENCES profiles(id),
  parent_task_id UUID REFERENCES tasks(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE task_completions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  space_id UUID NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  completed_by UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  photo_path TEXT,
  points_awarded INTEGER NOT NULL DEFAULT 0,
  was_on_time BOOLEAN NOT NULL DEFAULT false,
  completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE activity (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  space_id UUID NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  activity_type TEXT NOT NULL CHECK (activity_type IN ('task_completed', 'task_created', 'reward_redeemed', 'member_joined')),
  task_id UUID REFERENCES tasks(id) ON DELETE CASCADE,
  reward_id UUID,
  metadata JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE rewards (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  space_id UUID NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  cost INTEGER NOT NULL CHECK (cost > 0),
  created_by UUID NOT NULL REFERENCES profiles(id),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE redemptions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  reward_id UUID NOT NULL REFERENCES rewards(id) ON DELETE CASCADE,
  space_id UUID NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  redeemed_by UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  cost INTEGER NOT NULL,
  redeemed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE weekly_rankings (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  space_id UUID NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  week_start DATE NOT NULL,
  week_end DATE NOT NULL,
  points INTEGER NOT NULL DEFAULT 0,
  tasks_completed INTEGER NOT NULL DEFAULT 0,
  rank INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(space_id, user_id, week_start)
);

-- Helper functions (callable, bypass RLS)
CREATE OR REPLACE FUNCTION is_space_member(p_space_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM space_members
    WHERE user_id = auth.uid() AND space_id = p_space_id
  );
$$;

CREATE OR REPLACE FUNCTION get_user_space_ids()
RETURNS TABLE(space_id UUID)
LANGUAGE sql
STABLE
AS $$
  SELECT space_id FROM space_members WHERE user_id = auth.uid();
$$;

-- Public API functions
CREATE OR REPLACE FUNCTION create_space(p_name TEXT)
RETURNS UUID
LANGUAGE plpgsql
AS $$
DECLARE
  v_user_id UUID;
  v_space_id UUID;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF p_name IS NULL OR trim(p_name) = '' THEN
    RAISE EXCEPTION 'Space name is required';
  END IF;
  INSERT INTO spaces (name, owner_id)
  VALUES (trim(p_name), v_user_id)
  RETURNING id INTO v_space_id;
  INSERT INTO space_members (space_id, user_id, role)
  VALUES (v_space_id, v_user_id, 'owner');
  RETURN v_space_id;
END;
$$;

CREATE OR REPLACE FUNCTION join_space_by_invite(p_invite_code TEXT)
RETURNS UUID
LANGUAGE plpgsql
AS $$
DECLARE
  v_space_id UUID;
  v_user_id UUID;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  SELECT id INTO v_space_id
  FROM spaces
  WHERE invite_code = UPPER(trim(p_invite_code));
  IF v_space_id IS NULL THEN
    RAISE EXCEPTION 'Invalid invite code';
  END IF;
  IF EXISTS (
    SELECT 1 FROM space_members
    WHERE space_id = v_space_id AND user_id = v_user_id
  ) THEN
    RAISE EXCEPTION 'Already a member of this space';
  END IF;
  INSERT INTO space_members (space_id, user_id, role)
  VALUES (v_space_id, v_user_id, 'member');
  INSERT INTO activity (space_id, user_id, activity_type)
  VALUES (v_space_id, v_user_id, 'member_joined');
  RETURN v_space_id;
END;
$$;

CREATE OR REPLACE FUNCTION complete_task(p_task_id UUID, p_photo_path TEXT DEFAULT NULL)
RETURNS UUID
LANGUAGE plpgsql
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
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  SELECT * INTO v_task FROM tasks WHERE id = p_task_id FOR UPDATE;
  IF v_task.id IS NULL THEN
    RAISE EXCEPTION 'Task not found';
  END IF;
  IF v_task.status = 'completed' THEN
    RAISE EXCEPTION 'Task already completed';
  END IF;
  IF NOT v_task.anyone_can_complete AND v_task.assigned_to IS DISTINCT FROM v_user_id THEN
    RAISE EXCEPTION 'You are not authorized to complete this task';
  END IF;
  IF NOT is_space_member(v_task.space_id) THEN
    RAISE EXCEPTION 'You are not a member of this space';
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
  PERFORM set_config('app.trusted_update', 'true', true);
  UPDATE tasks
  SET status = 'completed', completed_at = NOW(), completed_by = v_user_id, updated_at = NOW()
  WHERE id = p_task_id;
  INSERT INTO task_completions (task_id, space_id, completed_by, photo_path, points_awarded, was_on_time)
  VALUES (p_task_id, v_task.space_id, v_user_id, p_photo_path, v_points, v_was_on_time)
  RETURNING id INTO v_completion_id;
  UPDATE space_members
  SET points = points + v_points
  WHERE user_id = v_user_id AND space_id = v_task.space_id;
  PERFORM set_config('app.trusted_update', 'false', true);
  RETURN v_completion_id;
END;
$$;

CREATE OR REPLACE FUNCTION redeem_reward(p_reward_id UUID)
RETURNS UUID
LANGUAGE plpgsql
AS $$
DECLARE
  v_user_id UUID;
  v_reward rewards;
  v_member space_members;
  v_redemption_id UUID;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  SELECT * INTO v_reward FROM rewards WHERE id = p_reward_id AND is_active = true;
  IF v_reward.id IS NULL THEN
    RAISE EXCEPTION 'Reward not found or inactive';
  END IF;
  PERFORM set_config('app.trusted_update', 'true', true);
  SELECT * INTO v_member FROM space_members
  WHERE space_id = v_reward.space_id AND user_id = v_user_id FOR UPDATE;
  IF v_member.id IS NULL THEN
    RAISE EXCEPTION 'Not a member of this space';
  END IF;
  IF v_member.points < v_reward.cost THEN
    RAISE EXCEPTION 'Insufficient points';
  END IF;
  UPDATE space_members SET points = points - v_reward.cost WHERE id = v_member.id;
  INSERT INTO redemptions (reward_id, space_id, redeemed_by, cost)
  VALUES (p_reward_id, v_reward.space_id, v_user_id, v_reward.cost)
  RETURNING id INTO v_redemption_id;
  PERFORM set_config('app.trusted_update', 'false', true);
  RETURN v_redemption_id;
END;
$$;

CREATE OR REPLACE FUNCTION reset_weekly_rankings()
RETURNS INTEGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_now_sao_paulo TIMESTAMPTZ;
  v_last_sunday DATE;
  v_last_saturday DATE;
  v_upserted_count INTEGER;
BEGIN
  v_now_sao_paulo := NOW() AT TIME ZONE 'America/Sao_Paulo';
  v_last_saturday := (DATE(v_now_sao_paulo) - EXTRACT(DOW FROM v_now_sao_paulo)::INTEGER - 1)::DATE;
  v_last_sunday := v_last_saturday - INTERVAL '6 days';
  WITH ranked_users AS (
    SELECT
      sm.space_id,
      sm.user_id,
      COALESCE(SUM(tc.points_awarded), 0) as total_points,
      COUNT(tc.id) as tasks_completed,
      ROW_NUMBER() OVER (PARTITION BY sm.space_id ORDER BY COALESCE(SUM(tc.points_awarded), 0) DESC) as rank
    FROM space_members sm
    LEFT JOIN task_completions tc ON tc.completed_by = sm.user_id AND tc.space_id = sm.space_id
      AND tc.completed_at AT TIME ZONE 'America/Sao_Paulo' >= v_last_sunday
      AND tc.completed_at AT TIME ZONE 'America/Sao_Paulo' < v_last_saturday + INTERVAL '1 day'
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

CREATE OR REPLACE FUNCTION create_recurring_tasks()
RETURNS INTEGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_created_count INTEGER := 0;
  v_task RECORD;
  v_new_due_date TIMESTAMPTZ;
BEGIN
  FOR v_task IN
    SELECT * FROM tasks
    WHERE recurrence IN ('diaria', 'semanal')
      AND status = 'completed'
      AND completed_at IS NOT NULL
  LOOP
    IF v_task.recurrence = 'diaria' THEN
      v_new_due_date := v_task.due_date + INTERVAL '1 day';
    ELSIF v_task.recurrence = 'semanal' THEN
      v_new_due_date := v_task.due_date + INTERVAL '7 days';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM tasks
      WHERE parent_task_id = v_task.id
        AND due_date >= v_new_due_date
        AND due_date < v_new_due_date + INTERVAL '1 day'
    ) AND v_new_due_date <= NOW() + INTERVAL '1 day' THEN
      INSERT INTO tasks (
        space_id, title, type, assigned_to, anyone_can_complete,
        due_date, recurrence, priority, reminder_time, reminder_enabled,
        created_by, parent_task_id
      ) VALUES (
        v_task.space_id, v_task.title, v_task.type, v_task.assigned_to, v_task.anyone_can_complete,
        v_new_due_date, v_task.recurrence, v_task.priority, v_task.reminder_time, v_task.reminder_enabled,
        v_task.created_by, v_task.id
      );
      v_created_count := v_created_count + 1;
    END IF;
  END LOOP;
  RETURN v_created_count;
END;
$$;

-- Triggers
CREATE OR REPLACE FUNCTION protect_space_members_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_trusted_text TEXT;
  v_trusted BOOLEAN;
BEGIN
  v_trusted_text := current_setting('app.trusted_update', true);
  v_trusted := COALESCE(v_trusted_text = 'true', false);
  IF NOT v_trusted THEN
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

CREATE OR REPLACE FUNCTION protect_task_assignment()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_trusted_text TEXT;
  v_trusted BOOLEAN;
  v_is_creator BOOLEAN;
  v_is_owner BOOLEAN;
BEGIN
  v_trusted_text := current_setting('app.trusted_update', true);
  v_trusted := COALESCE(v_trusted_text = 'true', false);
  IF v_trusted THEN
    RETURN NEW;
  END IF;
  v_is_creator := (OLD.created_by = auth.uid());
  v_is_owner := EXISTS (SELECT 1 FROM spaces WHERE id = OLD.space_id AND owner_id = auth.uid());
  IF NOT (v_is_creator OR v_is_owner) THEN
    IF NEW.assigned_to IS DISTINCT FROM OLD.assigned_to THEN
      RAISE EXCEPTION 'Only task creator or space owner can change assignment';
    END IF;
    IF NEW.anyone_can_complete IS DISTINCT FROM OLD.anyone_can_complete THEN
      RAISE EXCEPTION 'Only task creator or space owner can change anyone_can_complete';
    END IF;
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

CREATE TRIGGER protect_task_before_update
  BEFORE UPDATE ON tasks
  FOR EACH ROW
  WHEN (OLD.status = 'pending')
  EXECUTE FUNCTION protect_task_assignment();
