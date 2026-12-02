-- Enable necessary extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- =============================================================================
-- TABLES
-- =============================================================================

-- Profiles table (extends auth.users)
CREATE TABLE profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  full_name TEXT,
  avatar_color TEXT NOT NULL DEFAULT '#FDE68A',
  reminder_tone TEXT NOT NULL DEFAULT 'leve' CHECK (reminder_tone IN ('leve', 'firme')),
  reminder_enabled BOOLEAN NOT NULL DEFAULT true,
  nudge_when_late BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Spaces table (family/personal spaces)
CREATE TABLE spaces (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL,
  invite_code TEXT UNIQUE NOT NULL DEFAULT encode(gen_random_bytes(6), 'hex'),
  owner_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Space members (many-to-many)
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

CREATE INDEX idx_space_members_space ON space_members(space_id);
CREATE INDEX idx_space_members_user ON space_members(user_id);

-- Invites (optional tracking table)
CREATE TABLE invites (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  space_id UUID NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  code TEXT NOT NULL UNIQUE,
  created_by UUID NOT NULL REFERENCES profiles(id),
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Tasks table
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

CREATE INDEX idx_tasks_space ON tasks(space_id);
CREATE INDEX idx_tasks_status ON tasks(status);
CREATE INDEX idx_tasks_due_date ON tasks(due_date);
CREATE INDEX idx_tasks_assigned_to ON tasks(assigned_to);
CREATE INDEX idx_tasks_parent ON tasks(parent_task_id);

-- Task completions (history with photos)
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

CREATE INDEX idx_task_completions_task ON task_completions(task_id);
CREATE INDEX idx_task_completions_space ON task_completions(space_id);
CREATE INDEX idx_task_completions_user ON task_completions(completed_by);
CREATE INDEX idx_task_completions_completed_at ON task_completions(completed_at);

-- Activity feed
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

CREATE INDEX idx_activity_space ON activity(space_id, created_at DESC);

-- Rewards shop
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

CREATE INDEX idx_rewards_space ON rewards(space_id);

-- Redemptions
CREATE TABLE redemptions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  reward_id UUID NOT NULL REFERENCES rewards(id) ON DELETE CASCADE,
  space_id UUID NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  redeemed_by UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  cost INTEGER NOT NULL,
  redeemed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_redemptions_space ON redemptions(space_id);
CREATE INDEX idx_redemptions_user ON redemptions(redeemed_by);

-- Weekly rankings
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

CREATE INDEX idx_weekly_rankings_space_week ON weekly_rankings(space_id, week_start DESC);

-- =============================================================================
-- SECURITY DEFINER HELPER FUNCTIONS (to avoid RLS recursion)
-- Fixed: now callable by authenticated, cannot enumerate other users
-- =============================================================================

-- Helper to check if current user is member of a space
CREATE OR REPLACE FUNCTION is_space_member(p_space_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM space_members
    WHERE user_id = auth.uid() AND space_id = p_space_id
  );
$$;

-- Grant to authenticated so policies can use it
REVOKE EXECUTE ON FUNCTION is_space_member FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION is_space_member FROM anon;
GRANT EXECUTE ON FUNCTION is_space_member TO authenticated;

-- Helper to get current user's space IDs
CREATE OR REPLACE FUNCTION get_user_space_ids()
RETURNS TABLE(space_id UUID)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT space_id FROM space_members WHERE user_id = auth.uid();
$$;

-- Grant to authenticated so policies can use it
REVOKE EXECUTE ON FUNCTION get_user_space_ids FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION get_user_space_ids FROM anon;
GRANT EXECUTE ON FUNCTION get_user_space_ids TO authenticated;

-- =============================================================================
-- SECURE PUBLIC API FUNCTIONS
-- =============================================================================

-- Create a space and add creator as owner (atomic, enforced in DB)
CREATE OR REPLACE FUNCTION create_space(p_name TEXT)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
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

  -- Create the space
  INSERT INTO spaces (name, owner_id)
  VALUES (trim(p_name), v_user_id)
  RETURNING id INTO v_space_id;

  -- Add creator as owner member
  INSERT INTO space_members (space_id, user_id, role)
  VALUES (v_space_id, v_user_id, 'owner');

  RETURN v_space_id;
END;
$$;

GRANT EXECUTE ON FUNCTION create_space TO authenticated;

-- Join a space via invite code (secure, validates code)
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
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- Look up space by invite code
  SELECT id INTO v_space_id
  FROM spaces
  WHERE invite_code = UPPER(trim(p_invite_code));

  IF v_space_id IS NULL THEN
    RAISE EXCEPTION 'Invalid invite code';
  END IF;

  -- Check if already a member
  IF EXISTS (
    SELECT 1 FROM space_members
    WHERE space_id = v_space_id AND user_id = v_user_id
  ) THEN
    RAISE EXCEPTION 'Already a member of this space';
  END IF;

  -- Join the space
  INSERT INTO space_members (space_id, user_id, role)
  VALUES (v_space_id, v_user_id, 'member');

  INSERT INTO activity (space_id, user_id, activity_type)
  VALUES (v_space_id, v_user_id, 'member_joined');

  RETURN v_space_id;
END;
$$;

GRANT EXECUTE ON FUNCTION join_space_by_invite TO authenticated;

-- Complete a task (enforces authorization and prevents farming)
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
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- Get task with FOR UPDATE to prevent race conditions
  SELECT * INTO v_task
  FROM tasks
  WHERE id = p_task_id
  FOR UPDATE;

  IF v_task.id IS NULL THEN
    RAISE EXCEPTION 'Task not found';
  END IF;

  IF v_task.status = 'completed' THEN
    RAISE EXCEPTION 'Task already completed';
  END IF;

  -- Check authorization
  IF NOT v_task.anyone_can_complete AND v_task.assigned_to IS DISTINCT FROM v_user_id THEN
    RAISE EXCEPTION 'You are not authorized to complete this task';
  END IF;

  -- Verify user is member of the space
  IF NOT is_space_member(v_task.space_id) THEN
    RAISE EXCEPTION 'You are not a member of this space';
  END IF;

  -- Calculate points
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

  -- Lock space_members row to prevent concurrent completion race (P1-5)
  PERFORM 1 FROM space_members
  WHERE user_id = v_user_id AND space_id = v_task.space_id
  FOR UPDATE;

  -- Mark task as completed (SECURITY DEFINER allows this)
  UPDATE tasks
  SET 
    status = 'completed',
    completed_at = NOW(),
    completed_by = v_user_id,
    updated_at = NOW()
  WHERE id = p_task_id;

  -- Create completion record
  INSERT INTO task_completions (task_id, space_id, completed_by, photo_path, points_awarded, was_on_time)
  VALUES (p_task_id, v_task.space_id, v_user_id, p_photo_path, v_points, v_was_on_time)
  RETURNING id INTO v_completion_id;

  -- Update points (SECURITY DEFINER allows this, trigger checks current_user)
  UPDATE space_members
  SET points = points + v_points
  WHERE user_id = v_user_id AND space_id = v_task.space_id;

  -- Update streak  
  PERFORM update_user_streak(v_task.space_id, (NOW() AT TIME ZONE 'America/Sao_Paulo')::date);

  -- Add activity
  INSERT INTO activity (space_id, user_id, activity_type, task_id)
  VALUES (v_task.space_id, v_user_id, 'task_completed', p_task_id);

  RETURN v_completion_id;
END;
$$;

GRANT EXECUTE ON FUNCTION complete_task TO authenticated;

-- Redeem a reward (atomic with row locking)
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
BEGIN
  v_user_id := auth.uid();
  
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- Get reward details
  SELECT * INTO v_reward
  FROM rewards
  WHERE id = p_reward_id AND is_active = true;

  IF v_reward.id IS NULL THEN
    RAISE EXCEPTION 'Reward not found or inactive';
  END IF;

  -- Get user's membership with row lock to prevent race conditions
  SELECT * INTO v_member
  FROM space_members
  WHERE space_id = v_reward.space_id AND user_id = v_user_id
  FOR UPDATE;

  IF v_member.id IS NULL THEN
    RAISE EXCEPTION 'Not a member of this space';
  END IF;

  -- Check if user has enough points
  IF v_member.points < v_reward.cost THEN
    RAISE EXCEPTION 'Insufficient points';
  END IF;

  -- Deduct points (SECURITY DEFINER allows this, trigger checks current_user)
  UPDATE space_members
  SET points = points - v_reward.cost
  WHERE id = v_member.id;

  -- Create redemption
  INSERT INTO redemptions (reward_id, space_id, redeemed_by, cost)
  VALUES (p_reward_id, v_reward.space_id, v_user_id, v_reward.cost)
  RETURNING id INTO v_redemption_id;

  INSERT INTO activity (space_id, user_id, activity_type, reward_id)
  VALUES (v_reward.space_id, v_user_id, 'reward_redeemed', p_reward_id);

  RETURN v_redemption_id;
END;
$$;

GRANT EXECUTE ON FUNCTION redeem_reward TO authenticated;

-- =============================================================================
-- INTERNAL FUNCTIONS (points/streaks management)
-- =============================================================================

-- Update user streak (internal, called by complete_task)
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
    -- Same day, don't change streak
    RETURN;
  ELSE
    v_current_streak := 1;
  END IF;

  -- SECURITY DEFINER allows this, trigger checks current_user
  UPDATE space_members
  SET 
    current_streak = v_current_streak,
    longest_streak = GREATEST(longest_streak, v_current_streak),
    last_completion_date = p_completion_date
  WHERE user_id = v_user_id AND space_id = p_space_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION update_user_streak FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION update_user_streak FROM anon;
REVOKE EXECUTE ON FUNCTION update_user_streak FROM authenticated;

-- =============================================================================
-- CRON FUNCTIONS (not callable by clients)
-- =============================================================================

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
          created_by, parent_task_id
        ) VALUES (
          v_original_task.space_id, v_original_task.title, v_original_task.type, 
          v_original_task.assigned_to, v_original_task.anyone_can_complete,
          v_next_due, v_original_task.recurrence, v_original_task.priority, 
          v_original_task.reminder_time, v_original_task.reminder_enabled,
          v_original_task.created_by, v_series.root_id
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

-- =============================================================================
-- TRIGGERS
-- =============================================================================

-- Auto-create profile on signup
CREATE OR REPLACE FUNCTION create_profile_on_signup()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_avatar_colors TEXT[] := ARRAY['#FDE68A', '#FCA5A5', '#C7D2FE', '#FED7AA', '#D1FAE5', '#E9D5FF', '#FBCFE8'];
BEGIN
  INSERT INTO profiles (id, email, full_name, avatar_color)
  VALUES (
    NEW.id,
    NEW.email,
    NULLIF(trim(NEW.raw_user_meta_data->>'full_name'), ''),
    v_avatar_colors[1 + floor(random() * array_length(v_avatar_colors, 1))::int]
  );
  RETURN NEW;
END;
$$;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION create_profile_on_signup();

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

-- =============================================================================
-- ROW LEVEL SECURITY POLICIES
-- =============================================================================

ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE spaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE space_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE task_completions ENABLE ROW LEVEL SECURITY;
ALTER TABLE activity ENABLE ROW LEVEL SECURITY;
ALTER TABLE rewards ENABLE ROW LEVEL SECURITY;
ALTER TABLE redemptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE weekly_rankings ENABLE ROW LEVEL SECURITY;

-- Profiles policies
CREATE POLICY "Users can view profiles in their spaces"
  ON profiles FOR SELECT
  TO authenticated
  USING (
    id = auth.uid()
    OR id IN (
      SELECT sm.user_id
      FROM get_user_space_ids() gus
      JOIN space_members sm ON sm.space_id = gus.space_id
    )
  );

CREATE POLICY "Users can update own profile"
  ON profiles FOR UPDATE
  TO authenticated
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

-- Spaces policies
CREATE POLICY "Users can view spaces they're members of"
  ON spaces FOR SELECT
  TO authenticated
  USING (
    id IN (SELECT space_id FROM get_user_space_ids())
  );

CREATE POLICY "Users can create spaces via RPC only"
  ON spaces FOR INSERT
  TO authenticated
  WITH CHECK (false);

CREATE POLICY "Space owners can update their spaces"
  ON spaces FOR UPDATE
  TO authenticated
  USING (owner_id = auth.uid())
  WITH CHECK (owner_id = auth.uid());

-- Space members policies
CREATE POLICY "Users can view members of their spaces"
  ON space_members FOR SELECT
  TO authenticated
  USING (
    space_id IN (SELECT space_id FROM get_user_space_ids())
  );

CREATE POLICY "Users can join spaces via RPC only"
  ON space_members FOR INSERT
  TO authenticated
  WITH CHECK (false);

CREATE POLICY "Space owners can change member roles only"
  ON space_members FOR UPDATE
  TO authenticated
  USING (
    space_id IN (SELECT id FROM spaces WHERE owner_id = auth.uid())
  )
  WITH CHECK (
    -- Owner can only change role; trigger also enforces immutables
    space_id IN (SELECT id FROM spaces WHERE owner_id = auth.uid())
    AND role IN ('owner', 'member')
  );

-- Invites policies
CREATE POLICY "Space members can view their space invites"
  ON invites FOR SELECT
  TO authenticated
  USING (
    space_id IN (SELECT space_id FROM get_user_space_ids())
    AND (expires_at IS NULL OR expires_at > NOW())
  );

CREATE POLICY "Space members can create invites"
  ON invites FOR INSERT
  TO authenticated
  WITH CHECK (
    space_id IN (SELECT space_id FROM get_user_space_ids())
    AND created_by = auth.uid()
  );

-- Tasks policies
CREATE POLICY "Users can view tasks in their spaces"
  ON tasks FOR SELECT
  TO authenticated
  USING (
    space_id IN (SELECT space_id FROM get_user_space_ids())
  );

CREATE POLICY "Users can create tasks in their spaces"
  ON tasks FOR INSERT
  TO authenticated
  WITH CHECK (
    space_id IN (SELECT space_id FROM get_user_space_ids())
    AND created_by = auth.uid()
    AND status = 'pending'
    AND completed_at IS NULL
    AND completed_by IS NULL
  );

CREATE POLICY "Users can update pending tasks"
  ON tasks FOR UPDATE
  TO authenticated
  USING (
    space_id IN (SELECT space_id FROM get_user_space_ids())
    AND status = 'pending'
  )
  WITH CHECK (
    space_id IN (SELECT space_id FROM get_user_space_ids())
    AND status = 'pending'
    AND completed_at IS NULL
    AND completed_by IS NULL
  );

CREATE POLICY "Users can delete their own tasks"
  ON tasks FOR DELETE
  TO authenticated
  USING (
    created_by = auth.uid()
    OR space_id IN (
      SELECT id FROM spaces WHERE owner_id = auth.uid()
    )
  );

-- Task completions policies
CREATE POLICY "Users can view completions in their spaces"
  ON task_completions FOR SELECT
  TO authenticated
  USING (
    space_id IN (SELECT space_id FROM get_user_space_ids())
  );

-- Activity policies
CREATE POLICY "Users can view activity in their spaces"
  ON activity FOR SELECT
  TO authenticated
  USING (
    space_id IN (SELECT space_id FROM get_user_space_ids())
  );

-- Rewards policies
CREATE POLICY "Users can view rewards in their spaces"
  ON rewards FOR SELECT
  TO authenticated
  USING (
    space_id IN (SELECT space_id FROM get_user_space_ids())
  );

CREATE POLICY "Users can create rewards in their spaces"
  ON rewards FOR INSERT
  TO authenticated
  WITH CHECK (
    space_id IN (SELECT space_id FROM get_user_space_ids())
    AND created_by = auth.uid()
  );

CREATE POLICY "Reward creator or space owner can update"
  ON rewards FOR UPDATE
  TO authenticated
  USING (
    space_id IN (SELECT space_id FROM get_user_space_ids())
    AND (
      created_by = auth.uid()
      OR space_id IN (SELECT id FROM spaces WHERE owner_id = auth.uid())
    )
  )
  WITH CHECK (
    space_id IN (SELECT space_id FROM get_user_space_ids())
    AND (
      created_by = auth.uid()
      OR space_id IN (SELECT id FROM spaces WHERE owner_id = auth.uid())
    )
  );

-- Redemptions policies
CREATE POLICY "Users can view redemptions in their spaces"
  ON redemptions FOR SELECT
  TO authenticated
  USING (
    space_id IN (SELECT space_id FROM get_user_space_ids())
  );

-- Weekly rankings policies
CREATE POLICY "Users can view rankings in their spaces"
  ON weekly_rankings FOR SELECT
  TO authenticated
  USING (
    space_id IN (SELECT space_id FROM get_user_space_ids())
  );

-- =============================================================================
-- STORAGE BUCKET AND POLICIES
-- =============================================================================

INSERT INTO storage.buckets (id, name, public)
VALUES ('task-photos', 'task-photos', false)
ON CONFLICT (id) DO NOTHING;

-- Storage policy: users can upload photos only for tasks in their spaces
-- Folder structure: {user_id}/{task_id}/{filename}
CREATE POLICY "Users can upload photos for tasks in their spaces"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'task-photos'
    AND auth.uid()::text = (storage.foldername(name))[1]
    AND EXISTS (
      SELECT 1 FROM tasks t
      WHERE t.id::text = (storage.foldername(name))[2]
        AND is_space_member(t.space_id)
    )
  );

CREATE POLICY "Users can view photos in their spaces"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'task-photos'
    AND EXISTS (
      SELECT 1 FROM task_completions tc
      WHERE tc.photo_path = name
        AND is_space_member(tc.space_id)
    )
  );

CREATE POLICY "Users can delete their own photos"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'task-photos'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );
