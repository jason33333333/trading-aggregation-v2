-- Minimal Supabase-compatible PostgreSQL harness for migration runtime tests.
DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE service_role NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
CREATE FUNCTION auth.role() RETURNS text
LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('request.jwt.claim.role', true), '') $$;

-- Supabase exposes auth.uid()/auth.role() to API roles through auth schema grants.
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.role() TO anon, authenticated, service_role;

CREATE TABLE public.profiles (
  id uuid PRIMARY KEY,
  role text NOT NULL,
  account_status text NOT NULL
);

-- Match the privileged helper behavior used by Supabase policies: callers can
-- check their own staff status without receiving direct profiles-table access.
CREATE FUNCTION public.is_staff() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, auth
AS $$ SELECT EXISTS (
  SELECT 1 FROM public.profiles
  WHERE id = auth.uid()
    AND role IN ('moderator','admin')
    AND account_status = 'active'
) $$;
CREATE FUNCTION public.is_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, auth
AS $$ SELECT EXISTS (
  SELECT 1 FROM public.profiles
  WHERE id = auth.uid()
    AND role = 'admin'
    AND account_status = 'active'
) $$;

CREATE TABLE public.audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at timestamptz DEFAULT now(),
  event_type text,
  actor_id uuid,
  actor_type text,
  module text,
  action text,
  target_type text,
  target_id text,
  status text,
  correlation_id text,
  environment text,
  error_code text,
  metadata jsonb
);


CREATE TABLE public.moderation_actions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  moderator_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  target_type text NOT NULL,
  target_id text NOT NULL,
  action text NOT NULL CHECK (action IN ('approve','reject','hide','restore','suspend_user','ban_user','resolve_report')),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);


CREATE TABLE public.forum_posts (
  id uuid PRIMARY KEY,
  author_id uuid NOT NULL REFERENCES auth.users(id),
  status text NOT NULL
);
CREATE TABLE public.forum_comments (
  id uuid PRIMARY KEY,
  post_id uuid NOT NULL REFERENCES public.forum_posts(id),
  author_id uuid NOT NULL REFERENCES auth.users(id),
  status text NOT NULL
);
INSERT INTO public.forum_posts(id,author_id,status) VALUES
  ('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000002','approved');
INSERT INTO public.forum_comments(id,post_id,author_id,status) VALUES
  ('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000002','approved');
