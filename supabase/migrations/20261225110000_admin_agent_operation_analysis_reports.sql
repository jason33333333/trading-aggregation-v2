-- Admin-only read access to completed AI operations reports.
-- Raw task payloads and non-analysis result summaries remain inaccessible.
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
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'staff access required'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT task.id,
         left(task.result_summary, 4000),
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
