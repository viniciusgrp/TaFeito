-- Local reminders stay on the device. This migration is only the remote half:
-- a token the signed-in user can edit, and a queue the client cannot read.
-- enqueue_ranking_overtake fills that queue when someone passes a family
-- member in the weekly score (the same Sunday-in-São-Paulo window and the
-- same exclusion of type 'pessoal' as the Família screen).
-- The Edge Function supabase/functions/notify-overtake drains the queue.
-- Nothing here is applied to the hosted project by this change.

CREATE TABLE IF NOT EXISTS push_tokens (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  expo_token TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('android', 'ios')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, expo_token)
);

CREATE INDEX IF NOT EXISTS idx_push_tokens_user ON push_tokens(user_id);

CREATE TABLE IF NOT EXISTS push_outbox (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  space_id UUID NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  recipient_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  actor_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind = 'overtake'),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  source_completion_id UUID NOT NULL REFERENCES task_completions(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at TIMESTAMPTZ,
  claimed_at TIMESTAMPTZ,
  last_error TEXT,
  UNIQUE (recipient_id, kind, source_completion_id)
);

CREATE INDEX IF NOT EXISTS idx_push_outbox_unsent
  ON push_outbox(created_at)
  WHERE sent_at IS NULL;

ALTER TABLE push_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE push_outbox ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read own push tokens" ON push_tokens;
CREATE POLICY "Users read own push tokens"
  ON push_tokens FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Users insert own push tokens" ON push_tokens;
CREATE POLICY "Users insert own push tokens"
  ON push_tokens FOR INSERT
  TO authenticated
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Users update own push tokens" ON push_tokens;
CREATE POLICY "Users update own push tokens"
  ON push_tokens FOR UPDATE
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Users delete own push tokens" ON push_tokens;
CREATE POLICY "Users delete own push tokens"
  ON push_tokens FOR DELETE
  TO authenticated
  USING (user_id = auth.uid());

REVOKE ALL ON TABLE push_tokens FROM PUBLIC;
REVOKE ALL ON TABLE push_tokens FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE push_tokens TO authenticated;

REVOKE ALL ON TABLE push_outbox FROM PUBLIC;
REVOKE ALL ON TABLE push_outbox FROM anon;
REVOKE ALL ON TABLE push_outbox FROM authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT ALL ON TABLE push_tokens TO service_role;
    GRANT ALL ON TABLE push_outbox TO service_role;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION enqueue_ranking_overtake()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_type TEXT;
  v_local_date DATE;
  v_week_start TIMESTAMPTZ;
  v_week_end TIMESTAMPTZ;
  v_new_score INTEGER;
  v_old_score INTEGER;
  v_actor_name TEXT;
  v_member RECORD;
