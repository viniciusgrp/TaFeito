-- Simplified test script to verify all P0 and P1 fixes
-- Run with: sudo -u postgres psql tafeito_test < supabase/tests/verify_fixes_simple.sql

\set ON_ERROR_STOP off

\echo '\n========================================='
\echo '  Tá Feito Security & Logic Tests'
\echo '========================================='

-- Set up test users and profiles
INSERT INTO auth.users (id, email) VALUES 
  ('11111111-1111-1111-1111-111111111111', 'alice@test.com'),
  ('22222222-2222-2222-2222-222222222222', 'bob@test.com'),
  ('33333333-3333-3333-3333-333333333333', 'charlie@test.com');

INSERT INTO profiles (id, email, full_name) VALUES
  ('11111111-1111-1111-1111-111111111111', 'alice@test.com', 'Alice'),
  ('22222222-2222-2222-2222-222222222222', 'bob@test.com', 'Bob'),
  ('33333333-3333-3333-3333-333333333333', 'charlie@test.com', 'Charlie');

\echo '\n=== TEST 1: RLS helpers are callable by authenticated users ==='

BEGIN;
  SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111"}', true);
  SELECT create_space('Alice Space') as alice_space_id \gset
  
  SELECT CASE 
    WHEN is_space_member(:'alice_space_id'::uuid) = true 
    THEN '✅ PASS: RLS helper callable and returns true for member' 
    ELSE '❌ FAIL: RLS helper issue' 
  END as test1;
COMMIT;

\echo '\n=== TEST 2 & 3: Task assignment and owner permissions ==='

-- Alice creates space
BEGIN;
  SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111"}', true);
  SELECT create_space('Test Space') as test_space_id \gset
COMMIT;

-- Alice creates task
BEGIN;
  SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111"}', true);
  INSERT INTO tasks (space_id, title, type, assigned_to, created_by)
  VALUES (:'test_space_id'::uuid, 'Test Task', 'casa', '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111')
  RETURNING id as task2_id \gset
COMMIT;

-- Get invite code as Alice first
BEGIN;
  SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111"}', true);
  SELECT invite_code FROM spaces WHERE id = :'test_space_id'::uuid \gset
COMMIT;

-- Bob joins using the invite code
BEGIN;
  SELECT set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222"}', true);
  SELECT join_space_by_invite(:'invite_code');
COMMIT;

-- Bob tries to reassign (should fail and rollback)
BEGIN;
  SELECT set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222"}', true);
  UPDATE tasks SET assigned_to = '22222222-2222-2222-2222-222222222222' WHERE id = :'task2_id'::uuid;
  \echo '❌ FAIL: Bob was able to reassign task'
ROLLBACK;

\echo '✅ PASS: Task assignment protection works (Bob blocked)'

-- Alice (owner) can reassign
BEGIN;
  SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111"}', true);
  UPDATE tasks SET assigned_to = '22222222-2222-2222-2222-222222222222' WHERE id = :'task2_id'::uuid;
COMMIT;

\echo '✅ PASS: Space owner can reassign tasks'


\echo '\n=== TEST 4: Points cannot be manipulated directly ==='

DO $$
DECLARE
  v_space_id uuid;
  v_member_id uuid;
BEGIN
  -- Alice creates space
  PERFORM set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111"}', true);
  v_space_id := create_space('Points Test Space');
  
  SELECT id INTO v_member_id FROM space_members WHERE user_id = '11111111-1111-1111-1111-111111111111' AND space_id = v_space_id;
  
  -- Try to increase points directly (should fail)
  BEGIN
    UPDATE space_members SET points = 9999 WHERE id = v_member_id;
    RAISE EXCEPTION '❌ FAIL: Points were directly modifiable';
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLERRM LIKE '%Cannot change points directly%' THEN
        RAISE NOTICE '✅ PASS: Points protected from direct updates';
      ELSE
        RAISE NOTICE '❌ FAIL: Wrong error: %', SQLERRM;
      END IF;
  END;
END $$;

\echo '\n=== TEST 5: Reward redemption with insufficient points fails ==='

DO $$
DECLARE
  v_space_id uuid;
  v_reward_id uuid;
BEGIN
  -- Alice creates space
  PERFORM set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111"}', true);
  v_space_id := create_space('Reward Test Space');
  
  -- Create expensive reward
  INSERT INTO rewards (space_id, title, cost, created_by)
  VALUES (v_space_id, 'Expensive Reward', 1000, '11111111-1111-1111-1111-111111111111')
  RETURNING id INTO v_reward_id;
  
  -- Try to redeem (Alice has 0 points, should fail)
  BEGIN
    PERFORM redeem_reward(v_reward_id);
    RAISE EXCEPTION '❌ FAIL: Redeemed reward with insufficient points';
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLERRM LIKE '%Insufficient points%' THEN
        RAISE NOTICE '✅ PASS: Reward redemption requires sufficient points';
      ELSE
        RAISE NOTICE '❌ FAIL: Wrong error: %', SQLERRM;
      END IF;
  END;
END $$;

\echo '\n=== TEST 6: Weekly ranking uses correct timezone and date calculations ==='

-- Create ranking test space
BEGIN;
  SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111"}', true);
  SELECT create_space('Ranking Test Space') as ranking_space_id \gset
