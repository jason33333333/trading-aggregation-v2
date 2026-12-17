-- Split public read access from staff-only access.
-- Anonymous users receive only published/approved/verified records.
-- Authenticated users receive the same public content plus their own/staff-only rows.
-- Staff write operations are explicit and remain guarded by is_staff()/is_admin().

drop policy if exists academy_articles_select_published on public.academy_articles;
drop policy if exists academy_articles_staff_all on public.academy_articles;
create policy academy_articles_public_select on public.academy_articles for select to anon using (published = true);
create policy academy_articles_authenticated_select on public.academy_articles for select to authenticated using (published = true or public.is_staff());
create policy academy_articles_staff_insert on public.academy_articles for insert to authenticated with check (public.is_staff());
create policy academy_articles_staff_update on public.academy_articles for update to authenticated using (public.is_staff()) with check (public.is_staff());
create policy academy_articles_staff_delete on public.academy_articles for delete to authenticated using (public.is_staff());

drop policy if exists academy_lessons_select_published on public.academy_lessons;
drop policy if exists academy_lessons_staff_all on public.academy_lessons;
create policy academy_lessons_public_select on public.academy_lessons for select to anon
using (published = true and exists (select 1 from public.academy_articles a where a.id = academy_lessons.article_id and a.published = true));
create policy academy_lessons_authenticated_select on public.academy_lessons for select to authenticated
using ((published = true and exists (select 1 from public.academy_articles a where a.id = academy_lessons.article_id and a.published = true)) or public.is_staff());
create policy academy_lessons_staff_insert on public.academy_lessons for insert to authenticated with check (public.is_staff());
create policy academy_lessons_staff_update on public.academy_lessons for update to authenticated using (public.is_staff()) with check (public.is_staff());
create policy academy_lessons_staff_delete on public.academy_lessons for delete to authenticated using (public.is_staff());

alter policy audit_admin_select on public.admin_audit_logs to authenticated;
alter policy audit_staff_insert on public.admin_audit_logs to authenticated;
alter policy reports_select_owner_staff on public.content_reports to authenticated;
alter policy reports_staff_update on public.content_reports to authenticated;
alter policy reports_verified_insert on public.content_reports to authenticated;

drop policy if exists comments_select_visible on public.forum_comments;
create policy comments_public_select_approved on public.forum_comments for select to anon
using (status = 'approved' and exists (select 1 from public.forum_posts p where p.id = forum_comments.post_id and p.status = 'approved'));
create policy comments_authenticated_select on public.forum_comments for select to authenticated
using ((status = 'approved' and exists (select 1 from public.forum_posts p where p.id = forum_comments.post_id and p.status = 'approved')) or author_id = (select auth.uid()) or public.is_staff());
alter policy comments_staff_update on public.forum_comments to authenticated;
alter policy comments_verified_insert_pending on public.forum_comments to authenticated;

drop policy if exists posts_select_visible on public.forum_posts;
create policy posts_public_select_approved on public.forum_posts for select to anon using (status = 'approved');
create policy posts_authenticated_select on public.forum_posts for select to authenticated using (status = 'approved' or author_id = (select auth.uid()) or public.is_staff());
alter policy posts_staff_update on public.forum_posts to authenticated;
alter policy posts_verified_insert_pending on public.forum_posts to authenticated;

drop policy if exists information_sources_admin_manage on public.information_sources;
alter policy information_sources_staff_select on public.information_sources to authenticated;
create policy information_sources_admin_insert on public.information_sources for insert to authenticated with check (public.is_admin());
create policy information_sources_admin_update on public.information_sources for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy information_sources_admin_delete on public.information_sources for delete to authenticated using (public.is_admin());

alter policy ingestion_runs_staff_select on public.ingestion_runs to authenticated;
alter policy moderation_actions_staff_insert on public.moderation_actions to authenticated;
alter policy moderation_actions_staff_select on public.moderation_actions to authenticated;

