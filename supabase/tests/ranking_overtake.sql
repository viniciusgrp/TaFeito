-- Ranking overtake queue and push-token RLS, as the authenticated role.
-- Prerequisites: bootstrap_local.sql, then every file in supabase/migrations
-- in timestamp order, as a superuser on a throwaway database.
--
--   sudo -u postgres createdb tafeito_notify_test
--   sudo -u postgres psql -d tafeito_notify_test -v ON_ERROR_STOP=1 -f supabase/tests/bootstrap_local.sql
--   for f in supabase/migrations/*.sql; do
--     sudo -u postgres psql -d tafeito_notify_test -v ON_ERROR_STOP=1 -f "$f"
--   done
--   sudo -u postgres psql -d tafeito_notify_test -v ON_ERROR_STOP=1 -f supabase/tests/ranking_overtake.sql

\set ON_ERROR_STOP on

-- Privileges as the migration left them, before this test grants table DML.
SELECT
  has_table_privilege('authenticated', 'public.push_tokens', 'SELECT')::int AS tok_sel,
  has_table_privilege('authenticated', 'public.push_tokens', 'INSERT')::int AS tok_ins,
  has_table_privilege('authenticated', 'public.push_tokens', 'UPDATE')::int AS tok_upd,
  has_table_privilege('authenticated', 'public.push_tokens', 'DELETE')::int AS tok_del,
  has_table_privilege('authenticated', 'public.push_outbox', 'SELECT')::int AS box_sel,
  has_table_privilege('authenticated', 'public.push_outbox', 'INSERT')::int AS box_ins,
  has_table_privilege('anon', 'public.push_tokens', 'SELECT')::int AS anon_tok,
  has_table_privilege('anon', 'public.push_outbox', 'SELECT')::int AS anon_box,
  has_function_privilege('authenticated', 'public.enqueue_ranking_overtake()', 'EXECUTE')::int AS auth_exec,
  has_function_privilege('anon', 'public.enqueue_ranking_overtake()', 'EXECUTE')::int AS anon_exec,
  has_function_privilege('public', 'public.enqueue_ranking_overtake()', 'EXECUTE')::int AS public_exec,
  has_function_privilege('authenticated', 'public.claim_push_outbox(integer)', 'EXECUTE')::int AS auth_claim,
  has_function_privilege('anon', 'public.claim_push_outbox(integer)', 'EXECUTE')::int AS anon_claim
\gset

\echo privileges tokens=:tok_sel/:tok_ins/:tok_upd/:tok_del outbox=:box_sel/:box_ins anon=:anon_tok/:anon_box exec=:auth_exec/:anon_exec/:public_exec
\if :tok_sel
\else
\echo FAIL: authenticated cannot read own push tokens
\quit 1
\endif
\if :tok_ins
\else
\echo FAIL: authenticated cannot insert push tokens
\quit 1
\endif
\if :tok_upd
\else
\echo FAIL: authenticated cannot update push tokens
\quit 1
\endif
\if :tok_del
\else
\echo FAIL: authenticated cannot delete push tokens
\quit 1
\endif
\if :box_sel
\echo FAIL: authenticated can read the push outbox
\quit 1
\endif
\if :box_ins
\echo FAIL: authenticated can insert into the push outbox
\quit 1
\endif
\if :anon_tok
\echo FAIL: anon can read push tokens
\quit 1
\endif
\if :anon_box
\echo FAIL: anon can read the push outbox
\quit 1
\endif
\if :auth_exec
\echo FAIL: authenticated can call enqueue_ranking_overtake
\quit 1
\endif
\if :anon_exec
\echo FAIL: anon can call enqueue_ranking_overtake
\quit 1
\endif
\if :public_exec
\echo FAIL: public can call enqueue_ranking_overtake
\quit 1
\endif
\if :auth_claim
\echo FAIL: authenticated can call claim_push_outbox
\quit 1
\endif
\if :anon_claim
\echo FAIL: anon can call claim_push_outbox
\quit 1
\endif

SELECT
  prosecdef::int AS ok_definer,
  (proconfig @> ARRAY['search_path=public'])::int AS ok_path
FROM pg_proc
WHERE proname = 'enqueue_ranking_overtake'
\gset
\if :ok_definer
\else
\echo FAIL: enqueue_ranking_overtake is not security definer
\quit 1
\endif
\if :ok_path
\else
\echo FAIL: enqueue_ranking_overtake search_path is not public
\quit 1
\endif

SELECT (count(*) = 1)::int AS ok_trigger
FROM pg_trigger
WHERE tgname = 'enqueue_ranking_overtake_after_insert' AND NOT tgisinternal
\gset
\if :ok_trigger
\else
\echo FAIL: overtake trigger is missing
\quit 1
\endif
\echo PASS: privileges, definer, trigger

GRANT USAGE ON SCHEMA public TO authenticated, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;
REVOKE ALL ON TABLE push_outbox FROM authenticated, anon, PUBLIC;

CREATE TEMP TABLE test_ids (
  name TEXT PRIMARY KEY,
  id UUID NOT NULL
);
GRANT ALL ON test_ids TO authenticated, anon;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'alice@test.com', '{"full_name":"Alice Souza"}'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'bob@test.com', '{"full_name":"Bob Silva"}'),
  ('cccccccc-cccc-cccc-cccc-cccccccccccc', 'charlie@test.com', '{"full_name":"Charlie"}')
ON CONFLICT (id) DO NOTHING;

UPDATE profiles SET full_name = 'Alice Souza', reminder_tone = 'firme'
WHERE id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
UPDATE profiles SET full_name = 'Bob Silva', reminder_tone = 'leve'
WHERE id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

SET ROLE authenticated;
SET request.jwt.claims = '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}';
SELECT create_space('Familia') AS space_id \gset
INSERT INTO test_ids VALUES ('space', :'space_id'::uuid);
SELECT invite_code FROM spaces WHERE id = :'space_id'::uuid \gset

SET request.jwt.claims = '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}';
SELECT join_space_by_invite(:'invite_code');

-- Last week's points must not count as this week's score.
RESET ROLE;
INSERT INTO tasks (space_id, title, type, assigned_to, custom_points, due_date, created_by)
VALUES (
  :'space_id'::uuid, 'Semana passada', 'casa',
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 100,
  NOW() - INTERVAL '14 days',
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
)
RETURNING id AS old_task \gset
ALTER TABLE task_completions DISABLE TRIGGER enqueue_ranking_overtake_after_insert;
INSERT INTO task_completions (task_id, space_id, completed_by, points_awarded, was_on_time, completed_at)
VALUES (
  :'old_task'::uuid, :'space_id'::uuid,
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 100, false,
  NOW() - INTERVAL '14 days'
);
ALTER TABLE task_completions ENABLE TRIGGER enqueue_ranking_overtake_after_insert;

-- Alice scores 10 this week. Bob is still on zero, so nobody was passed.
SET ROLE authenticated;
SET request.jwt.claims = '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}';
INSERT INTO tasks (space_id, title, type, assigned_to, custom_points, due_date, created_by)
VALUES (
  :'space_id'::uuid, 'Alice 10', 'casa',
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 10,
  NOW() - INTERVAL '2 days',
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
)
RETURNING id AS alice_task \gset
SELECT complete_task(:'alice_task'::uuid);

RESET ROLE;
SELECT
  (count(*) = 1)::int AS ok_completion,
  (COALESCE(MAX(points_awarded), 0) = 10)::int AS ok_points
FROM task_completions
WHERE task_id = :'alice_task'::uuid
\gset
\if :ok_points
\else
\echo FAIL: expected 10 points without the on-time bonus
\quit 1
\endif
SELECT (count(*) = 0)::int AS ok_no_ping
FROM push_outbox WHERE space_id = :'space_id'::uuid
\gset
\if :ok_completion
\else
\echo FAIL: alice completion missing
\quit 1
\endif
\if :ok_no_ping
\else
\echo FAIL: first points of the week notified someone still on zero
\quit 1
\endif
\echo PASS: zero score is not an overtake

-- Bob ties Alice at 10. A tie is not passing.
SET ROLE authenticated;
SET request.jwt.claims = '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}';
INSERT INTO tasks (space_id, title, type, assigned_to, custom_points, due_date, created_by)
VALUES (
  :'space_id'::uuid, 'Bob 10', 'casa',
  'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 10,
  NOW() - INTERVAL '2 days',
  'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
)
RETURNING id AS bob_tie \gset
SELECT complete_task(:'bob_tie'::uuid);

RESET ROLE;
SELECT (count(*) = 0)::int AS ok_tie
FROM push_outbox WHERE space_id = :'space_id'::uuid
\gset
\if :ok_tie
\else
\echo FAIL: tying the score notified someone
\quit 1
\endif
\echo PASS: a tie does not notify

-- Bob goes to 15 and passes Alice, who asked for the firme tone.
SET ROLE authenticated;
SET request.jwt.claims = '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}';
INSERT INTO tasks (space_id, title, type, assigned_to, custom_points, due_date, created_by)
VALUES (
  :'space_id'::uuid, 'Bob passa', 'casa',
  'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 5,
  NOW() - INTERVAL '2 days',
  'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
)
RETURNING id AS bob_pass \gset
SELECT complete_task(:'bob_pass'::uuid);

RESET ROLE;
SELECT
  (count(*) = 1)::int AS ok_one,
  (bool_and(recipient_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'))::int AS ok_recipient,
  (bool_and(actor_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'))::int AS ok_actor,
  (bool_and(title = 'Ranking da semana'))::int AS ok_title,
  (bool_and(body = 'Bob passou você no ranking. Hora de recuperar.'))::int AS ok_body,
  (bool_and(kind = 'overtake'))::int AS ok_kind,
  (bool_and(sent_at IS NULL))::int AS ok_unsent
FROM push_outbox
WHERE space_id = :'space_id'::uuid
\gset
\echo overtake one=:ok_one recipient=:ok_recipient actor=:ok_actor title=:ok_title body=:ok_body
\if :ok_one
\else
\echo FAIL: expected one overtake row
\quit 1
\endif
\if :ok_recipient
\else
\echo FAIL: overtake recipient is not Alice
\quit 1
\endif
\if :ok_actor
\else
\echo FAIL: overtake actor is not Bob
\quit 1
\endif
\if :ok_title
\else
\echo FAIL: overtake title mismatch
\quit 1
\endif
\if :ok_body
\else
\echo FAIL: overtake body mismatch
\quit 1
\endif
\if :ok_kind
\else
\echo FAIL: overtake kind mismatch
\quit 1
\endif
\if :ok_unsent
\else
\echo FAIL: overtake was marked sent inside the database
\quit 1
\endif
\echo PASS: passing Alice queued one firme notification

-- Undoing the completion removes the unsent row with the completion.
SET ROLE authenticated;
SET request.jwt.claims = '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}';
SELECT uncomplete_task(:'bob_pass'::uuid);

RESET ROLE;
SELECT (count(*) = 0)::int AS ok_undo
FROM push_outbox WHERE space_id = :'space_id'::uuid
\gset
\if :ok_undo
\else
\echo FAIL: undoing the completion left the overtake queued
\quit 1
\endif
\echo PASS: undo drops the unsent overtake

-- Pass again, then score more while already ahead: still a single row.
SET ROLE authenticated;
SET request.jwt.claims = '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}';
INSERT INTO tasks (space_id, title, type, assigned_to, custom_points, due_date, created_by)
VALUES (
  :'space_id'::uuid, 'Bob passa de novo', 'casa',
  'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 5,
  NOW() - INTERVAL '2 days',
  'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
)
RETURNING id AS bob_pass_2 \gset
SELECT complete_task(:'bob_pass_2'::uuid);
INSERT INTO tasks (space_id, title, type, assigned_to, custom_points, due_date, created_by)
VALUES (
  :'space_id'::uuid, 'Bob segue na frente', 'casa',
  'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 5,
  NOW() - INTERVAL '2 days',
  'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
)
RETURNING id AS bob_ahead \gset
SELECT complete_task(:'bob_ahead'::uuid);

RESET ROLE;
SELECT (count(*) = 1)::int AS ok_still_one
FROM push_outbox WHERE space_id = :'space_id'::uuid
\gset
\if :ok_still_one
\else
\echo FAIL: scoring while already ahead queued another overtake
\quit 1
\endif
\echo PASS: already ahead does not notify again

-- Personal points are not on the family ranking.
SET ROLE authenticated;
SET request.jwt.claims = '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}';
INSERT INTO tasks (space_id, title, type, assigned_to, custom_points, due_date, created_by)
VALUES (
  :'space_id'::uuid, 'Pessoal', 'pessoal',
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 100,
  NOW() - INTERVAL '2 days',
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
)
RETURNING id AS pessoal_task \gset
SELECT complete_task(:'pessoal_task'::uuid);

RESET ROLE;
SELECT (count(*) = 1)::int AS ok_pessoal
FROM push_outbox WHERE space_id = :'space_id'::uuid
\gset
\if :ok_pessoal
\else
\echo FAIL: a personal task changed the overtake queue
\quit 1
\endif
\echo PASS: personal completion does not overtake

SELECT (count(*) = 1)::int AS ok_claim FROM claim_push_outbox(50) \gset
SELECT (count(*) = 0)::int AS ok_second_claim FROM claim_push_outbox(50) \gset
\if :ok_claim
\else
\echo FAIL: claim_push_outbox did not take the unsent row
\quit 1
\endif
\if :ok_second_claim
\else
\echo FAIL: a second claim took the same row
\quit 1
\endif
\echo PASS: outbox claim is exclusive

-- Tokens are visible and writable only by their owner.
SET ROLE authenticated;
SET request.jwt.claims = '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}';
INSERT INTO push_tokens (user_id, expo_token, platform)
VALUES (
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  'ExponentPushToken[alice]',
  'android'
);

SET request.jwt.claims = '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}';
SELECT (count(*) = 0)::int AS ok_hidden
FROM push_tokens
\gset
\if :ok_hidden
\else
\echo FAIL: Bob can read Alice push token
\quit 1
\endif

DO $$
BEGIN
  INSERT INTO push_tokens (user_id, expo_token, platform)
  VALUES (
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    'ExponentPushToken[stolen]',
    'android'
  );
  RAISE EXCEPTION 'bob inserted alice token';
EXCEPTION
  WHEN insufficient_privilege THEN
    NULL;
END $$;

UPDATE push_tokens SET platform = 'ios' WHERE expo_token = 'ExponentPushToken[alice]';
DELETE FROM push_tokens WHERE expo_token = 'ExponentPushToken[alice]';

DO $$
BEGIN
  PERFORM 1 FROM push_outbox;
  RAISE EXCEPTION 'outbox was readable';
EXCEPTION
  WHEN insufficient_privilege THEN
    NULL;
END $$;

SET ROLE anon;
SET request.jwt.claims = '{"sub":"cccccccc-cccc-cccc-cccc-cccccccccccc","role":"anon"}';
DO $$
BEGIN
  PERFORM 1 FROM push_tokens;
  RAISE EXCEPTION 'anon read tokens';
EXCEPTION
  WHEN insufficient_privilege THEN
    NULL;
END $$;

RESET ROLE;
SELECT
  (count(*) = 1)::int AS ok_kept,
  (bool_and(platform = 'android'))::int AS ok_platform
FROM push_tokens
WHERE expo_token = 'ExponentPushToken[alice]'
\gset
\if :ok_kept
\else
\echo FAIL: Alice token disappeared
\quit 1
\endif
\if :ok_platform
\else
\echo FAIL: Bob changed Alice token
\quit 1
\endif
\echo PASS: push token RLS and outbox are closed to other users

\echo PASS: ranking overtake
