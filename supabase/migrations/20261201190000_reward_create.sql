DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'rewards'
      AND policyname = 'Users can create rewards in their spaces'
  ) THEN
    CREATE POLICY "Users can create rewards in their spaces"
      ON rewards FOR INSERT TO authenticated
      WITH CHECK (
        space_id IN (SELECT space_id FROM get_user_space_ids())
        AND created_by = auth.uid()
      );
  END IF;
END $$;
