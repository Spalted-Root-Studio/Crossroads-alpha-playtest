import { describe, expect, it } from 'vitest';
import { apply, legalCommands, segKey } from '../src/engine';
import { P, fixture, roster, run } from './helpers';

const activate = (characterId: string) => ({ type: 'activate', characterId }) as const;

describe('turn sequence (Rulebook §Turn Sequence)', () => {
  it('Move then Dash, then Exhaust and Restore another character', () => {
    let g = fixture({ status: { c1: 'exhausted' } });
    g = run(g, activate('c0'), { type: 'move', to: P(1, 1) }, { type: 'dash', to: P(2, 2) });
    expect(g.phase).toBe('restore');
    expect(g.characters.c0).toMatchObject({ pos: P(2, 2), status: 'exhausted' });
    expect(legalCommands(g)).toEqual([{ type: 'restore', characterId: 'c1' }, { type: 'skipRestore' }]);
    g = run(g, { type: 'restore', characterId: 'c1' });
    expect(g.characters.c1!.status).toBe('ready');
    expect(g.currentPlayer).toBe(1);
    expect(g.turn).toBe(2);
  });

  it('allows Choose before Move', () => {
    const g = run(fixture(), activate('c0'), { type: 'dash', to: P(1, 1) }, { type: 'move', to: P(2, 2) });
    expect(g.characters.c0!.pos).toBe(P(2, 2));
    expect(g.phase).toBe('turn'); // c0 itself is not restorable and nothing else is exhausted
  });

  it('the ordinary Move is optional (confirmed ruling)', () => {
    let g = run(fixture(), activate('c0'), { type: 'shortRest' });
    expect(g.phase).toBe('activation');
    expect(legalCommands(g)).toContainEqual({ type: 'endActivation' });
    g = run(g, { type: 'endActivation' });
    expect(g.characters.c0).toMatchObject({ pos: P(0, 0), status: 'ready' });
  });

  it('cannot move twice or choose twice', () => {
    const g = run(fixture(), activate('c0'), { type: 'move', to: P(1, 1) });
    expect(() => apply(g, { type: 'move', to: P(2, 2) })).toThrow(/Already moved/);
    const h = run(fixture(), activate('c0'), { type: 'shortRest' });
    expect(() => apply(h, { type: 'dash', to: P(1, 1) })).toThrow(/already chosen/);
  });

  it('Short Rest skips Exhaust but Restore still happens', () => {
    const g = run(fixture({ status: { c1: 'exhausted' } }), activate('c0'), { type: 'shortRest' }, { type: 'move', to: P(1, 0) });
    expect(g.characters.c0!.status).toBe('ready');
    expect(g.phase).toBe('restore');
  });

  it('never restores the character just activated; no eligible character means no restoration', () => {
    const g = run(fixture(), activate('c0'), { type: 'move', to: P(1, 1) }, { type: 'dash', to: null });
    expect(g.characters.c0!.status).toBe('exhausted');
    expect(g.phase).toBe('turn');
    expect(g.currentPlayer).toBe(1);
  });

  it('lets a player skip an eligible Restore and pass without changing the exhausted character', () => {
    const waiting = run(fixture({ status: { c1: 'exhausted' } }), activate('c0'), { type: 'shortRest' }, { type: 'endActivation' });
    expect(legalCommands(waiting)).toEqual([{ type: 'restore', characterId: 'c1' }, { type: 'skipRestore' }]);
    const next = apply(waiting, { type: 'skipRestore' });
    expect(next.state.characters.c1!.status).toBe('exhausted');
    expect(next.state.currentPlayer).toBe(1);
    expect(next.state.turn).toBe(2);
    expect(next.events.some((event) => event.type === 'skipRestore')).toBe(true);
    expect(() => apply(next.state, { type: 'skipRestore' })).toThrow(/restoration choice/);
  });

  it('only ready characters can be activated', () => {
    const g = fixture({ status: { c0: 'exhausted', c1: 'eliminated' } });
    expect(() => apply(g, activate('c0'))).toThrow();
    expect(() => apply(g, activate('c1'))).toThrow();
    expect(legalCommands(g).map((c) => (c as { characterId: string }).characterId)).toEqual(['c2', 'c3', 'c4', 'c5']);
  });

  it('skips to Restore (any exhausted character) when no character is ready (ruling 3)', () => {
    const solo = fixture({ status: { c1: 'eliminated', c2: 'eliminated', c3: 'eliminated', c4: 'eliminated', c5: 'eliminated' } });
    const s2 = run(solo, activate('c0'), { type: 'noAction' }, { type: 'endActivation' });
    expect(s2.currentPlayer).toBe(1);
    expect(s2.phase).toBe('restore');
    expect(s2.log.some((e) => e.type === 'blockedTurn')).toBe(true);
    // In a skipped turn there is no activated character, so the one just exhausted last turn is eligible.
    expect(legalCommands(s2)).toEqual([{ type: 'restore', characterId: 'c0' }, { type: 'skipRestore' }]);
    const skipped = run(s2, { type: 'skipRestore' });
    expect(skipped.currentPlayer).toBe(0);
    expect(skipped.phase).toBe('restore');
    expect(skipped.characters.c0!.status).toBe('exhausted');
    const s3 = run(s2, { type: 'restore', characterId: 'c0' });
    expect(s3.currentPlayer).toBe(0);
    expect(s3.phase).toBe('turn');
  });

  const gone = { c2: 'eliminated', c3: 'eliminated', c4: 'eliminated', c5: 'eliminated' } as const;
  const boxC0 = ['0-1', '0-9', '0-10'];
  const boxC1 = [segKey(P(8, 0), P(7, 0)), segKey(P(8, 0), P(8, 1)), segKey(P(8, 0), P(7, 1))];

  it('skips to Restore when ready characters exist but none can move or take a legal Action (ruling 27)', () => {
    const g = fixture({ positions: { c1: P(8, 0) }, status: gone, barriers: boxC1 });
    const s2 = run(g, activate('c0'), { type: 'noAction' }, { type: 'endActivation' });
    expect(s2.characters.c1!.status).toBe('ready');
    expect(s2.currentPlayer).toBe(1);
    expect(s2.phase).toBe('restore');
    expect(s2.log.some((e) => e.type === 'blockedTurn')).toBe(true);
    expect(legalCommands(s2)).toEqual([{ type: 'restore', characterId: 'c0' }, { type: 'skipRestore' }]);
  });

  it('ends as a deadlock, scored normally (ruling 29), once a full round passes with nothing to move, act on or restore', () => {
    const g = fixture({ positions: { c1: P(8, 0) }, status: gone, barriers: [...boxC0, ...boxC1] });
    const s2 = run(g, activate('c0'), { type: 'noAction' }, { type: 'endActivation' }, { type: 'restore', characterId: 'c0' });
    expect(s2.result).toEqual({ reason: 'deadlock', winners: [0, 1] });
    expect(s2.log.filter((e) => e.type === 'blockedTurn')).toHaveLength(3);
  });

  it('a stuck ready character may still be activated to Short Rest or take no Action while another can act', () => {
    const g = fixture({ barriers: boxC0 });
    const act = run(g, activate('c0'));
    const types = legalCommands(act).map((c) => c.type);
    expect(types).not.toContain('move');
    expect(types).toEqual(expect.arrayContaining(['shortRest', 'noAction', 'dash']));
    const rested = run(act, { type: 'shortRest' }, { type: 'endActivation' });
    expect(rested.characters.c0!.status).toBe('ready');
  });
});

