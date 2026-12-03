// The people a player can walk the casino floor as. Client-safe (no imports),
// shared by the profile's picker, GET/POST /api/profile/character, the casino
// floor and the database's CHECK constraint (a test keeps the two lists equal).
//
// Every character is a Mixamo character (https://www.mixamo.com) from its
// casual and everyday set. They share Mixamo's skeleton, so the floor's
// idle/walk/run clips (retarget.ts) fit all of them. Michelle ships with the
// site (public/models/player.glb). The others are added by downloading each
// one from Mixamo as FBX and running `npm run characters:add` (see
// scripts/addCharacters.ts), which writes public/models/characters/<id>.glb
// and lists it in public/models/characters/installed.json. Until a
// character's file is there, the picker shows it as not added yet and the
// floor uses Michelle.

export interface Character {
  /** Stored in player_characters.character_id. Lower case, no spaces. */
  id: string;
  /** As Mixamo names the character. */
  name: string;
  /** Where its model is served from. */
  modelUrl: string;
  /** Its head-and-shoulders picture for the profile's picker (scripts/characterPortraits.ts). */
  portraitUrl: string;
}

export const DEFAULT_CHARACTER_ID = 'michelle';

const portrait = (id: string) => `/models/characters/portraits/${id}.webp`;
const mixamo = (id: string, name: string): Character => ({ id, name, modelUrl: `/models/characters/${id}.glb`, portraitUrl: portrait(id) });

export const CHARACTERS: readonly Character[] = [
  { id: DEFAULT_CHARACTER_ID, name: 'Michelle', modelUrl: '/models/player.glb', portraitUrl: portrait(DEFAULT_CHARACTER_ID) },
  mixamo('adam', 'Adam'),
  mixamo('bryce', 'Bryce'),
  mixamo('david', 'David'),
  mixamo('elizabeth', 'Elizabeth'),
  mixamo('james', 'James'),
  mixamo('joe', 'Joe'),
  mixamo('josh', 'Josh'),
  mixamo('leonard', 'Leonard'),
  mixamo('louise', 'Louise'),
  mixamo('megan', 'Megan'),
  mixamo('remy', 'Remy'),
  mixamo('sophie', 'Sophie'),
  mixamo('suzie', 'Suzie'),
];

export function isCharacterId(value: unknown): value is string {
  return typeof value === 'string' && CHARACTERS.some((character) => character.id === value);
}

export function characterById(id: string | null | undefined): Character {
  return CHARACTERS.find((character) => character.id === id) ?? CHARACTERS[0];
}

/** The list of added characters' ids, written by scripts/addCharacters.ts. */
export const INSTALLED_CHARACTERS_URL = '/models/characters/installed.json';

/** Michelle is always there; the rest only once their file has been added. */
export function isInstalled(id: string, installed: readonly string[]): boolean {
  return id === DEFAULT_CHARACTER_ID || installed.includes(id);
}

/**
 * The character to draw on the floor: the player's pick if its model has
 * been added, otherwise Michelle, so a missing file never breaks the floor.
 */
export function characterToDraw(chosen: string | null | undefined, installed: readonly string[]): Character {
  const character = characterById(chosen);
  return isInstalled(character.id, installed) ? character : CHARACTERS[0];
}

/** Every character's model stands this tall on the floor, metres (Michelle's 1.55 m x 1.1). */
export const CHARACTER_HEIGHT_M = 1.7;
