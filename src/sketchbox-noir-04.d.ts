export const NOIR_04: Readonly<{
  duration: number;
  floodStart: number;
  floodEnd: number;
  angle: number;
  spread: number;
  grain: number;
  grainSize: number;
  background: string;
  workspace: string;
}>;

export function createNoirSplash(host: HTMLElement): {
  play(): Promise<boolean>;
  dispose(): void;
};