drop policy if exists news_comments_public_approved on public.news_comments;
create policy news_comments_public_select_approved on public.news_comments for select to anon using (status = 'approved');
create policy news_comments_authenticated_select on public.news_comments for select to authenticated
using (status = 'approved' or author_id = (select auth.uid()) or public.is_staff());
alter policy news_comments_staff_manage on public.news_comments to authenticated;
alter policy news_comments_verified_insert_pending on public.news_comments to authenticated;

alter policy news_items_public_approved on public.news_items to anon;
alter policy news_items_staff_select on public.news_items to authenticated
using (status = 'approved' or public.is_staff());

alter policy news_reactions_owner_delete on public.news_reactions to authenticated;
alter policy news_reactions_verified_insert on public.news_reactions to authenticated;
alter policy news_screening_events_staff_select on public.news_screening_events to authenticated;

drop policy if exists platform_downloads_public_verified on public.platform_downloads;
drop policy if exists platform_downloads_staff_manage on public.platform_downloads;
drop policy if exists platform_downloads_staff_select on public.platform_downloads;
create policy platform_downloads_public_verified on public.platform_downloads for select to anon
using (verification_status = 'verified' and (expires_at is null or expires_at > now()));
create policy platform_downloads_authenticated_select on public.platform_downloads for select to authenticated
using ((verification_status = 'verified' and (expires_at is null or expires_at > now())) or public.is_staff());
create policy platform_downloads_staff_insert on public.platform_downloads for insert to authenticated with check (public.is_staff());
create policy platform_downloads_staff_update on public.platform_downloads for update to authenticated using (public.is_staff()) with check (public.is_staff());
create policy platform_downloads_staff_delete on public.platform_downloads for delete to authenticated using (public.is_staff());

drop policy if exists evidence_select_public_staff on public.platform_evidence;
drop policy if exists evidence_staff_all on public.platform_evidence;
create policy evidence_public_select_verified on public.platform_evidence for select to anon
using (verification_status in ('corroborated','verified') and exists (select 1 from public.platforms p where p.id = platform_evidence.platform_id and p.published = true));
create policy evidence_authenticated_select on public.platform_evidence for select to authenticated
using ((verification_status in ('corroborated','verified') and exists (select 1 from public.platforms p where p.id = platform_evidence.platform_id and p.published = true)) or public.is_staff());
create policy evidence_staff_insert on public.platform_evidence for insert to authenticated with check (public.is_staff());
create policy evidence_staff_update on public.platform_evidence for update to authenticated using (public.is_staff()) with check (public.is_staff());
create policy evidence_staff_delete on public.platform_evidence for delete to authenticated using (public.is_staff());

alter policy platform_evidence_change_events_staff on public.platform_evidence_change_events to authenticated;
alter policy platform_evidence_monitor_runs_staff on public.platform_evidence_monitor_runs to authenticated;
alter policy platform_evidence_monitoring_staff on public.platform_evidence_monitoring to authenticated;
alter policy history_select_staff on public.platform_history to authenticated;

drop policy if exists observations_select_approved_staff on public.platform_observations;
create policy observations_public_select_approved on public.platform_observations for select to anon
using (status = 'approved' and exists (select 1 from public.platforms p where p.id = platform_observations.platform_id and p.published = true));
create policy observations_authenticated_select on public.platform_observations for select to authenticated
using ((status = 'approved' and exists (select 1 from public.platforms p where p.id = platform_observations.platform_id and p.published = true)) or public.is_staff());
alter policy observations_staff_update on public.platform_observations to authenticated;
alter policy observations_verified_insert on public.platform_observations to authenticated;

alter policy platform_profile_research_runs_staff on public.platform_profile_research_runs to authenticated;
alter policy platform_profile_research_state_staff on public.platform_profile_research_state to authenticated;
alter policy platform_regulatory_discovery_candidates_staff on public.platform_regulatory_discovery_candidates to authenticated;

