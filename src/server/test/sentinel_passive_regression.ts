/**
 * Regression test for the Sentinel passive (issues #670, #726).
 *
 * The passive -- "0.1% of your maximum Health is converted into Attack" -- is applied
 * server-side on every hit a Sentinel lands on a hostile
 * (CombatHandler.getSentinelMaxHpBonus). It is a stat conversion, not a flat per-hit
 * add: Attack is the client's number (it reports it in packet 0xFC as meleeDamage) and
 * a hit is the power's BaseDamageMult times Attack, so the hit is multiplied by
 * (rate * maxHP) / Attack. That lands the number a bigger Attack would have produced,
 * and it carries each power's own multiplier the way a stat does.
 *
 * What this locks in: the rate, the class gate, that every power is covered rather than
 * a melee subset, that the bonus scales with the power's multiplier, and where Attack is
 * read from. Attack lives on the player's entity records, and those are rebuilt on every
 * level change, door hand-off and respawn -- so a hit can arrive while both copies are
 * fresh objects with no stats on them. CommandHandler also writes it onto the session
 * (authoritativeAttack), which outlives that, and the conversion falls back to it.
 *
 * Earlier shapes of this passive, for whoever reads the git history: a flat add on
 * ConcussionBolt, then a flat add on the six weapon melee swings plus a Defense term.
 * Both are gone -- "converted into attack" names one stat and no subset of powers.
 *
 * The display twin of this test is the client patch
 * patch-dungeonblitz-sentinel-passive-display.ts, which shows the same bonus in the
 * damage floaters; the rate and the formula there must agree with the ones here.
 */
import * as path from 'path';
import { CombatHandler } from '../handlers/CombatHandler';
import { GameData } from '../core/GameData';
import { LevelConfig } from '../core/LevelConfig';
import { MasterClassID } from '../core/Enums';

const dataDir = path.resolve(__dirname, '..', 'data');
LevelConfig.load(dataDir);
GameData.load(dataDir);

// The level-50 Paladin reference numbers the passive is measured against: about 122k max
// HP against a basic swing of 5,264, which is BaseDamageMult 1.0 times Attack.
const MAX_HP = 122_000;
const ATTACK = 5_264;
const HIT = 5_264;

interface SessionOptions {
    masterClass?: number;
    maxHp?: number;
    entityStats?: boolean;
    sessionStats?: boolean;
}

function sentinelSession({
    masterClass = MasterClassID.Sentinel,
    maxHp = MAX_HP,
    entityStats = true,
    sessionStats = true
}: SessionOptions = {}): any {
    const localEntity: any = { id: 5 };
    if (entityStats) {
        localEntity.meleeDamage = ATTACK;
    }
    return {
        token: 'sentinel-test',
        character: { name: 'Testinel', MasterClass: masterClass, CurrentLevel: { name: 'AC_Mission1', x: 0, y: 0 } },
        clientEntID: 5,
        entities: new Map<number, any>([[5, localEntity]]),
        authoritativeMaxHp: maxHp,
        authoritativeAttack: sessionStats ? ATTACK : 0,
        authoritativeExpertise: 0
    };
}

const getBonus = (session: any, sourceEntity: any, damage: number): number =>
    (CombatHandler as any).getSentinelMaxHpBonus(session, sourceEntity, damage) as number;

const expected = Math.round(HIT * 0.001 * (MAX_HP / ATTACK));

const assertions: Array<[string, () => boolean]> = [
    [
        'the max-HP-to-Attack rate is 0.1%',
        () => (CombatHandler as any).SENTINEL_MAX_HP_TO_ATTACK_RATE === 0.001
    ],
    [
        'a basic swing converts 0.1% of max HP into Attack',
        () => getBonus(sentinelSession(), { meleeDamage: ATTACK }, HIT) === expected
    ],
    [
        'the reference numbers put that at 122 damage on a 5,264 swing',
        () => expected === 122
    ],
    [
        'the bonus scales with the power multiplier, the way Attack does',
        () => getBonus(sentinelSession(), { meleeDamage: ATTACK }, HIT * 3) === 3 * expected
    ],
    [
        'more max HP is more damage, point for point',
        () => getBonus(sentinelSession({ maxHp: MAX_HP + 10_000 }), { meleeDamage: ATTACK }, HIT)
            === Math.round(HIT * 0.001 * ((MAX_HP + 10_000) / ATTACK))
    ],
    [
        'Attack from the session covers a hit whose entity copies are blank',
        () => getBonus(sentinelSession({ entityStats: false }), {}, HIT) === expected
    ],
    [
        'a Sentinel who never sent 0xFC gets nothing (and no NaN)',
        () => getBonus(sentinelSession({ entityStats: false, sessionStats: false }), {}, HIT) === 0
    ],
    [
        'a zero max HP pays nothing rather than dividing by it',
        () => getBonus(sentinelSession({ maxHp: 0 }), { meleeDamage: ATTACK }, HIT) === 0
    ],
    [
        'a Justicar gets nothing from the Sentinel passive',
        () => getBonus(sentinelSession({ masterClass: MasterClassID.Justicar }), { meleeDamage: ATTACK }, HIT) === 0
    ],
    [
        'a Templar gets nothing from the Sentinel passive',
        () => getBonus(sentinelSession({ masterClass: MasterClassID.Templar }), { meleeDamage: ATTACK }, HIT) === 0
    ],
    [
        'a player with no discipline gets nothing',
        () => getBonus(sentinelSession({ masterClass: MasterClassID.None }), { meleeDamage: ATTACK }, HIT) === 0
    ],
    [
        'a non-damaging hit gets no passive',
        () => getBonus(sentinelSession(), { meleeDamage: ATTACK }, 0) === 0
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
    console.error(`${failed}/${assertions.length} sentinel passive assertions failed`);
    process.exit(1);
}
console.log(`[regression] sentinel passive: ${assertions.length} assertions passed`);