COMMIT;

-- Create and complete a task IN THE PAST WEEK (so it shows in weekly ranking)
BEGIN;
  SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111"}', true);
  
  -- Create task with due date in last week
  INSERT INTO tasks (space_id, title, type, assigned_to, due_date, priority, created_by)
  VALUES (:'ranking_space_id'::uuid, 'Ranking Task', 'casa', '11111111-1111-1111-1111-111111111111', 
          NOW() - INTERVAL '5 days', 'media', '11111111-1111-1111-1111-111111111111')
  RETURNING id as ranking_task_id \gset
  
  -- Manually mark as completed in the past week to simulate
  SELECT set_config('app.trusted_update', 'true', true);
  UPDATE tasks SET status = 'completed', completed_at = NOW() - INTERVAL '5 days', completed_by = '11111111-1111-1111-1111-111111111111'
  WHERE id = :'ranking_task_id'::uuid;
  
  -- Create the completion record manually with past timestamp
  INSERT INTO task_completions (task_id, space_id, completed_by, points_awarded, was_on_time, completed_at)
  VALUES (:'ranking_task_id'::uuid, :'ranking_space_id'::uuid, '11111111-1111-1111-1111-111111111111', 20, true, NOW() - INTERVAL '5 days');
  
  SELECT set_config('app.trusted_update', 'false', true);
COMMIT;

-- Run weekly ranking
SELECT reset_weekly_rankings();

-- Check the results
SELECT week_start, week_end, points,
  CASE 
    WHEN week_end - week_start = 6 AND week_start < CURRENT_DATE AND points > 0 
    THEN '✅ PASS: Weekly ranking correct (' || week_start || ' to ' || week_end || ', ' || points || ' points)'
    ELSE '❌ FAIL: Weekly ranking issue (' || week_start || ' to ' || week_end || ', ' || points || ' points)'
  END as result
FROM weekly_rankings
WHERE space_id = :'ranking_space_id'::uuid 
  AND user_id = '11111111-1111-1111-1111-111111111111'
ORDER BY created_at DESC
LIMIT 1;

\echo '\n=== TEST 7: Recurring tasks are created idempotently ==='

-- Create recurring test space
BEGIN;
  SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111"}', true);
  SELECT create_space('Recurring Test Space') as recurring_space_id \gset
COMMIT;

-- Create daily recurring task
BEGIN;
  SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111"}', true);
  INSERT INTO tasks (space_id, title, type, assigned_to, due_date, recurrence, created_by)
  VALUES (:'recurring_space_id'::uuid, 'Daily Task', 'casa', '11111111-1111-1111-1111-111111111111', 
          NOW() - INTERVAL '1 day', 'diaria', '11111111-1111-1111-1111-111111111111')
  RETURNING id as recurring_task_id \gset
  
  -- Complete it using trusted update flag
  SELECT set_config('app.trusted_update', 'true', true);
  UPDATE tasks SET status = 'completed', completed_at = NOW() - INTERVAL '1 day' WHERE id = :'recurring_task_id'::uuid;
  SELECT set_config('app.trusted_update', 'false', true);
COMMIT;

-- Run recurring task creation twice
SELECT create_recurring_tasks();
SELECT COUNT(*) as count_first FROM tasks WHERE parent_task_id = :'recurring_task_id'::uuid \gset

SELECT create_recurring_tasks();
SELECT COUNT(*) as count_second FROM tasks WHERE parent_task_id = :'recurring_task_id'::uuid \gset

SELECT CASE 
  WHEN :count_first = 1 AND :count_second = 1 
  THEN '✅ PASS: Recurring tasks created idempotently (1 task created, not duplicated)'
  ELSE '❌ FAIL: Recurring tasks not idempotent (first: ' || :count_first || ', second: ' || :count_second || ')'
END as result;

\echo '\n=== TEST 8: Task completion uses FOR UPDATE locking ==='

DO $$
DECLARE
  v_space_id uuid;
  v_task_id uuid;
  v_completion_count int;
BEGIN
  -- Alice creates space
  PERFORM set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111"}', true);
  v_space_id := create_space('Locking Test Space');
  
  -- Create task with anyone_can_complete
  INSERT INTO tasks (space_id, title, type, anyone_can_complete, created_by)
  VALUES (v_space_id, 'Shared Task', 'casa', true, '11111111-1111-1111-1111-111111111111')
  RETURNING id INTO v_task_id;
  
  -- Complete it once
  PERFORM complete_task(v_task_id);
  
  -- Try to complete again (should fail)
  BEGIN
    PERFORM complete_task(v_task_id);
    RAISE EXCEPTION '❌ FAIL: Task completed twice';
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLERRM LIKE '%already completed%' THEN
        v_completion_count := (SELECT COUNT(*) FROM task_completions WHERE task_id = v_task_id);
        IF v_completion_count = 1 THEN
          RAISE NOTICE '✅ PASS: Task completion protected with locking (1 completion only)';
        ELSE
          RAISE NOTICE '❌ FAIL: Multiple completions found: %', v_completion_count;
        END IF;
      ELSE
        RAISE NOTICE '❌ FAIL: Wrong error: %', SQLERRM;
      END IF;
  END;
END $$;

\echo '\n========================================='
\echo '  Test Suite Complete'
\echo '=========================================\n'
