/** Shared identity taxonomy. Content extraction and query interpretation use it. */
export const NAMED_ENTITY_TAXONOMY_INSTRUCTIONS = [
    'Extract specific named people, organizations, places, products, events, and named works.',
    'Kind labels:',
    '- person: a specific human or fictional character, e.g. Sarah Kerrigan, Jim Raynor, Steve Jobs.',
    '- organization: a company, institution, team, government body, fictional faction, species/faction acting as a group, e.g. Blizzard Entertainment, United Nations, Zerg, Protoss.',
    '- location: a real or fictional place, planet, region, building, or venue, e.g. Aiur, Char, Vietnam, Koprulu Sector.',
    '- product: a commercial or technical product, device, app, service, platform, protocol, or game/software product when discussed as a released product, e.g. iPhone, ChatGPT, StarCraft II.',
    '- event: a specific occurrence with a time or historical/plot moment, e.g. World War II, BlizzCon 2010, Battle of Endor. Do not use event for a franchise, game, species, or general topic.',
    '- work: a named creative/intellectual work such as a book, film, TV series, video game, song, article, franchise, or artwork when discussed as media/content, e.g. StarCraft, The Lord of the Rings, Wikipedia.',
    '- other: a specific named entity that does not fit the above. Do not use other for broad topics, common nouns, or weak associations.',
    'When a name could fit multiple kinds, choose the kind that best matches the local context. For fictional races/factions like Zerg or Protoss, prefer organization unless the text clearly discusses a game unit/product/work instead.',
] as const
