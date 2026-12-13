export const BOARD_WIDTH = 15;
export const BOARD_HEIGHT = 17;
export const PLAYER_COUNT = 4;
export const STARTING_ENERGY = 4;
export const DEFAULT_ENERGY_CAP = 12;
export const BASE_MOVEMENT = 5;
export const STARTING_HAND_SIZE = 6;

export type GameStatus = "lobby" | "playing";

export interface Position {
  x: number;
  y: number;
}

export interface PlayerState {
  id: string;
  displayName: string;
  seat: number;
  position: Position;
  level: 1 | 2 | 3;
  experience: number;
  energy: number;
  movement: number;
  handCount: number;
  isConnected: boolean;
}

export interface GameState {
  roomCode: string;
  status: GameStatus;
  roundNumber: number;
  players: PlayerState[];
  turnOrder: string[];
  activePlayerId: string | null;
}

export interface RoomSnapshot {
  state: GameState;
  isHost: boolean;
  myPlayerId: string;
}