drop policy if exists platform_regulatory_records_public_verified on public.platform_regulatory_records;
drop policy if exists platform_regulatory_records_staff_all on public.platform_regulatory_records;
create policy platform_regulatory_records_public_verified on public.platform_regulatory_records for select to anon
using (
  verification_status = 'verified'
  or (
    verification_status = 'corroborated'
    and record_status = 'active'
    and register_url ~* '^https://([a-z0-9-]+\.)*(fca\.org\.uk|cysec\.gov\.cy|mas\.gov\.sg|finanstilsynet\.dk|securities-administrators\.ca|bafin\.de|esma\.europa\.eu|regafi\.fr|knf\.gov\.pl|centralbank\.ie|fi\.se|finma\.ch|sec\.gov|afm\.nl|cnmv\.es|sfc\.hk|mfsa\.mt|asic\.gov\.au|dfsa\.ae|finanssivalvonta\.fi|data\.gov\.au|cftc\.gov)(/|$)'
  )
);
create policy platform_regulatory_records_authenticated_select on public.platform_regulatory_records for select to authenticated
using (
  public.is_staff()
  or verification_status = 'verified'
  or (
    verification_status = 'corroborated'
    and record_status = 'active'
    and register_url ~* '^https://([a-z0-9-]+\.)*(fca\.org\.uk|cysec\.gov\.cy|mas\.gov\.sg|finanstilsynet\.dk|securities-administrators\.ca|bafin\.de|esma\.europa\.eu|regafi\.fr|knf\.gov\.pl|centralbank\.ie|fi\.se|finma\.ch|sec\.gov|afm\.nl|cnmv\.es|sfc\.hk|mfsa\.mt|asic\.gov\.au|dfsa\.ae|finanssivalvonta\.fi|data\.gov\.au|cftc\.gov)(/|$)'
  )
);

drop policy if exists platform_regulatory_sources_public_read on public.platform_regulatory_sources;
drop policy if exists platform_regulatory_sources_staff_all on public.platform_regulatory_sources;
create policy platform_regulatory_sources_public_read on public.platform_regulatory_sources for select to anon using (source_status <> 'retired');
create policy platform_regulatory_sources_authenticated_select on public.platform_regulatory_sources for select to authenticated using (source_status <> 'retired' or public.is_staff());
create policy platform_regulatory_sources_staff_insert on public.platform_regulatory_sources for insert to authenticated with check (public.is_staff());
create policy platform_regulatory_sources_staff_update on public.platform_regulatory_sources for update to authenticated using (public.is_staff()) with check (public.is_staff());
create policy platform_regulatory_sources_staff_delete on public.platform_regulatory_sources for delete to authenticated using (public.is_staff());

drop policy if exists reviews_select_visible on public.platform_reviews;
create policy reviews_public_select_approved on public.platform_reviews for select to anon using (status = 'approved');
create policy reviews_authenticated_select on public.platform_reviews for select to authenticated
using (status = 'approved' or author_id = (select auth.uid()) or public.is_staff());
alter policy reviews_staff_update on public.platform_reviews to authenticated;
alter policy reviews_verified_insert on public.platform_reviews to authenticated;

drop policy if exists platforms_select_public_staff on public.platforms;
drop policy if exists platforms_staff_all on public.platforms;
create policy platforms_public_select on public.platforms for select to anon using (published = true);
create policy platforms_authenticated_select on public.platforms for select to authenticated using (published = true or public.is_staff());
create policy platforms_staff_insert on public.platforms for insert to authenticated with check (public.is_staff());
create policy platforms_staff_update on public.platforms for update to authenticated using (public.is_staff()) with check (public.is_staff());
create policy platforms_staff_delete on public.platforms for delete to authenticated using (public.is_staff());

alter policy profiles_select_self_staff on public.profiles to authenticated;

revoke execute on function public.is_staff() from public, anon;
grant execute on function public.is_staff() to authenticated;
revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;
revoke execute on function public.is_email_verified() from public, anon;
grant execute on function public.is_email_verified() to authenticated;
