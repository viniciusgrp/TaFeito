-- Final security test with proper error handling
-- Prerequisites: roles created, migration applied
\set ON_ERROR_STOP on

\echo ''
\echo '==========================================='
\echo 'P0 Security Test: protect_task_assignment'
\echo '==========================================='

-- Alice creates space and task
SET ROLE authenticated;
SET request.jwt.claims = '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}';

SELECT create_space('Test Space') as space_id \gset
INSERT INTO tasks (space_id, title, type, assigned_to, created_by)
VALUES (:'space_id'::uuid, 'Task 1', 'casa', 
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')
RETURNING id as task_id \gset

-- Get invite code
SELECT invite_code FROM spaces WHERE id = :'space_id'::uuid \gset

\echo 'Setup: Alice created space' :space_id
\echo 'Setup: Alice created task' :task_id  
\echo 'Setup: Invite code' :invite_code

-- Bob joins space
SET request.jwt.claims = '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}';
SELECT join_space_by_invite(:'invite_code');
\echo 'Setup: Bob joined space'

\echo ''
\echo '--- TEST 2a: Bob (member) changes assigned_to ---'
UPDATE tasks SET assigned_to = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
WHERE id = :'task_id'::uuid;

SELECT assigned_to::text FROM tasks WHERE id = :'task_id'::uuid \gset new_assignee_

DO $$
BEGIN
  IF :'new_assignee_' != 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' THEN
    RAISE EXCEPTION 'FAIL: member reassignment did not stick';
  END IF;
END $$;
\echo '✅ PASS: Bob reassigned the task'

\echo '--- TEST 2b: Bob cannot change status directly ---'
DO $$
BEGIN
  UPDATE tasks SET status = 'completed' WHERE id = :'task_id'::uuid;
  RAISE EXCEPTION 'FAIL: Bob changed status';
EXCEPTION
  WHEN OTHERS THEN
    IF SQLERRM LIKE '%Cannot change status directly%' THEN
      RAISE NOTICE 'PASS: status change blocked';
    ELSIF SQLERRM LIKE '%FAIL: Bob changed status%' THEN
      RAISE;
    ELSE
      RAISE EXCEPTION 'FAIL: unexpected error: %', SQLERRM;
    END IF;
END $$;

RESET ROLE;
