import type { Mode, Rules, Placed, Tile, RoundResult, End } from './engine.ts';

export type Cafe = 'shams' | 'ahmedy' | 'khediwy';

export interface Profile {
  id: string; name: string; avatar: string; friendCode: string; registered: boolean;
  stats: { games: number; wins: number; dominos: number; points: number };
}
export interface Friend { id: string; name: string; avatar: string; friendCode: string; online: boolean; room: string | null }

export interface RoomSettings {
  name: string; mode: Mode; cafe: Cafe; isPublic: boolean;
  allowSpectators: boolean; maxSpectators: number; allowTileRequests: boolean; rules: Rules;
}

export interface RoomSummary {
  code: string; name: string; mode: Mode; cafe: Cafe; players: number; seats: number;
  spectators: number; maxSpectators: number; allowSpectators: boolean; playing: boolean;
}

export interface SeatView { userId: string; name: string; avatar: string; online: boolean; tiles: number }

export interface ChatMsg { id: number; from: string; avatar: string; text: string; channel: 'table' | 'spectators'; emoji: boolean }

export interface GameView {
  round: number; chain: Placed[]; openerIndex: number; turn: number; scores: number[];
  boneyard: number; version: number; result: RoundResult | null; carry: number;
  lastAction: { n: number; type: 'start' | 'play' | 'draw' | 'pass'; seat: number; tileId?: string; end?: End; raz3?: boolean; domina?: boolean } | null;
}

/** Built separately for every viewer: it only ever holds what that viewer may see. */
export interface RoomView {
  code: string; settings: RoomSettings; hostId: string; seats: (SeatView | null)[];
  spectators: { userId: string; name: string; avatar: string }[];
  game: GameView | null;
  you: {
    userId: string; seat: number | null;
    hand: Tile[];
    can: { play: boolean; draw: boolean; pass: boolean };
    playable: { id: string; ends: End[] }[];
    revealed: { seat: number; hand: Tile[] }[];       // hands you were granted
    requested: number[];                              // seats you are waiting on
    incoming: { userId: string; name: string }[];     // spectators asking to see your tiles
    watching: { userId: string; name: string }[];     // spectators currently allowed to see them
  };
}
