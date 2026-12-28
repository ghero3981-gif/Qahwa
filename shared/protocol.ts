import type { RoundRecord, Mode, Rules, Placed, Tile, RoundResult, End } from './engine.ts';

export type Cafe = 'shams' | 'ahmedy' | 'khediwy';
export type Lighting = 'asri' | 'sahranin';

export interface ShuffleView { id: number; state: 'waiting' | 'animating'; seat: number | null; startAt: number; until: number }

/** 'coming' → 'ordering' → 'leaving' (orders taken) → 'serving' → 'drinking' → 'collecting' */
export type WaiterPhase = 'coming' | 'ordering' | 'leaving' | 'serving' | 'drinking' | 'collecting';
export interface WaiterView {
  id: number; phase: WaiterPhase; since: number;
  status: ('pending' | 'ordered' | 'none')[];          // per seat
  mine: string | null;                                 // your own drink
  drinks: { seat: number; drink: string }[];           // public once ordering is over
}

export interface Profile {
  id: string; name: string; avatar: string; friendCode: string; registered: boolean;
  stats: { games: number; wins: number; dominos: number; points: number };
}
export interface Friend { id: string; name: string; avatar: string; friendCode: string; online: boolean; room: string | null }

export interface RoomSettings {
  name: string; mode: Mode; cafe: Cafe; lighting: Lighting; isPublic: boolean;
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
  history: RoundRecord[]; boneyard: number; version: number; result: RoundResult | null; carry: number;
  lastAction: { n: number; type: 'start' | 'play' | 'draw' | 'pass'; seat: number; tileId?: string; end?: End; raz3?: boolean; domina?: boolean } | null;
}

/** Built separately for every viewer: it only ever holds what that viewer may see. */
export interface RoomView {
  code: string; settings: RoomSettings; hostId: string; seats: (SeatView | null)[];
  spectators: { userId: string; name: string; avatar: string }[];
  game: GameView | null;
  shuffle: ShuffleView | null;
  waiter: WaiterView | null;
  now: number;                        // server clock, for synchronised animation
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
