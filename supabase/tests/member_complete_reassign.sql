-- Member completion and reassignment, executed as the authenticated role.
-- Prerequisites: bootstrap_local.sql, then every file in supabase/migrations
-- in timestamp order, applied as a superuser on a throwaway database.
--
--   sudo -u postgres createdb tafeito_member_test
--   sudo -u postgres psql -d tafeito_member_test -v ON_ERROR_STOP=1 -f supabase/tests/bootstrap_local.sql
--   for f in supabase/migrations/*.sql; do
--     sudo -u postgres psql -d tafeito_member_test -v ON_ERROR_STOP=1 -f "$f"
--   done
--   sudo -u postgres psql -d tafeito_member_test -v ON_ERROR_STOP=1 -f supabase/tests/member_complete_reassign.sql

\set ON_ERROR_STOP on

GRANT USAGE ON SCHEMA public TO authenticated, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;

CREATE TEMP TABLE test_ids (
  name TEXT PRIMARY KEY,
  id UUID NOT NULL
);
GRANT ALL ON test_ids TO authenticated;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'alice@test.com', '{"full_name":"Alice"}'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'bob@test.com', '{"full_name":"Bob"}'),
  ('cccccccc-cccc-cccc-cccc-cccccccccccc', 'charlie@test.com', '{"full_name":"Charlie"}')
ON CONFLICT (id) DO NOTHING;

UPDATE profiles SET full_name = 'Alice' WHERE id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
UPDATE profiles SET full_name = 'Bob' WHERE id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
UPDATE profiles SET full_name = 'Charlie' WHERE id = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

SET ROLE authenticated;
SET request.jwt.claims = '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}';
SELECT create_space('Familia') AS alice_space \gset
INSERT INTO test_ids VALUES ('space', :'alice_space'::uuid);

INSERT INTO tasks (space_id, title, type, assigned_to, anyone_can_complete, due_date, priority, created_by)
VALUES (
  :'alice_space'::uuid, 'Lavar a louça', 'casa',
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', false,
  NOW() + INTERVAL '2 hours', 'media',
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
)
RETURNING id AS alice_task \gset
INSERT INTO test_ids VALUES ('alice_task', :'alice_task'::uuid);

SELECT invite_code FROM spaces WHERE id = :'alice_space'::uuid \gset

SET request.jwt.claims = '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}';
SELECT join_space_by_invite(:'invite_code');

-- Member completes a task assigned to someone else. Points go to Bob.
SELECT complete_task(:'alice_task'::uuid) AS completion_id \gset

SELECT
  (status = 'completed')::int AS ok_status,
  (completed_by = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')::int AS ok_by
FROM tasks WHERE id = :'alice_task'::uuid \gset

SELECT
  (bob.points >= 20)::int AS ok_bob,
  (alice.points = 0)::int AS ok_alice,
  bob.points AS bob_points,
  alice.points AS alice_points
FROM space_members bob
JOIN space_members alice
  ON alice.space_id = bob.space_id
 AND alice.user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
WHERE bob.user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
  AND bob.space_id = :'alice_space'::uuid \gset

\echo member complete: status=:ok_status by=:ok_by bob_points=:bob_points alice_points=:alice_points
\if :ok_status
\else
\echo FAIL: task was not completed
\quit 1
\endif
\if :ok_by
\else
\echo FAIL: completed_by is not Bob
\quit 1
\endif
\if :ok_bob
\else
\echo FAIL: Bob did not receive the points
\quit 1
\endif
\if :ok_alice
\else
\echo FAIL: Alice points changed
\quit 1
\endif
\echo PASS: member completed another member task

-- Member reassigns, including anyone_can_complete.
SET request.jwt.claims = '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}';
INSERT INTO tasks (space_id, title, type, assigned_to, anyone_can_complete, created_by)
VALUES (
  :'alice_space'::uuid, 'Varrer', 'casa',
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', false,
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
)
RETURNING id AS reassign_task \gset
INSERT INTO test_ids VALUES ('reassign', :'reassign_task'::uuid);

SET request.jwt.claims = '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}';
UPDATE tasks
SET assigned_to = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', anyone_can_complete = false
WHERE id = :'reassign_task'::uuid;

SELECT (assigned_to = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')::int AS ok_reassign
FROM tasks WHERE id = :'reassign_task'::uuid \gset
\if :ok_reassign
\else
\echo FAIL: member reassignment did not stick
\quit 1
\endif
\echo PASS: member reassigned the task

UPDATE tasks
SET assigned_to = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
WHERE id = :'reassign_task'::uuid;

SELECT (assigned_to = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')::int AS ok_reassign_other
FROM tasks WHERE id = :'reassign_task'::uuid \gset
\if :ok_reassign_other
\else
\echo FAIL: member could not assign the task to the other member
\quit 1
\endif
\echo PASS: member reassigned the task to the other member

UPDATE tasks SET anyone_can_complete = true, assigned_to = NULL
WHERE id = :'reassign_task'::uuid;

SELECT
  anyone_can_complete::int AS ok_anyone,
  (assigned_to IS NULL)::int AS ok_cleared
FROM tasks WHERE id = :'reassign_task'::uuid \gset
\if :ok_anyone
\else
\echo FAIL: anyone_can_complete was not set
\quit 1
\endif
\if :ok_cleared
\else
\echo FAIL: assigned_to was not cleared
\quit 1
\endif
\echo PASS: member set anyone_can_complete

-- Cannot hand the task to someone outside the space.
DO $$
DECLARE
  v_id UUID;
BEGIN
  SELECT id INTO v_id FROM test_ids WHERE name = 'reassign';
  UPDATE tasks SET assigned_to = 'cccccccc-cccc-cccc-cccc-cccccccccccc' WHERE id = v_id;
  RAISE EXCEPTION 'FAIL: assigned the task to an outsider';
EXCEPTION
  WHEN OTHERS THEN
    IF SQLERRM LIKE '%membro deste espaço%' THEN
      RAISE NOTICE 'PASS: assignee must be a space member';
    ELSIF SQLERRM LIKE '%FAIL: assigned the task to an outsider%' THEN
      RAISE;
    ELSE
      RAISE EXCEPTION 'FAIL: unexpected assignee error: %', SQLERRM;
    END IF;
END $$;

-- Direct status change stays blocked.
DO $$
DECLARE
  v_id UUID;
BEGIN
  SELECT id INTO v_id FROM test_ids WHERE name = 'reassign';
  UPDATE tasks SET status = 'completed' WHERE id = v_id;
  RAISE EXCEPTION 'FAIL: member set status directly';
EXCEPTION
  WHEN OTHERS THEN
    IF SQLERRM LIKE '%Cannot change status directly%' THEN
      RAISE NOTICE 'PASS: direct status change blocked';
    ELSIF SQLERRM LIKE '%FAIL: member set status directly%' THEN
      RAISE;
    ELSE
      RAISE EXCEPTION 'FAIL: unexpected status error: %', SQLERRM;
    END IF;
END $$;

-- Repeating-task save path is available to members and does nothing for a one-off.
SELECT materialize_task_occurrences(:'reassign_task'::uuid, false) AS materialized \gset
\if :materialized
\echo FAIL: materialize created rows for a task that does not repeat
\quit 1
\endif
\echo PASS: member can call materialize_task_occurrences

-- Outsider cannot complete, reassign, or materialize.
SET request.jwt.claims = '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}';
INSERT INTO tasks (space_id, title, type, assigned_to, anyone_can_complete, created_by)
VALUES (
  :'alice_space'::uuid, 'Fora', 'casa',
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', false,
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
)
RETURNING id AS outsider_task \gset
INSERT INTO test_ids VALUES ('outsider', :'outsider_task'::uuid);

SET request.jwt.claims = '{"sub":"cccccccc-cccc-cccc-cccc-cccccccccccc","role":"authenticated"}';

DO $$
DECLARE
  v_id UUID;
BEGIN
  SELECT id INTO v_id FROM test_ids WHERE name = 'outsider';
  PERFORM complete_task(v_id);
  RAISE EXCEPTION 'FAIL: outsider completed a task';
EXCEPTION
  WHEN OTHERS THEN
    IF SQLERRM LIKE '%não faz parte deste espaço%' THEN
      RAISE NOTICE 'PASS: outsider cannot complete';
    ELSIF SQLERRM LIKE '%FAIL: outsider completed a task%' THEN
      RAISE;
    ELSE
      RAISE EXCEPTION 'FAIL: unexpected complete error: %', SQLERRM;
    END IF;
END $$;

DO $$
DECLARE
  v_id UUID;
  v_count INTEGER;
BEGIN
  SELECT id INTO v_id FROM test_ids WHERE name = 'outsider';
  UPDATE tasks SET assigned_to = 'cccccccc-cccc-cccc-cccc-cccccccccccc' WHERE id = v_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL: outsider reassigned % rows', v_count;
  END IF;
  RAISE NOTICE 'PASS: outsider cannot reassign';
END $$;

DO $$
DECLARE
  v_id UUID;
BEGIN
  SELECT id INTO v_id FROM test_ids WHERE name = 'outsider';
  PERFORM materialize_task_occurrences(v_id, false);
  RAISE EXCEPTION 'FAIL: outsider materialized occurrences';
EXCEPTION
  WHEN OTHERS THEN
    IF SQLERRM LIKE '%não faz parte deste espaço%' OR SQLERRM LIKE '%Tarefa não encontrada%' THEN
      RAISE NOTICE 'PASS: outsider cannot materialize';
    ELSIF SQLERRM LIKE '%FAIL: outsider materialized occurrences%' THEN
      RAISE;
    ELSE
      RAISE EXCEPTION 'FAIL: unexpected materialize error: %', SQLERRM;
    END IF;
END $$;

RESET ROLE;

-- anon cannot call the completion RPC.
SET ROLE anon;
DO $$
BEGIN
  PERFORM complete_task('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid);
  RAISE EXCEPTION 'FAIL: anon executed complete_task';
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS: anon cannot execute complete_task';
  WHEN OTHERS THEN
    IF SQLERRM ILIKE '%permission denied%' THEN
      RAISE NOTICE 'PASS: anon cannot execute complete_task';
    ELSIF SQLERRM LIKE '%FAIL: anon executed complete_task%' THEN
      RAISE;
    ELSE
      RAISE EXCEPTION 'FAIL: unexpected anon error: %', SQLERRM;
    END IF;
END $$;
RESET ROLE;

\echo ALL MEMBER COMPLETE / REASSIGN CHECKS PASSED
