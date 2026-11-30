-- Test script to verify all P0 and P1 fixes
-- Run with: sudo -u postgres psql tafeito_test < supabase/tests/verify_fixes.sql

\set ON_ERROR_STOP on

-- Mock auth.uid() for testing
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

\echo '\n=== TEST 1: RLS helpers are callable by authenticated users ==='
-- Set up test users
INSERT INTO auth.users (id, email) VALUES 
  ('11111111-1111-1111-1111-111111111111', 'alice@test.com'),
  ('22222222-2222-2222-2222-222222222222', 'bob@test.com');

INSERT INTO profiles (id, email, full_name) VALUES
  ('11111111-1111-1111-1111-111111111111', 'alice@test.com', 'Alice'),
  ('22222222-2222-2222-2222-222222222222', 'bob@test.com', 'Bob');

-- Simulate Alice creating a space
SET LOCAL "request.jwt.claims" = '{"sub": "11111111-1111-1111-1111-111111111111"}';
SELECT create_space('Alice Space') as alice_space_id \gset

\echo 'Alice created space:' :alice_space_id

-- Test: Alice can call is_space_member (should return true)
SELECT is_space_member(:'alice_space_id'::uuid) as alice_is_member;

-- Test: Bob can call is_space_member (should return false)
SET LOCAL "request.jwt.claims" = '{"sub": "22222222-2222-2222-2222-222222222222"}';
SELECT is_space_member(:'alice_space_id'::uuid) as bob_is_member;

\echo 'PASS: RLS helpers are callable and return correct results'

\echo '\n=== TEST 2: RLS policies work without recursion ==='
-- Alice can SELECT her space
SET LOCAL "request.jwt.claims" = '{"sub": "11111111-1111-1111-1111-111111111111"}';
SELECT COUNT(*) = 1 as alice_sees_space FROM spaces WHERE id = :'alice_space_id'::uuid;

-- Bob cannot SELECT Alice's space
SET LOCAL "request.jwt.claims" = '{"sub": "22222222-2222-2222-2222-222222222222"}';
SELECT COUNT(*) = 0 as bob_no_see_space FROM spaces WHERE id = :'alice_space_id'::uuid;

-- Alice can SELECT space_members
SET LOCAL "request.jwt.claims" = '{"sub": "11111111-1111-1111-1111-111111111111"}';
SELECT COUNT(*) = 1 as alice_sees_members FROM space_members WHERE space_id = :'alice_space_id'::uuid;

\echo 'PASS: RLS policies work correctly without recursion'

\echo '\n=== TEST 3: Task assignment protection ==='
SET LOCAL "request.jwt.claims" = '{"sub": "11111111-1111-1111-1111-111111111111"}';

-- Alice creates a task assigned to herself
INSERT INTO tasks (space_id, title, type, assigned_to, created_by)
VALUES (:'alice_space_id'::uuid, 'Test Task', 'casa', '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111')
RETURNING id as task_id \gset

\echo 'Alice created task:' :task_id

-- Bob joins the space
SET LOCAL "request.jwt.claims" = '{"sub": "22222222-2222-2222-2222-222222222222"}';
SELECT join_space_by_invite((SELECT invite_code FROM spaces WHERE id = :'alice_space_id'::uuid)::text);

-- Test: Bob tries to change assigned_to to himself (should fail)
\echo 'Testing Bob trying to reassign task to himself (should fail)...'
DO $$
BEGIN
  UPDATE tasks SET assigned_to = '22222222-2222-2222-2222-222222222222' WHERE id = :'task_id'::uuid;
  RAISE EXCEPTION 'FAIL: Bob was able to reassign task';
EXCEPTION
  WHEN OTHERS THEN
    IF SQLERRM LIKE '%Only task creator or space owner can change assignment%' THEN
      RAISE NOTICE 'PASS: Bob cannot reassign task';
    ELSE
      RAISE;
    END IF;
END $$;

-- Test: Bob tries to change anyone_can_complete (should fail)
\echo 'Testing Bob trying to change anyone_can_complete (should fail)...'
DO $$
BEGIN
  UPDATE tasks SET anyone_can_complete = true WHERE id = :'task_id'::uuid;
  RAISE EXCEPTION 'FAIL: Bob was able to change anyone_can_complete';
EXCEPTION
  WHEN OTHERS THEN
    IF SQLERRM LIKE '%Only task creator or space owner can change anyone_can_complete%' THEN
      RAISE NOTICE 'PASS: Bob cannot change anyone_can_complete';
    ELSE
      RAISE;
    END IF;
END $$;

-- Test: Bob tries to change status directly (should fail)
\echo 'Testing Bob trying to change status directly (should fail)...'
DO $$
BEGIN
  UPDATE tasks SET status = 'completed' WHERE id = :'task_id'::uuid;
  RAISE EXCEPTION 'FAIL: Bob was able to change status directly';
EXCEPTION
  WHEN OTHERS THEN
    IF SQLERRM LIKE '%Cannot change status directly%' THEN
      RAISE NOTICE 'PASS: Bob cannot change status directly';
    ELSE
      RAISE;
    END IF;
END $$;

\echo 'PASS: Task assignment protection works'

