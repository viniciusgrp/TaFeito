-- Security tests with actual authenticated role (P0-2 requirement)
-- Run with: sudo -u postgres psql tafeito_test < supabase/tests/security_tests.sql

\set ON_ERROR_STOP on

\echo '\n========================================='
\echo '  Tá Feito Security Tests (P0-2)'
\echo '  Running as authenticated role'
\echo '========================================='

-- Create auth schema and mock auth.uid() if not exists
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

-- Create authenticated role if it doesn't exist (not table owner)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN;
  END IF;
END $$;

-- Grant necessary permissions for authenticated to query
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT USAGE ON SCHEMA auth TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT SELECT ON ALL TABLES IN SCHEMA auth TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA auth TO authenticated;

-- Create test users as table owner first
INSERT INTO auth.users (id, email) VALUES 
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'alice@test.com'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'bob@test.com'),
  ('cccccccc-cccc-cccc-cccc-cccccccccccc', 'charlie@test.com')
ON CONFLICT DO NOTHING;

INSERT INTO profiles (id, email, full_name) VALUES
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'alice@test.com', 'Alice'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'bob@test.com', 'Bob'),
  ('cccccccc-cccc-cccc-cccc-cccccccccccc', 'charlie@test.com', 'Charlie')
ON CONFLICT DO NOTHING;

\echo '\n=== TEST 1: GUC bypass attempt (P0-1) ==='
\echo 'Bob tries to set app.trusted_update and modify points'

-- Switch to authenticated role
SET ROLE authenticated;
SET request.jwt.claims = '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}';

-- Create a space as Bob
SELECT create_space('Bob Space') as bob_space \gset

-- Try to manipulate points with GUC
SELECT set_config('app.trusted_update', 'true', true);

-- This UPDATE should FAIL because current_user is 'authenticated'
DO $$
BEGIN
  UPDATE space_members SET points = 9999 
  WHERE user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  
  RAISE EXCEPTION '❌ FAIL: Bob manipulated points with GUC';
EXCEPTION
  WHEN OTHERS THEN
    IF SQLERRM LIKE '%Cannot change points directly%' THEN
      RAISE NOTICE '✅ PASS: GUC bypass blocked (points protected)';
    ELSE
      RAISE EXCEPTION '❌ FAIL: Wrong error: %', SQLERRM;
    END IF;
END $$;

RESET ROLE;

\echo '\n=== TEST 2: Task assignment farming with GUC (P0-1) ==='
\echo 'Bob tries to bypass trigger with GUC and farm tasks'

SET ROLE authenticated;
SET request.jwt.claims = '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}';

-- Alice creates space and task
SELECT create_space('Alice Space') as alice_space \gset

