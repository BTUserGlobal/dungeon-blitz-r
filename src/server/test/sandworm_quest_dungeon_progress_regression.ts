/**
 * Regression test for issue #753 — SandWorm kills on Ancient Unrest's normal route must
 * progress "It's Snot a Problem" even when the corpse never emits a later 0x0D destroy.
 */
import { strict as assert } from 'assert';
import * as path from 'path';
import { GlobalState } from '../core/GlobalState';
import { GameData } from '../core/GameData';
import { EntityState, EntityTeam } from '../core/Entity';
import { LevelConfig } from '../core/LevelConfig';
import { MissionLoader } from '../data/MissionLoader';
import { MissionID } from '../data/runtime';
import { LevelHandler } from '../handlers/LevelHandler';
import { BitBuffer } from '../network/protocol/bitBuffer';

type SentPacket = { id: number; payload: Buffer };

const DUNGEON = 'AC_Mission1';
const ENTITY_ID = 75301;

function ensureDataLoaded(): void {
    const dataDir = path.resolve(__dirname, '../data');
    if (!LevelConfig.has(DUNGEON)) LevelConfig.load(dataDir);
    if (Object.keys(GameData.ENTTYPES).length === 0) GameData.load(dataDir);
    if (!MissionLoader.getMissionDef(MissionID.CollectWormGlands)) MissionLoader.load(dataDir);
}

function buildDeadStatePayload(entityId: number): Buffer {
    const bb = new BitBuffer(false);
    bb.writeMethod4(entityId);
    bb.writeMethod45(0);
    bb.writeMethod45(0);
    bb.writeMethod45(0);
    bb.writeMethod6(EntityState.DEAD, 2);
    bb.writeMethod15(false); // left
    bb.writeMethod15(false); // running
    bb.writeMethod15(false); // jumping
    bb.writeMethod15(false); // dropping
    bb.writeMethod15(false); // backpedal
    bb.writeMethod15(false); // airborne
    return bb.toBuffer();
}

async function main(): Promise<void> {
    ensureDataLoaded();

    const character = {
        name: 'SandwormQuestRegression',
        level: 25,
        CurrentLevel: { name: DUNGEON, x: 100, y: 200 },
        missions: {
            [String(MissionID.CollectWormGlands)]: {
                state: 1,
                currCount: 0
            }
        }
    };
    const sentPackets: SentPacket[] = [];
    const client: any = {
        token: 753,
        userId: 0,
        playerSpawned: true,
        currentLevel: DUNGEON,
        levelInstanceId: 'issue-753',
        currentRoomId: 1,
        clientEntID: 9001,
        character,
        characters: [character],
        entities: new Map<number, any>(),
        knownEntityIds: new Set<number>(),
        entityIdAliases: new Map<number, number>(),
        triggeredLevelStates: new Set<string>(),
        startedRoomIds: new Set<number>(),
        sentPackets,
        send(id: number, payload: Buffer) {
            sentPackets.push({ id, payload: Buffer.from(payload) });
        },
        sendBitBuffer(id: number, bb: BitBuffer) {
            sentPackets.push({ id, payload: bb.toBuffer() });
        }
    };
    const scope = `${DUNGEON}#${client.levelInstanceId}`;
    const sandworm = {
        id: ENTITY_ID,
        name: 'SandWorm',
        isPlayer: false,
        team: EntityTeam.ENEMY,
        clientSpawned: true,
        entState: EntityState.ACTIVE,
        dead: false,
        destroyed: false,
        // Reproduce the bug: the server's derived/partially tracked pool remains positive when
        // Flash reports the authored death transition.
        maxHp: 12_000,
        hp: 3_000,
        x: 500,
        y: 300,
        v: 0,
        roomId: 1
    };

    client.entities.set(ENTITY_ID, sandworm);
    GlobalState.sessionsByToken.set(client.token, client);
    GlobalState.levelEntities.set(scope, new Map([[ENTITY_ID, sandworm]]));

    LevelHandler.handleEntityIncrementalUpdate(client, buildDeadStatePayload(ENTITY_ID));
    await new Promise<void>((resolve) => setImmediate(resolve));

    const mission = character.missions[String(MissionID.CollectWormGlands)];
    assert.equal(mission.currCount, 1, 'a normal-route SandWorm DEAD state must add one gland');
    assert.equal(mission.state, 1, 'one of fifteen glands keeps the mission in progress');
    assert.equal(sandworm.hp, 0, 'the accepted quest-mob death must converge canonical HP to zero');
    assert.equal(sandworm.entState, EntityState.DEAD, 'the accepted quest mob must remain dead');
    assert.ok(
        sentPackets.some((packet) => packet.id === 0x83),
        'the client must receive an immediate mission progress packet'
    );

    const unrelatedId = ENTITY_ID + 1;
    const unrelatedEnemy = {
        ...sandworm,
        id: unrelatedId,
        name: 'GoblinBrute',
        hp: 3_000,
        dead: false,
        destroyed: false,
        entState: EntityState.ACTIVE,
        questDefeatProcessed: false
    };
    client.entities.set(unrelatedId, unrelatedEnemy);
    GlobalState.levelEntities.get(scope)?.set(unrelatedId, unrelatedEnemy);

    LevelHandler.handleEntityIncrementalUpdate(client, buildDeadStatePayload(unrelatedId));
    await new Promise<void>((resolve) => setImmediate(resolve));

    assert.equal(mission.currCount, 1, 'a non-SandWorm death must not advance the gland mission');
    assert.equal(unrelatedEnemy.hp, 3_000, 'a non-matching positive-HP enemy keeps the alive correction');
    assert.equal(unrelatedEnemy.entState, EntityState.ACTIVE, 'the mission exception must not accept unrelated deaths');

    console.log('sandworm_quest_dungeon_progress_regression: ok');
}

void main().catch((error) => {
    console.error(error);
    process.exit(1);
});
