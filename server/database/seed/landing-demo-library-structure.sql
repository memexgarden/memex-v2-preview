-- Local landing demo folders and saved views.
-- My Library lists only the tags that are members of a folder under "Root".
begin;

create temporary table demo_library_tags (
    tag_id uuid,
    name text,
    content_id uuid
) on commit drop;

-- Two items for each new tag. Keep tags sparse on the result cards.
insert into demo_library_tags values
    ('22222222-2222-4222-8222-222222222203', 'health', '16dec480-1192-538d-bee7-efe0ed437346'),
    ('22222222-2222-4222-8222-222222222203', 'health', '4d10c454-12e6-5e03-8930-ff44d4a390f1'),
    ('22222222-2222-4222-8222-222222222204', 'marketing', '5803a700-700c-5f46-9209-e7abbc4b8429'),
    ('22222222-2222-4222-8222-222222222204', 'marketing', 'f244efe9-a71a-5a3b-8a31-562d06aabcd0'),
    ('22222222-2222-4222-8222-222222222205', 'culture', '7154ecde-adbd-5a3b-8c92-4a58d08eb4f3'),
    ('22222222-2222-4222-8222-222222222205', 'culture', '2f442037-aa3d-5eb8-a43f-91e452f387e4');

insert into public.user_tags (id, user_id, name)
select distinct tag_id, '11111111-1111-4111-8111-111111111111'::uuid, name
from demo_library_tags
on conflict (id) do update set name = excluded.name;

insert into public.user_content_entity_tags (user_library_id, tag_id)
select library.id, tags.tag_id
from demo_library_tags tags
join public.user_content_entities library
  on library.content_id = tags.content_id
 and library.user_id = '11111111-1111-4111-8111-111111111111'::uuid
on conflict (user_library_id, tag_id) do nothing;

-- Root
--   Research
--     Science: science, research, health
--     AI: ai
--   Work: marketing
--   Inspiration: culture
insert into public.user_folders (id, user_id, name, parent_id, members)
values
    ('44444444-4444-4444-8444-444444444401', '11111111-1111-4111-8111-111111111111', 'Root', null,
     '[{"id": "44444444-4444-4444-8444-444444444402", "type": "folder", "position": 4294967296},
       {"id": "44444444-4444-4444-8444-444444444405", "type": "folder", "position": 8589934592},
       {"id": "44444444-4444-4444-8444-444444444406", "type": "folder", "position": 12884901888}]'),
    ('44444444-4444-4444-8444-444444444402', '11111111-1111-4111-8111-111111111111', 'Research',
     '44444444-4444-4444-8444-444444444401',
     '[{"id": "44444444-4444-4444-8444-444444444403", "type": "folder", "position": 4294967296},
       {"id": "44444444-4444-4444-8444-444444444404", "type": "folder", "position": 8589934592}]'),
    ('44444444-4444-4444-8444-444444444403', '11111111-1111-4111-8111-111111111111', 'Science',
     '44444444-4444-4444-8444-444444444402',
     '[{"id": "ff94b1a3-b400-54aa-9eb0-1d69eebf518f", "type": "tag", "position": 4294967296},
       {"id": "22222222-2222-4222-8222-222222222201", "type": "tag", "position": 8589934592},
       {"id": "22222222-2222-4222-8222-222222222203", "type": "tag", "position": 12884901888}]'),
    ('44444444-4444-4444-8444-444444444404', '11111111-1111-4111-8111-111111111111', 'AI',
     '44444444-4444-4444-8444-444444444402',
     '[{"id": "22222222-2222-4222-8222-222222222202", "type": "tag", "position": 4294967296}]'),
    ('44444444-4444-4444-8444-444444444405', '11111111-1111-4111-8111-111111111111', 'Work',
     '44444444-4444-4444-8444-444444444401',
     '[{"id": "22222222-2222-4222-8222-222222222204", "type": "tag", "position": 4294967296}]'),
    ('44444444-4444-4444-8444-444444444406', '11111111-1111-4111-8111-111111111111', 'Inspiration',
     '44444444-4444-4444-8444-444444444401',
     '[{"id": "22222222-2222-4222-8222-222222222205", "type": "tag", "position": 4294967296}]')
on conflict (id) do update set
    name = excluded.name,
    parent_id = excluded.parent_id,
    members = excluded.members;

-- The sidebar lists the newest view first.
create temporary table demo_library_views (
    position int,
    title text,
    description text,
    favicon text,
    expression jsonb
) on commit drop;

insert into demo_library_views values
    (1, 'Research papers', 'Every PDF in the library', '📄',
     '{"type": "contentType", "contentType": "pdf"}'),
    (2, 'Watch list', 'YouTube videos, Shorts and TikToks', '🎬',
     '{"type": "group", "operator": "OR", "children": [
         {"type": "contentType", "contentType": "youtube"},
         {"type": "contentType", "contentType": "youtubeShorts"},
         {"type": "contentType", "contentType": "tiktok"}]}'),
    (3, 'Science and health', 'Items tagged science, research or health', '🧪',
     '{"type": "group", "operator": "OR", "children": [
         {"type": "tag", "tagId": "ff94b1a3-b400-54aa-9eb0-1d69eebf518f"},
         {"type": "tag", "tagId": "22222222-2222-4222-8222-222222222201"},
         {"type": "tag", "tagId": "22222222-2222-4222-8222-222222222203"}]}');

select public.create_view_with_ai(
    p_user_id => '11111111-1111-4111-8111-111111111111'::uuid,
    p_title => title,
    p_description => description,
    p_favicon => favicon,
    p_editor_scope => jsonb_build_object(
        'version', 1,
        'expression', expression,
        'defaults', jsonb_build_object('sortBy', 'date-desc')
    )
)
from demo_library_views seed
where not exists (
    select 1 from public.views existing
    where existing.user_id = '11111111-1111-4111-8111-111111111111'::uuid
      and existing.title = seed.title
);

update public.views view_row
set created_at = '2026-12-01 09:00:00+00'::timestamptz - seed.position * interval '1 minute'
from demo_library_views seed
where view_row.user_id = '11111111-1111-4111-8111-111111111111'::uuid
  and view_row.title = seed.title;

commit;