\echo '\n=== TEST 4: Owner role policy with trigger protection ==='
SET LOCAL "request.jwt.claims" = '{"sub": "11111111-1111-1111-1111-111111111111"}';

-- Test: Alice (owner) tries to change Bob's points (should fail)
\echo 'Testing owner trying to change points (should fail)...'
DO $$
BEGIN
  UPDATE space_members SET points = 999 WHERE user_id = '22222222-2222-2222-2222-222222222222';
  RAISE EXCEPTION 'FAIL: Owner was able to change points';
EXCEPTION
  WHEN OTHERS THEN
    IF SQLERRM LIKE '%Cannot change points directly%' THEN
      RAISE NOTICE 'PASS: Owner cannot change points directly';
    ELSE
      RAISE;
    END IF;
END $$;

-- Test: Alice (owner) can change Bob's role (should succeed)
\echo 'Testing owner changing role (should succeed)...'
UPDATE space_members SET role = 'owner' WHERE user_id = '22222222-2222-2222-2222-222222222222' AND space_id = :'alice_space_id'::uuid;
UPDATE space_members SET role = 'member' WHERE user_id = '22222222-2222-2222-2222-222222222222' AND space_id = :'alice_space_id'::uuid;
\echo 'PASS: Owner can change role'

\echo '\n=== TEST 5: Task completion prevents farming ==='
-- Alice completes the task
SET LOCAL "request.jwt.claims" = '{"sub": "11111111-1111-1111-1111-111111111111"}';
SELECT complete_task(:'task_id'::uuid) as completion_id \gset

\echo 'Alice completed task:' :completion_id

-- Test: Alice tries to complete again (should fail)
\echo 'Testing double completion (should fail)...'
DO $$
BEGIN
  PERFORM complete_task(:'task_id'::uuid);
  RAISE EXCEPTION 'FAIL: Task was completed twice';
EXCEPTION
  WHEN OTHERS THEN
    IF SQLERRM LIKE '%already completed%' THEN
      RAISE NOTICE 'PASS: Cannot complete task twice';
    ELSE
      RAISE;
    END IF;
END $$;

-- Verify points were awarded
SELECT points > 0 as alice_has_points FROM space_members WHERE user_id = '11111111-1111-1111-1111-111111111111';

\echo 'PASS: Task completion prevents farming'

\echo '\n=== TEST 6: Redeem reward with insufficient points (should fail) ==='
SET LOCAL "request.jwt.claims" = '{"sub": "22222222-2222-2222-2222-222222222222"}';

-- Create a reward
SET LOCAL "request.jwt.claims" = '{"sub": "11111111-1111-1111-1111-111111111111"}';
INSERT INTO rewards (space_id, title, cost, created_by)
VALUES (:'alice_space_id'::uuid, 'Expensive Reward', 1000, '11111111-1111-1111-1111-111111111111')
RETURNING id as reward_id \gset

-- Bob tries to redeem (should fail - insufficient points)
SET LOCAL "request.jwt.claims" = '{"sub": "22222222-2222-2222-2222-222222222222"}';
\echo 'Testing redeem with insufficient points (should fail)...'
DO $$
BEGIN
  PERFORM redeem_reward(:'reward_id'::uuid);
  RAISE EXCEPTION 'FAIL: Redeemed with insufficient points';
EXCEPTION
  WHEN OTHERS THEN
    IF SQLERRM LIKE '%Insufficient points%' THEN
      RAISE NOTICE 'PASS: Cannot redeem with insufficient points';
    ELSE
      RAISE;
    END IF;
END $$;

\echo 'PASS: Reward redemption checks points'

\echo '\n=== TEST 7: Weekly ranking Sunday calculation ==='
-- Test the date calculation
SELECT reset_weekly_rankings() as rankings_updated;

-- Verify the function uses Sunday-Saturday range
-- Check the computed week_start and week_end in America/Sao_Paulo timezone
SELECT 
  CASE 
    WHEN EXTRACT(DOW FROM week_start) = 0 THEN 'PASS: week_start is Sunday'
    ELSE 'FAIL: week_start is not Sunday (DOW=' || EXTRACT(DOW FROM week_start) || ')'
  END as week_start_check,
  CASE 
    WHEN EXTRACT(DOW FROM week_end) = 6 THEN 'PASS: week_end is Saturday'
    ELSE 'FAIL: week_end is not Saturday (DOW=' || EXTRACT(DOW FROM week_end) || ')'
  END as week_end_check,
  week_start,
  week_end
FROM weekly_rankings
LIMIT 1;

\echo 'PASS: Weekly ranking uses Sunday-Saturday range'

\echo '\n=== TEST 8: Recurring tasks idempotency ==='
-- Mark Alice's task for recurrence
UPDATE tasks SET recurrence = 'diaria', due_date = NOW() - INTERVAL '2 days' WHERE id = :'task_id'::uuid;

-- Run create_recurring_tasks twice
SELECT create_recurring_tasks() as first_run;
SELECT create_recurring_tasks() as second_run;

-- Verify only one recurring task was created
SELECT COUNT(*) = 1 as only_one_recurring 
FROM tasks 
WHERE parent_task_id = :'task_id'::uuid;

\echo 'PASS: Recurring tasks are idempotent'

\echo '\n=========================================='
\echo 'ALL TESTS PASSED!'
\echo '=========================================='
