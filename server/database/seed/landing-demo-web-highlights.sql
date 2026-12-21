-- Local landing demo highlights for Meditations on Moloch.
-- The summary selectors above are indexing chunks. Save the five reader
-- highlights with stable IDs and the same relationships as a regular note.
with highlights (annotation_id, selector_id, quote, note) as (
    values
        ('ccdc7dbc-91ae-5759-b125-8712749cdd7a'::uuid, '8e45a922-97cb-558b-9bf4-c576aaaca523'::uuid,
         'Allen Ginsberg’s famous poem on Moloch:',
         'Look for other ways writers turn an abstract problem into a character.'),
        ('1092e05e-3113-5938-abb9-35b14987daf9'::uuid, '4c7e7af7-c4f0-59a8-b0cd-7f45f4063617'::uuid,
         'Moloch whose mind is pure machinery!', null),
        ('fcad971e-553c-5d3c-99a9-183ad987aa18'::uuid, 'd65579e8-135c-59be-b868-90332372ed97'::uuid,
         'The implicit question is – if everyone hates the current system, who perpetuates it?',
         'Who would have to move first, and what would it cost them?'),
        ('5b03df2a-b6d3-53dd-93da-559af18e395b'::uuid, 'd46fb095-dc4c-5b42-8929-a58919a56bba'::uuid,
         'Every single citizen hates the system, but for lack of a good coordination mechanism it endures.', null),
        ('dc90972f-b9db-5ffa-b945-28950fbabd94'::uuid, '6dc74a66-0911-533d-a10b-f1361752d5ae'::uuid,
         'From within the system, each individual step taken might be rational.',
         'The dollar auction makes this concrete. Each bid protects the last one.')
)
select public.save_annotation_with_relationships(
    p_user_id => page.user_id,
    p_annotation_id => annotation_id,
    p_annotation_metadata => jsonb_build_object(
        'text', coalesce(note, ''),
        'content', jsonb_build_object(
            'type', 'doc',
            'content', jsonb_build_array(jsonb_build_object(
                'type', 'memex-reference',
                'attrs', jsonb_build_object('contentId', selector_id)
            )) || case when note is null then '[]'::jsonb else
                jsonb_build_array(jsonb_build_object(
                    'type', 'paragraph',
                    'content', jsonb_build_array(jsonb_build_object('type', 'text', 'text', note))
                ))
            end
        )
    ),
    p_new_selectors => jsonb_build_array(jsonb_build_object(
        'id', selector_id,
        'target_content_id', page.content_id,
        'metadata', jsonb_build_object('selector_type', 'text_selector', 'quote', quote, 'color', 1)
    )),
    p_relationships => jsonb_build_array(jsonb_build_object(
        'target_content_id', page.content_id, 'relationship_type', 'reference'
    ))
)
from highlights
cross join public.user_content_entities page
where page.user_id = '11111111-1111-4111-8111-111111111111'::uuid
  and page.content_id = '2e662ff2-5b94-5e7c-b3c7-9e7823d2cd49'::uuid;
