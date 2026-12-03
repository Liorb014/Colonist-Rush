import { describe, expect, it } from 'vitest';
import { botStep } from '../src/game/ai';
import { Game, GameError, resCount } from '../src/game/game';
import { type Action, type PlayerSetup } from '../src/game/types';

const players = (bots: boolean[]): PlayerSetup[] =>
  bots.map((isBot, i) => ({ name: `P${i}`, color: '#fff', isBot }));

/** A game past setup, with player 0 to move in the main phase. */
function midGame(seed = 3): Game {
  const game = new Game({ players: players([true, true, true]), seed });
  while (game.phase === 'setup') botStep(game);
  for (const p of game.players) p.isBot = false;
  game.current = 0;
  game.phase = 'main';
  game.hasRolled = true;
  return game;
}

describe('apply: who may do what', () => {
  it('rejects moves from players whose turn it is not', () => {
    const game = new Game({ players: players([false, false]), seed: 1 });
    const other = 1 - game.current;
    expect(() => game.apply(other, { type: 'placeSetupOutpost', vertex: 0 })).toThrow(GameError);
    expect(() => game.apply(game.current, { type: 'placeSetupOutpost', vertex: 0 })).not.toThrow();
  });

  it('rejects malformed input without crashing', () => {
    const game = new Game({ players: players([false, false]), seed: 1 });
    const p = game.current;
    const bad: unknown[] = [
      null,
      {},
      { type: 'nope' },
      { type: 'placeSetupOutpost', vertex: -1 },
      { type: 'placeSetupOutpost', vertex: 1.5 },
      { type: 'placeSetupOutpost', vertex: '3' },
      { type: 'placeSetupOutpost', vertex: 9999 },
      { type: 'bankTrade', give: 'gold', get: 'iron' },
      { type: 'playCard', card: '__proto__' },
      { type: 'discard', resources: { timber: -2 } },
    ];
    for (const a of bad) expect(() => game.apply(p, a as Action)).toThrow(GameError);
    expect(() => game.apply(99, { type: 'roll' })).toThrow(GameError);
  });

  it('lets anyone over the limit discard on a 7, but only for themselves', () => {
    const game = midGame();
    game.phase = 'roll';
    game.hasRolled = false;
    game.players[1].hand.timber += 8;
    game.bank.timber -= 8;
    game.roll([3, 4]);
    expect(game.phase).toBe('discard');
    const need = game.pendingDiscard[1];
    expect(() => game.apply(2, { type: 'discard', resources: { timber: need } })).toThrow(GameError);
    game.apply(1, { type: 'discard', resources: { timber: need } });
    expect(game.pendingDiscard[1]).toBe(0);
  });
});

describe('trade offers', () => {
  it('runs offer, responses and confirmation', () => {
    const game = midGame();
    const [a, b, c] = game.players;
    a.hand = { timber: 2, clay: 0, fiber: 0, grain: 0, iron: 0 };
    b.hand = { timber: 0, clay: 0, fiber: 0, grain: 0, iron: 1 };
    c.hand = { timber: 0, clay: 0, fiber: 0, grain: 0, iron: 0 };

    game.apply(0, { type: 'offerTrade', give: { timber: 2 }, get: { iron: 1 } });
    expect(game.tradeOffer?.responses).toEqual([null, null, null]);

    // C has no iron so cannot accept; B can.
    expect(() => game.apply(2, { type: 'respondTrade', accept: true })).toThrow(GameError);
    game.apply(2, { type: 'respondTrade', accept: false });
    game.apply(1, { type: 'respondTrade', accept: true });
    expect(() => game.apply(0, { type: 'confirmTrade', with: 2 })).toThrow(GameError);
    expect(() => game.apply(1, { type: 'confirmTrade', with: 1 })).toThrow(GameError);

    game.apply(0, { type: 'confirmTrade', with: 1 });
    expect(a.hand.timber).toBe(0);
    expect(a.hand.iron).toBe(1);
    expect(b.hand.timber).toBe(2);
    expect(b.hand.iron).toBe(0);
    expect(game.tradeOffer).toBeNull();
  });

  it('closes the offer when the turn ends', () => {
    const game = midGame();
    game.players[0].hand.grain = 1;
    game.apply(0, { type: 'offerTrade', give: { grain: 1 }, get: { clay: 1 } });
    game.apply(0, { type: 'endTurn' });
    expect(game.tradeOffer).toBeNull();
  });

  it('bots answer offers from humans', () => {
    const game = midGame();
    game.players[1].isBot = true;
    game.players[2].isBot = true;
    game.players[0].hand = { timber: 3, clay: 0, fiber: 0, grain: 0, iron: 0 };
    game.apply(0, { type: 'offerTrade', give: { timber: 3 }, get: { iron: 1 } });
    botStep(game);
    botStep(game);
    expect(game.tradeOffer!.responses[1]).not.toBeNull();
    expect(game.tradeOffer!.responses[2]).not.toBeNull();
  });
});

describe('snapshots', () => {
  it('hides opponents hands, cards and the deck, but keeps their counts', () => {
    const game = midGame();
    game.players[1].hand = { timber: 1, clay: 2, fiber: 0, grain: 0, iron: 3 };
    game.players[1].cards = ['landmark', 'scout'];
    const snap = JSON.parse(JSON.stringify(game.snapshot(0)));
    const them = snap.players[1];
    expect(resCount(them.hand)).toBe(0);
    expect(them.cards).toEqual([]);
    expect(them.handCount).toBe(6);
    expect(them.cardCount).toBe(2);
    expect(snap.players[0].hand).toEqual(game.players[0].hand);
    expect(snap).not.toHaveProperty('deck');
    expect(snap.deckCount).toBe(game.deck.length);
    expect(JSON.stringify(snap)).not.toContain('landmark');
  });

  it('rebuilds a client copy that answers the same questions', () => {
    const game = midGame(8);
    const board = JSON.parse(JSON.stringify(game.board));
    const mirror = Game.fromSnapshot(board, JSON.parse(JSON.stringify(game.snapshot(0))));
    expect(mirror.validRoadSpots(0)).toEqual(game.validRoadSpots(0));
    expect(mirror.validOutpostSpots(0)).toEqual(game.validOutpostSpots(0));
    expect(mirror.publicVp(1)).toBe(game.publicVp(1));
    expect(mirror.deckSize).toBe(game.deckSize);
    expect(mirror.stealTargets()).toEqual(game.stealTargets());
    expect(mirror.vp(0)).toBe(game.vp(0));
  });

  it('reveals everything once the game is over', () => {
    const game = midGame();
    game.players[2].cards = ['landmark'];
    game.phase = 'over';
    expect(game.snapshot(0).players[2].cards).toEqual(['landmark']);
  });
});