describe('normal movement (Rulebook §Normal Movement)', () => {
  it('moves only to adjacent intersections along unblocked segments, never onto occupied ones', () => {
    const g = fixture({ positions: { c1: P(1, 0) }, barriers: [segKey(P(0, 0), P(0, 1))] });
    const act = run(g, activate('c0'));
    const moves = legalCommands(act).filter((c) => c.type === 'move');
    expect(moves).toEqual([{ type: 'move', to: P(1, 1) }]);
    expect(() => apply(act, { type: 'move', to: P(1, 0) })).toThrow();
    expect(() => apply(act, { type: 'move', to: P(0, 1) })).toThrow();
    expect(() => apply(act, { type: 'move', to: P(2, 0) })).toThrow();
  });

  it('a blocked crossing diagonal does not block the other diagonal (ruling 8)', () => {
    const g = fixture({ positions: { c0: P(1, 1), c1: P(2, 1) }, barriers: [segKey(P(1, 2), P(2, 1))] });
    const act = run(g, activate('c0'));
    expect(() => apply(act, { type: 'move', to: P(2, 2) })).not.toThrow();
  });

  it('Dash may be declined even when a move is legal (ruling 25)', () => {
    const act = run(fixture(), activate('c0'));
    expect(legalCommands(act)).toEqual(expect.arrayContaining([{ type: 'dash', to: P(1, 1) }, { type: 'dash', to: null }]));
    const done = run(act, { type: 'dash', to: null }, { type: 'endActivation' });
    expect(done.characters.c0).toMatchObject({ pos: P(0, 0), status: 'exhausted' });
    expect(done.log.some((e) => e.type === 'dashForfeit')).toBe(true);
  });

  it('Dash is forfeited when blocked', () => {
    const g = fixture({ barriers: ['0-1', '0-9', '0-10'] });
    const act = run(g, activate('c0'));
    expect(legalCommands(act)).toContainEqual({ type: 'dash', to: null });
    const done = run(act, { type: 'dash', to: null }, { type: 'endActivation' });
    expect(done.log.some((e) => e.type === 'dashForfeit')).toBe(true);
    expect(done.characters.c0!.status).toBe('exhausted');
  });
});

describe('passive-only characters (ruling 7)', () => {
  it('may take no Action; it is refused when a legal Action exists', () => {
    const g = run(fixture(), activate('c0'));
    expect(legalCommands(g)).toContainEqual({ type: 'noAction' });
    const chars = roster(6, { c0: { action: 'test-attack', dc: 8 } });
    const h = run(fixture({ characters: chars, positions: { c1: P(1, 1) } }), activate('c0'));
    expect(() => apply(h, { type: 'noAction' })).toThrow();
  });
});
