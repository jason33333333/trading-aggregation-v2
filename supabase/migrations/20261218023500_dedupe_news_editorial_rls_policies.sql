-- Separate public and authenticated access paths for editorial versions.
-- This removes overlapping permissive SELECT policies without changing visibility.
DROP POLICY IF EXISTS news_editorial_public_published ON public.news_editorial_versions;
DROP POLICY IF EXISTS news_editorial_staff_select ON public.news_editorial_versions;

CREATE POLICY news_editorial_public_published
  ON public.news_editorial_versions
  FOR SELECT
  TO anon
  USING (editorial_status = 'published' AND fact_check_status = 'verified');

CREATE POLICY news_editorial_authenticated_select
  ON public.news_editorial_versions
  FOR SELECT
  TO authenticated
  USING (
    (editorial_status = 'published' AND fact_check_status = 'verified')
    OR public.is_staff()
  );
