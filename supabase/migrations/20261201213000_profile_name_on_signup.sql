CREATE OR REPLACE FUNCTION create_profile_on_signup()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_avatar_colors TEXT[] := ARRAY['#FDE68A', '#FCA5A5', '#C7D2FE', '#FED7AA', '#D1FAE5', '#E9D5FF', '#FBCFE8'];
BEGIN
  INSERT INTO profiles (id, email, full_name, avatar_color)
  VALUES (
    NEW.id,
    NEW.email,
    NULLIF(trim(NEW.raw_user_meta_data->>'full_name'), ''),
    v_avatar_colors[1 + floor(random() * array_length(v_avatar_colors, 1))::int]
  );
  RETURN NEW;
END;
$$;