BEGIN
  SELECT type INTO v_type FROM tasks WHERE id = NEW.task_id;
  IF v_type IS NULL OR v_type = 'pessoal' THEN
    RETURN NEW;
  END IF;

  -- Sunday 00:00 America/Sao_Paulo, matching lib/points.ts startOfWeekSaoPauloIso.
  -- date_trunc('week') is Monday and would not match the Família screen.
  v_local_date := (NEW.completed_at AT TIME ZONE 'America/Sao_Paulo')::date;
  v_week_start := (
    (v_local_date - EXTRACT(DOW FROM v_local_date)::INTEGER)::timestamp
    AT TIME ZONE 'America/Sao_Paulo'
  );
  v_week_end := v_week_start + INTERVAL '7 days';

  SELECT COALESCE(SUM(tc.points_awarded), 0)::INTEGER
  INTO v_new_score
  FROM task_completions tc
  JOIN tasks t ON t.id = tc.task_id
  WHERE tc.space_id = NEW.space_id
    AND tc.completed_by = NEW.completed_by
    AND t.type IS DISTINCT FROM 'pessoal'
    AND tc.completed_at >= v_week_start
    AND tc.completed_at < v_week_end;

  v_old_score := v_new_score - NEW.points_awarded;
  IF v_old_score < 0 THEN
    v_old_score := 0;
  END IF;

  SELECT COALESCE(NULLIF(split_part(btrim(full_name), ' ', 1), ''), 'Alguém')
  INTO v_actor_name
  FROM profiles
  WHERE id = NEW.completed_by;

  IF v_actor_name IS NULL THEN
    v_actor_name := 'Alguém';
  END IF;

  -- Pass means you were behind or tied and are now strictly ahead.
  -- Someone still on zero has not been passed: the first points of the week
  -- would otherwise ping the whole family.
  FOR v_member IN
    SELECT
      sm.user_id,
      COALESCE((
        SELECT SUM(tc.points_awarded)::INTEGER
        FROM task_completions tc
        JOIN tasks t ON t.id = tc.task_id
        WHERE tc.space_id = NEW.space_id
          AND tc.completed_by = sm.user_id
          AND t.type IS DISTINCT FROM 'pessoal'
          AND tc.completed_at >= v_week_start
          AND tc.completed_at < v_week_end
      ), 0) AS score,
      p.reminder_tone
    FROM space_members sm
    JOIN profiles p ON p.id = sm.user_id
    WHERE sm.space_id = NEW.space_id
      AND sm.user_id <> NEW.completed_by
  LOOP
    IF v_member.score > 0
       AND v_old_score <= v_member.score
       AND v_new_score > v_member.score THEN
      INSERT INTO push_outbox (
        space_id, recipient_id, actor_id, kind, title, body, source_completion_id
      ) VALUES (
        NEW.space_id,
        v_member.user_id,
        NEW.completed_by,
        'overtake',
        'Ranking da semana',
        CASE
          WHEN v_member.reminder_tone = 'firme' THEN
            v_actor_name || ' passou você no ranking. Hora de recuperar.'
          ELSE
            v_actor_name || ' passou você no ranking da semana.'
        END,
        NEW.id
      )
      ON CONFLICT (recipient_id, kind, source_completion_id) DO NOTHING;
    END IF;
  END LOOP;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION enqueue_ranking_overtake() FROM PUBLIC;
REVOKE ALL ON FUNCTION enqueue_ranking_overtake() FROM anon;
REVOKE ALL ON FUNCTION enqueue_ranking_overtake() FROM authenticated;

-- Claims a batch so two deliveries (the app and the webhook) cannot both send it.
-- A claim older than two minutes can be taken again after a failed send.
CREATE OR REPLACE FUNCTION claim_push_outbox(p_limit INTEGER DEFAULT 50)
RETURNS TABLE (id UUID, recipient_id UUID, title TEXT, body TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 50 THEN
    p_limit := 50;
  END IF;

  RETURN QUERY
  WITH picked AS (
    SELECT q.id
    FROM push_outbox q
    WHERE q.sent_at IS NULL
      AND (q.claimed_at IS NULL OR q.claimed_at < NOW() - INTERVAL '2 minutes')
    ORDER BY q.created_at
    LIMIT p_limit
    FOR UPDATE SKIP LOCKED
  )
  UPDATE push_outbox o
  SET claimed_at = clock_timestamp()
  FROM picked
  WHERE o.id = picked.id
  RETURNING o.id, o.recipient_id, o.title, o.body;
END;
$$;

REVOKE ALL ON FUNCTION claim_push_outbox(INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION claim_push_outbox(INTEGER) FROM anon;
REVOKE ALL ON FUNCTION claim_push_outbox(INTEGER) FROM authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION claim_push_outbox(INTEGER) TO service_role;
  END IF;
END $$;

DROP TRIGGER IF EXISTS enqueue_ranking_overtake_after_insert ON task_completions;
CREATE TRIGGER enqueue_ranking_overtake_after_insert
  AFTER INSERT ON task_completions
  FOR EACH ROW
  EXECUTE FUNCTION enqueue_ranking_overtake();

NOTIFY pgrst, 'reload schema';
