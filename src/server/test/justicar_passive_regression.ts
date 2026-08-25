/**
 * Regression test for the Justicar passive (issue #670).
 *
 * The passive -- "5% of your Expertise is added to your Attack" -- is applied
 * server-side on every hit a Justicar lands on a hostile
 * (CombatHandler.getJusticarExpertiseBonus). It is expressed as a share of the hit
 * rather than as a stat, because Attack and Expertise are the client's numbers: it
 * reports them on packet 0xFC as meleeDamage and magicDamage, and a hit is the
 * power's BaseDamageMult times Attack, so scaling the hit by Expertise/Attack lands
 * the same number adding 5% of Expertise to Attack would have.
 *
 * What this locks in is where those two stats are read from. They live on the
 * player's entity records, and an entity record is rebuilt on every level change,
 * door hand-off and respawn -- so a hit can arrive while both copies are fresh
 * objects with no stats on them, and the passive then pays nothing and says nothing.
 * That is what "the Justicar passive does not work" looked like. CommandHandler now
 * also writes the pair onto the session (authoritativeAttack / authoritativeExpertise),
 * which outlives all of that, and the bonus falls back to it.
 */
import * as path from 'path';
import { CombatHandler } from '../handlers/CombatHandler';
import { GameData } from '../core/GameData';
import { LevelConfig } from '../core/LevelConfig';
import { MasterClassID } from '../core/Enums';

const dataDir = path.resolve(__dirname, '..', 'data');
LevelConfig.load(dataDir);
GameData.load(dataDir);

// A level-50 Justicar: Attack and Expertise off the same gear tables the Sentinel
// reference numbers come from.
const ATTACK = 5_264;
const EXPERTISE = 4_100;
const HIT = 5_264;

interface SessionOptions {
    masterClass?: number;
    entityStats?: boolean;
    sessionStats?: boolean;
}

function justicarSession({
    masterClass = MasterClassID.Justicar,
    entityStats = true,
    sessionStats = true
}: SessionOptions = {}): any {
    const localEntity: any = { id: 7 };
    if (entityStats) {
        localEntity.meleeDamage = ATTACK;
        localEntity.magicDamage = EXPERTISE;
    }
    return {
        token: 'justicar-test',
        character: { name: 'Testicar', MasterClass: masterClass },
        clientEntID: 7,
        entities: new Map<number, any>([[7, localEntity]]),
        authoritativeAttack: sessionStats ? ATTACK : 0,
        authoritativeExpertise: sessionStats ? EXPERTISE : 0
    };
}

const getBonus = (session: any, sourceEntity: any, damage: number): number =>
    (CombatHandler as any).getJusticarExpertiseBonus(session, sourceEntity, damage) as number;

const expected = Math.round(HIT * 0.05 * (EXPERTISE / ATTACK));

const assertions: Array<[string, () => boolean]> = [
    [
        'the Expertise-to-Attack rate is 5%',
        () => (CombatHandler as any).JUSTICAR_EXPERTISE_TO_ATTACK_RATE === 0.05
    ],
    [
        'a hit with stats on the level entity pays 5% of Expertise',
        () => getBonus(justicarSession(), { meleeDamage: ATTACK, magicDamage: EXPERTISE }, HIT) === expected
    ],
    [
        'a hit with stats only on the session entity pays the same',
        () => getBonus(justicarSession(), {}, HIT) === expected
    ],
    [
        'a hit with both entity copies blank falls back to the session stats',
        () => getBonus(justicarSession({ entityStats: false }), {}, HIT) === expected
    ],
    [
        'a Justicar who never sent 0xFC gets nothing (and no NaN)',
        () => getBonus(justicarSession({ entityStats: false, sessionStats: false }), {}, HIT) === 0
    ],
    [
        'a Sentinel gets nothing from the Justicar passive',
        () => getBonus(justicarSession({ masterClass: MasterClassID.Sentinel }), {}, HIT) === 0
    ],
    [
        'a Templar gets nothing from the Justicar passive',
        () => getBonus(justicarSession({ masterClass: MasterClassID.Templar }), {}, HIT) === 0
    ],
    [
        'a non-damaging hit gets no passive',
        () => getBonus(justicarSession(), {}, 0) === 0
    ],
    [
        'the bonus scales with the hit',
        () => getBonus(justicarSession(), {}, HIT * 2) === Math.round(HIT * 2 * 0.05 * (EXPERTISE / ATTACK))
    ]
];

let failed = 0;
for (const [name, check] of assertions) {
    if (!check()) {
        failed += 1;
        console.error(`FAIL: ${name}`);
    } else {
        console.log(`ok: ${name}`);
    }
}

if (failed > 0) {
    console.error(`${failed}/${assertions.length} justicar passive assertions failed`);
    process.exit(1);
}
console.log(`[regression] justicar passive: ${assertions.length} assertions passed`);
