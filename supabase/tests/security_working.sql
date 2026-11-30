-- Working security tests with proper role setup
\set ON_ERROR_STOP on

\echo '\n========================================='
\echo 'Security Tests - Running as authenticated'
\echo '========================================='

-- Setup (these are already created if running after migration attempt)
CREATE SCHEMA IF NOT EXISTS auth;
CREATE TABLE IF NOT EXISTS auth.users (id UUID PRIMARY KEY, email TEXT NOT NULL);
CREATE OR REPLACE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('request.jwt.claims', true)::json->>'sub', '')::uuid;
$$;

-- Create test users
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

\echo '\n=== TEST 1: Bob manipulates points directly ==='
SET ROLE authenticated;
SET request.jwt.claims = '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}';
SELECT create_space('Bob Space') as bob_space \gset
-- Try to manipulate points (expect error)
UPDATE space_members SET points = 9999 WHERE user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' AND space_id = :'bob_space'::uuid;
\echo '❌ TEST 1 FAILED - points were changed'
RESET ROLE;
