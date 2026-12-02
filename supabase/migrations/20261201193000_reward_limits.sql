ALTER TABLE rewards
  ADD COLUMN IF NOT EXISTS max_redemptions INTEGER,
  ADD COLUMN IF NOT EXISTS period_limit INTEGER,
  ADD COLUMN IF NOT EXISTS limit_period TEXT NOT NULL DEFAULT 'nenhum';

ALTER TABLE rewards DROP CONSTRAINT IF EXISTS rewards_max_redemptions_check;
ALTER TABLE rewards ADD CONSTRAINT rewards_max_redemptions_check
  CHECK (max_redemptions IS NULL OR max_redemptions > 0);

ALTER TABLE rewards DROP CONSTRAINT IF EXISTS rewards_period_limit_check;
ALTER TABLE rewards ADD CONSTRAINT rewards_period_limit_check
  CHECK (period_limit IS NULL OR period_limit > 0);

ALTER TABLE rewards DROP CONSTRAINT IF EXISTS rewards_limit_period_check;
ALTER TABLE rewards ADD CONSTRAINT rewards_limit_period_check
  CHECK (limit_period IN ('nenhum', 'semana', 'mes'));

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
    RAISE EXCEPTION 'Not authenticated';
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

  IF v_member.points < v_reward.cost THEN
    RAISE EXCEPTION 'Pontos insuficientes';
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

  UPDATE space_members
  SET points = points - v_reward.cost
  WHERE id = v_member.id;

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