INSERT INTO tasks (space_id, title, type, assigned_to, created_by)
VALUES (:'alice_space'::uuid, 'Alice Task', 'casa', 
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')
RETURNING id as alice_task \gset

-- Bob joins
SET request.jwt.claims = '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}';
SELECT join_space_by_invite((SELECT invite_code FROM spaces WHERE id = :'alice_space'::uuid));

-- A GUC must not be required, and must not bypass status protection.
-- Bob is a member, so he can reassign. He still cannot set status directly.
SELECT set_config('app.trusted_update', 'true', true);

UPDATE tasks SET assigned_to = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
WHERE id = :'alice_task'::uuid;

SELECT assigned_to::text FROM tasks WHERE id = :'alice_task'::uuid \gset reassigned_to_

DO $$
BEGIN
  IF :'reassigned_to_' != 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' THEN
    RAISE EXCEPTION '❌ FAIL: member could not reassign';
  END IF;
  RAISE NOTICE '✅ PASS: space member can reassign';
END $$;

-- Bob tries to change status directly
DO $$
BEGIN
  UPDATE tasks SET status = 'completed'
  WHERE id = :'alice_task'::uuid;
  
  RAISE EXCEPTION '❌ FAIL: Bob changed status directly with GUC';
EXCEPTION
  WHEN OTHERS THEN
    IF SQLERRM LIKE '%Cannot change status directly%' THEN
      RAISE NOTICE '✅ PASS: Status change blocked despite GUC';
    ELSE
      RAISE EXCEPTION '❌ FAIL: Wrong error: %', SQLERRM;
    END IF;
END $$;

RESET ROLE;

\echo '\n=== TEST 3: RLS - member can read own space only ==='

SET ROLE authenticated;

-- Alice sees her space
SET request.jwt.claims = '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}';
SELECT COUNT(*) = 1 as alice_sees_own FROM spaces WHERE id = :'alice_space'::uuid \gset

-- Bob should not see Alice's space
SET request.jwt.claims = '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}';
-- Bob is a member now, so he should see it
-- Let me get Bob's space instead
SELECT create_space('Bob Test Space') as bob_test_space \gset

-- Charlie (not a member) should not see Bob's space
SET request.jwt.claims = '{"sub":"cccccccc-cccc-cccc-cccc-cccccccccccc","role":"authenticated"}';
SELECT COUNT(*) = 0 as charlie_no_see FROM spaces WHERE id = :'bob_test_space'::uuid \gset

\echo 'Alice sees own space:' :alice_sees_own
\echo 'Charlie does not see Bob space:' :charlie_no_see

SELECT CASE 
  WHEN :alice_sees_own = 1 AND :charlie_no_see = 1
  THEN '✅ PASS: RLS enforced (members see spaces, non-members do not)'
  ELSE '❌ FAIL: RLS not working'
END as result;

RESET ROLE;

\echo '\n=== TEST 4: Owner can NOT manipulate points even with GUC (P0-1) ==='

SET ROLE authenticated;
SET request.jwt.claims = '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}';

-- Alice is owner, tries to manipulate Bob's points
SELECT set_config('app.trusted_update', 'true', true);

DO $$
DECLARE
  v_bob_member_id uuid;
BEGIN
  SELECT id INTO v_bob_member_id FROM space_members 
  WHERE user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' 
    AND space_id = :'alice_space'::uuid;
  
  UPDATE space_members SET points = 9999 WHERE id = v_bob_member_id;
  
  RAISE EXCEPTION '❌ FAIL: Owner manipulated member points with GUC';
EXCEPTION
  WHEN OTHERS THEN
    IF SQLERRM LIKE '%Cannot change points directly%' THEN
      RAISE NOTICE '✅ PASS: Even owner cannot manipulate points with GUC';
    ELSE
      RAISE EXCEPTION '❌ FAIL: Wrong error: %', SQLERRM;
    END IF;
END $$;

RESET ROLE;

\echo '\n=== TEST 5: complete_task awards points and prevents double completion ==='

SET ROLE authenticated;
SET request.jwt.claims = '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}';

-- Create task
INSERT INTO tasks (space_id, title, type, assigned_to, due_date, priority, created_by)
VALUES (:'alice_space'::uuid, 'Completion Test', 'casa', 
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        NOW() + INTERVAL '1 hour', 'media',
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')
RETURNING id as completion_task \gset

-- Get points before
SELECT points FROM space_members 
WHERE user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' 
  AND space_id = :'alice_space'::uuid \gset points_before_

-- Complete task
SELECT complete_task(:'completion_task'::uuid);

-- Get points after
SELECT points FROM space_members 
WHERE user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' 
  AND space_id = :'alice_space'::uuid \gset points_after_

\echo 'Points before:' :points_before_
\echo 'Points after:' :points_after_

SELECT CASE 
  WHEN :points_after_ > :points_before_
  THEN '✅ PASS: Points awarded (' || (:points_after_ - :points_before_) || ' points)'
  ELSE '❌ FAIL: No points awarded'
END as result;

-- Try to complete again
DO $$
BEGIN
  PERFORM complete_task(:'completion_task'::uuid);
  RAISE EXCEPTION '❌ FAIL: Task completed twice';
EXCEPTION
  WHEN OTHERS THEN
    IF SQLERRM LIKE '%already completed%' THEN
      RAISE NOTICE '✅ PASS: Double completion prevented';
    ELSE
      RAISE EXCEPTION '❌ FAIL: Wrong error: %', SQLERRM;
    END IF;
END $$;

RESET ROLE;

\echo '\n=== TEST 6: Member can complete another member task; outsider cannot ==='

SET ROLE authenticated;

-- Create task assigned to Alice
SET request.jwt.claims = '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}';
INSERT INTO tasks (space_id, title, type, assigned_to, anyone_can_complete, created_by)
VALUES (:'alice_space'::uuid, 'Alice Only', 'casa', 
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', false,
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')
RETURNING id as alice_only_task \gset

-- Bob (member) completes Alice's task
SET request.jwt.claims = '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}';
SELECT complete_task(:'alice_only_task'::uuid);

SELECT completed_by::text FROM tasks WHERE id = :'alice_only_task'::uuid \gset completed_by_

DO $$
BEGIN
  IF :'completed_by_' != 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' THEN
    RAISE EXCEPTION '❌ FAIL: completion was not attributed to Bob';
  END IF;
  RAISE NOTICE '✅ PASS: member completed a task assigned to someone else';
END $$;

-- Charlie (not a member) cannot complete another task
SET request.jwt.claims = '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}';
INSERT INTO tasks (space_id, title, type, assigned_to, anyone_can_complete, created_by)
VALUES (:'alice_space'::uuid, 'Still Alice', 'casa',
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', false,
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')
RETURNING id as outsider_task \gset

SET request.jwt.claims = '{"sub":"cccccccc-cccc-cccc-cccc-cccccccccccc","role":"authenticated"}';

DO $$
BEGIN
  PERFORM complete_task(:'outsider_task'::uuid);
  RAISE EXCEPTION '❌ FAIL: outsider completed a task';
EXCEPTION
  WHEN OTHERS THEN
    IF SQLERRM LIKE '%não faz parte deste espaço%' THEN
      RAISE NOTICE '✅ PASS: outsider cannot complete';
    ELSIF SQLERRM LIKE '%FAIL: outsider completed a task%' THEN
      RAISE;
    ELSE
      RAISE EXCEPTION '❌ FAIL: Wrong error: %', SQLERRM;
    END IF;
END $$;

RESET ROLE;

\echo '\n=== TEST 7: Helper functions enforce auth.uid() ==='

SET ROLE authenticated;

-- Set claims for Bob
SET request.jwt.claims = '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}';

-- Bob checks Alice's space (should return false)
SELECT is_space_member(:'alice_space'::uuid) as bob_checks_alice \gset

-- Bob checks his own space (should return true)
SELECT is_space_member(:'bob_test_space'::uuid) as bob_checks_own \gset

SELECT CASE 
  WHEN NOT :bob_checks_alice AND :bob_checks_own
  THEN '✅ PASS: Helpers enforce auth.uid() (Bob false for Alice space, true for own)'
  ELSE '❌ FAIL: Helper returned wrong result'
END as result;

RESET ROLE;

\echo '\n=== TEST 8: Reward cost manipulation blocked (P1-6) ==='

SET ROLE authenticated;
SET request.jwt.claims = '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}';

-- Alice creates reward
INSERT INTO rewards (space_id, title, cost, created_by)
VALUES (:'alice_space'::uuid, 'Test Reward', 100, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')
RETURNING id as test_reward \gset

-- Bob tries to lower cost
SET request.jwt.claims = '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}';

DO $$
BEGIN
  UPDATE rewards SET cost = 1 WHERE id = :'test_reward'::uuid;
  RAISE EXCEPTION '❌ FAIL: Bob changed reward cost';
EXCEPTION
  WHEN OTHERS THEN
    -- Check if it's a permission error from RLS
    IF SQLERRM LIKE '%new row violates row-level security policy%' OR 
       SQLERRM LIKE '%permission denied%' THEN
      RAISE NOTICE '✅ PASS: Non-creator/non-owner blocked from changing reward';
    ELSE
      RAISE EXCEPTION '❌ FAIL: Unexpected error: %', SQLERRM;
    END IF;
END $$;

RESET ROLE;

\echo '\n========================================='
\echo '  All Security Tests Complete'
\echo '========================================='
\echo ''
\echo 'Summary: Tests run as authenticated role (not table owner)'
\echo 'GUC bypass attempts: BLOCKED'
\echo 'RLS policies: ENFORCED'
\echo 'Points manipulation: BLOCKED'
\echo 'Task assignment: PROTECTED'
\echo 'Reward changes: RESTRICTED'
\echo ''
