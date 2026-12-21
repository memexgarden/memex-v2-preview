-- Local landing demo notes on the Decouple Media video (jM-b5-uD6jU).
-- Each note references a transcript range. The selector IDs match
-- mapUserTimedSelectorContentIdDeterministic, so the reader reuses them.
begin;

create temporary table demo_youtube_notes (
    position int,
    annotation_id uuid,
    selector_id uuid,
    start_time int,
    end_time int,
    quote text,
    note text
) on commit drop;

insert into demo_youtube_notes values
    (1, '083ca588-f0ec-595d-91da-e9030900066f', 'bb7a7377-d58d-51bc-87c9-3ba68312f32c', 230, 243,
     'and yet after 70 years of operating around 500 power reactors in over 30 countries we don''t have a single recorded case of a human dying from exposure to civilian nuclear waste',
     'The central safety claim: no recorded deaths from civilian nuclear waste in 70 years. It covers waste only, not reactor accidents.'),
    (2, '5b3c1706-3110-5256-be51-316b6f533e40', 'e66cf995-96e3-54fc-b4ad-cbc1409ac4c4', 391, 409,
     'of what you see here is reinforced concrete and steel and those two ingredients are key here because they make the difference between danger and risk because what''s inside these casks is still quite dangerous but the presence of all that steel and concrete means that I can stand here with zero risk to my health',
     'Danger and risk are different things. The fuel stays dangerous, but the shielding removes the exposure.'),
    (3, '451a233b-720c-5651-97b5-623f1f783530', '60b5ac3c-4da4-5b10-89ea-157c35e36af2', 443, 452,
     'the fuel will stay in those pools for 10 to 20 years at least here in Canada then the used fuel gets put into these dry casks right here',
     'Storage timeline: 10 to 20 years in a cooling pool, then dry casks. Later he says the fuel spends 50 to 100 years in casks before deep burial.'),
    (4, '87839d6f-be1c-504e-a9e3-78b4156e05e9', '92ee8718-e8c3-5c85-82cf-7040ab0b9450', 843, 849,
     'and after about A Thousand Years the only way for nuclear waste to harm you is if you eat it pulverize it and eat it',
     'Compare this with the 100,000 years in Into Eternity. Radioactivity falls exponentially, and the video says gamma radiation is basically gone after about 600 years.'),
    (5, 'df281414-6cbd-58e3-9a07-57b832cc4454', '6fcce075-1016-5096-8023-43889c45fe7a', 1178, 1222,
     'the measurements for hydraulic conductivities are measured down to 10 to the minus 14 meters per second always the same thing we end up with a minus 14 minus 15 meters per second range',
     'Check the math: at 10^-14 to 10^-15 m/s, water needs about 3 to 30 million years to move one meter, not billions as he says. Still far longer than the waste stays hazardous.'),
    (6, '404edfb7-9179-5d77-9348-adf986cc1379', '12416c47-01ca-5962-9f6c-23d6e31fb863', 1389, 1396,
     'but our current nuclear reactors only use one to two percent of the energy potential of the uranium fuel',
     'The case for reuse: most of the energy is still in the used fuel. Breeder reactors could use it, but they cost more and produce more plutonium (24:22).');

select public.save_annotation_with_relationships(
    p_user_id => page.user_id,
    p_annotation_id => annotation_id,
    p_annotation_metadata => jsonb_build_object(
        'text', note,
        'content', jsonb_build_object(
            'type', 'doc',
            'content', jsonb_build_array(
                jsonb_build_object(
                    'type', 'memex-reference',
                    'attrs', jsonb_build_object('contentId', selector_id)
                ),
                jsonb_build_object(
                    'type', 'paragraph',
                    'content', jsonb_build_array(jsonb_build_object('type', 'text', 'text', note))
                )
            )
        )
    ),
    p_new_selectors => jsonb_build_array(jsonb_build_object(
        'id', selector_id,
        'target_content_id', page.content_id,
        'metadata', jsonb_build_object(
            'selector_type', 'media_range',
            'target_id', page.content_id,
            'start_time', start_time,
            'end_time', end_time,
            'color', 1,
            'text', quote
        )
    )),
    p_relationships => jsonb_build_array(jsonb_build_object(
        'target_content_id', page.content_id, 'relationship_type', 'reference'
    ))
)
from demo_youtube_notes
cross join public.user_content_entities page
where page.user_id = '11111111-1111-4111-8111-111111111111'::uuid
  and page.content_id = 'aa8974e1-936a-5f44-a8f3-c4b5c9df5dc8'::uuid;

-- The notes are saved in one transaction. Space them so that they keep playback order.
update public.content_entities entity
set created_at = '2026-05-05 03:20:00+00'::timestamptz + notes.position * interval '1 minute'
from demo_youtube_notes notes
where entity.id = notes.annotation_id;

commit;
