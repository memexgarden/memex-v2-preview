export const LIBRARY_INVALIDATION_TRIGGERS_READY_SQL = `
            SELECT NOT EXISTS (
                SELECT 1 FROM (VALUES
                    ('user_content_entities', 'user_content_entities_bump_library_version_insert'),
                    ('user_content_entities', 'user_content_entities_bump_library_version_update'),
                    ('user_content_entities', 'user_content_entities_bump_library_version_delete'),
                    ('user_content_entity_tags', 'search_tag_invalidation'),
                    ('user_tags', 'search_tag_invalidation'),
                    ('views', 'search_view_access_invalidation'),
                    ('shared_resources', 'search_view_access_invalidation'),
                    ('shared_resource_grants', 'search_view_access_invalidation'),
                    ('view_read_states', 'search_view_access_invalidation')
                ) AS expected(relation, name)
                WHERE NOT EXISTS (
                    SELECT 1 FROM pg_catalog.pg_trigger t
                    WHERE t.tgrelid = to_regclass('public.' || expected.relation)
                      AND t.tgname = expected.name AND t.tgenabled IN ('O', 'A')
                )
            ) AS ready
        `;
