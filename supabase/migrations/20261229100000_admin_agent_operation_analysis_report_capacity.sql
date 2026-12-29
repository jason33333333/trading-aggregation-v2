-- Keep the admin AI report reader aligned with the 32,000-character task result capacity.
-- The previous reader silently cut valid JSON at 4,000 characters.
CREATE OR REPLACE FUNCTION public.get_admin_agent_operation_analysis_summaries(
  p_limit integer DEFAULT 10
)
RETURNS TABLE (
  id uuid,
  result_summary text,
  completed_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'admin access required'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT task.id,
         left(task.result_summary, 32000),
         task.completed_at
  FROM public.agent_operation_tasks AS task
  WHERE task.action = 'analyze_operations'
    AND task.status = 'completed'
    AND task.result_summary IS NOT NULL
  ORDER BY task.completed_at DESC NULLS LAST
  LIMIT greatest(1, least(coalesce(p_limit, 10), 20));
END;
$$;

REVOKE ALL ON FUNCTION public.get_admin_agent_operation_analysis_summaries(integer)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_agent_operation_analysis_summaries(integer)
  TO authenticated;
