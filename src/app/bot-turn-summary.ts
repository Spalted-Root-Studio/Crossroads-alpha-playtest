import { ACTION_REFERENCE, seatForPlayer, type Card, type GameState, type LogEntry, type Pos } from '../engine';
import { boardCoordinate } from './board-geometry';
import { cardView } from './card-view';
import { stackNameForIndex } from './card-wells';

export interface BotTurnSummary {
  turn: number;
  player: string;
  hero: string | undefined;
  lines: string[];
  positions: Set<Pos>;
  stacks: Set<Pos>;
  rolled: boolean;
}

function eventCard(value: unknown): Card | undefined {
  if (!value || typeof value !== 'object' || !('rank' in value) || !('suit' in value)) return;
  const { rank, suit } = value;
  if (typeof rank === 'number' && (suit === 'S' || suit === 'H' || suit === 'D' || suit === 'C')) return { rank, suit };
}

function summarize(state: GameState, end: LogEntry, start: number, last: number): BotTurnSummary {
  const events = state.log.slice(start, last + 1);
  const name = (id: unknown) => state.config.characters.find((hero) => hero.id === id)?.name ?? String(id ?? 'hero');
  const coordinate = (position: unknown) => {
    return typeof position === 'number' ? boardCoordinate(position, state.config.map) : '';
  };
  const site = (position: unknown) => {
    const index = state.stacks.findIndex((stack) => stack.pos === position);
    return index < 0 ? coordinate(position) : stackNameForIndex(index, state.config.map);
  };
  const activation = events.find((event) => event.type === 'activate');
  const actor = activation?.data?.characterId;
  const summary: BotTurnSummary = {
    turn: end.turn, player: state.players[end.player]!.name, hero: activation ? name(actor) : undefined,
    lines: [], positions: new Set(), stacks: new Set(), rolled: false,
  };
  const add = (text: string) => summary.lines.push(text);
  const mark = (position: unknown) => {
    if (typeof position === 'number') summary.positions.add(position);
  };
  const markStack = (position: unknown) => {
    if (typeof position === 'number') summary.stacks.add(position);
  };
  const heroPosition = (id: unknown) => typeof id === 'string' ? state.characters[id]?.pos : undefined;
  const rollback = events.find((event) => event.type === 'rollback');
  const destinations = new Map<unknown, unknown>();
  mark(heroPosition(actor));

  events.forEach((event, offset) => {
    const data = event.data ?? {};
    const index = start + offset;
    const from = rollback?.data?.fromLogIndex;
    const through = rollback?.data?.throughLogIndex;
    if (typeof from === 'number' && typeof through === 'number' && index >= from && index < through && event.type !== 'check') return;
    switch (event.type) {
      case 'move': {
        mark(data.from);
        mark(data.to);
        destinations.set(data.characterId, data.to);
        const who = data.characterId === actor ? '' : `${name(data.characterId)} `;
        const verb = data.movementKind === 'dash' ? 'dashed' : 'moved';
        const route = `${who}${verb} from ${coordinate(data.from)} to ${coordinate(data.to)}${data.movementKind === 'bonus' ? ' as a bonus move' : ''}.`;
        add(route[0]!.toUpperCase() + route.slice(1));
        break;
      }
      case 'check': {
        const { roll, total, dc, target } = data;
        if (typeof roll !== 'number' || typeof total !== 'number' || typeof dc !== 'number') break;
        summary.rolled = true;
        const succeeded = roll === 20 || (roll !== 1 && total >= dc);
        const aim: Record<string, unknown> = target && typeof target === 'object' ? { ...target } : {};
        if (data.checkName === 'Dash') {
          if (!succeeded) add(`Attempted to Dash to ${coordinate(aim.to)}.`);
        } else {
          const action = state.config.characters.find((hero) => hero.id === data.characterId)?.action;
          const copied = aim.copiedTarget;
          const goal: Record<string, unknown> = copied && typeof copied === 'object' ? { ...copied } : aim;
          const copiedAction = state.config.characters.find((hero) => hero.id === aim.copyCharacterId)?.action;
          const actionName = (id: string | undefined) => id ? ACTION_REFERENCE[id]?.name ?? id : 'an Action';
          const ability = action === 'shift'
            ? `Shift to copy ${name(aim.copyCharacterId)}'s ${actionName(copiedAction)}`
            : actionName(action);
          const targetName = goal.characterId ? ` on ${name(goal.characterId)}`
            : goal.stackPos !== undefined ? ` at ${site(goal.stackPos)}` : '';
          add(action === 'destroy'
            ? `Attempted to destroy the top card at ${site(goal.stackPos)}.`
            : `Attempted ${ability}${targetName}.`);
          if (!rollback) mark(heroPosition(goal.characterId));
          if (!succeeded && roll !== 1 && (action === 'destroy' || copiedAction === 'destroy')) {
            add(`Rolled ${roll}${total === roll ? '' : ` (${total} total)`} against DC ${dc}: Failure. No card was destroyed.`);
            break;
          }
        }
        add(roll === 1 ? 'Rolled a natural 1: Critical failure.'
          : roll === 20 ? 'Rolled a natural 20: Critical success.'
            : `Rolled ${roll}${total === roll ? '' : ` (${total} total)`} against DC ${dc}: ${succeeded ? 'Success' : 'Failure'}.`);
        break;
      }
      case 'rollback':
        add(`The activation was reversed. ${name(actor)} returned to its starting position.`);
        break;
      case 'tradeReveal':
        add(`Used ${data.ability === 'bargain' ? 'Bargain' : 'Trade'} to examine cards at ${site(data.stackPos)}.`);
        markStack(data.stackPos);
        break;
      case 'claim':
      case 'trade': {
        const card = eventCard(event.type === 'claim' ? data.card : data.kept);
        if (!card) break;
        const position = data.stackPos ?? destinations.get(data.characterId);
        markStack(position);
        const { label, points } = cardView(card);
        const location = typeof position === 'number' ? ` at ${site(position)}` : '';
        add(`Claimed ${label}${location} for ${points} ${points === 1 ? 'point' : 'points'}.`);
        break;
      }
      case 'claimBlocked':
        add(`${name(data.characterId)} could not claim treasure.`);
        break;
      case 'eliminate':
        add(`${name(data.characterId)} was eliminated.`);
        mark(data.position);
        break;
      case 'return':
        add(`${name(data.characterId)} returned ${data.status === 'exhausted' ? 'Exhausted' : 'Ready'} at ${coordinate(data.to)}.`);
        mark(data.to);
        break;
      case 'restore':
        add(`${name(data.characterId)} was restored.`);
        mark(heroPosition(data.characterId));
        break;
      case 'activationEnd':
        if (data.status === 'exhausted') add(`${name(data.characterId)} became Exhausted.`);
        if (data.status === 'ready' && !events.some((entry) => entry.type === 'shortRest')) add(`${name(data.characterId)} stayed Ready.`);
        break;
      case 'shortRest':
        add(`${name(data.characterId)} took a Short Rest and stayed Ready.`);
        break;
      case 'noAction':
        add('Took no Action.');
        break;
      case 'dashForfeit':
        add('Declined Dash.');
        break;
      case 'skipRestore':
        add('Skipped optional Restore.');
        break;
      case 'blockedTurn':
        add('No Ready hero could move or take an Action.');
        break;
      case 'destroy': {
        const card = eventCard(data.card);
        if (card) add(`Destroyed ${cardView(card).label} at ${site(data.stackPos)}.`);
        markStack(data.stackPos);
        break;
      }
      case 'deceive':
        if (data.fromStackPos !== undefined) add(`Pilfered the top card from ${site(data.fromStackPos)} to ${site(data.toStackPos)}.`);
        else add(`Concealed the top card at ${site(data.stackPos)}.`);
        markStack(data.stackPos);
        markStack(data.fromStackPos);
        markStack(data.toStackPos);
        break;
      case 'block':
      case 'ward':
        add(`${event.type === 'block' ? 'Blocked' : 'Warded'} ${coordinate(data.position ?? data.to)}.`);
        mark(data.position ?? data.to);
        break;
      case 'reshape':
        // The legacy event does not encode whether the barrier was placed or removed.
        add(`${event.text}.`);
        break;
    }
  });
  if (!summary.lines.length) add('The turn ended without a move or Action.');
  return summary;
}

/** Emit each completed bot turn once, from the new terminal events only. */
export function completedBotTurns(previous: GameState, state: GameState): BotTurnSummary[] {
  const summaries: BotTurnSummary[] = [];
  for (let index = previous.log.length; index < state.log.length; index++) {
    const event = state.log[index]!;
    if (event.turn === 0 || (event.type !== 'turnComplete' && event.type !== 'gameOver') ||
        seatForPlayer(state.config, event.player).controller !== 'bot') continue;
    let start = index;
    while (start > 0 && state.log[start - 1]!.turn === event.turn && state.log[start - 1]!.player === event.player) start--;
    if (event.type === 'gameOver' && state.log.slice(start, index).some((entry) => entry.type === 'turnComplete')) continue;
    summaries.push(summarize(state, event, start, index));
  }
  return summaries;
}
