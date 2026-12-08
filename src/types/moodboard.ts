export type MoodboardItemKind = 'photo' | 'note' | 'color' | 'link' | 'board';
export interface CropRect { x: number; y: number; w: number; h: number }
export interface PhotoColor { hex: string; lab: [number, number, number]; weight: number }
export interface DesktopImage { path: string; modified: number }
export interface BoardItem {
  id: string;
  kind: MoodboardItemKind;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  source?: string;
  sourceName?: string;
  desktopImage?: DesktopImage;
  photoAspect?: number;
  colorPalette?: PhotoColor[];
  favorite?: boolean;
  addedAt?: number;
  canvasPlaced?: boolean;
  customCaption?: boolean;
  childId?: string;
  crop?: CropRect;
  locked?: boolean;
  author?: string;
  authorId?: string;
  authorColor?: string;
}
export interface BoardMessage {
  id: string;
  author: string;
  authorId?: string;
  color: string;
  text: string;
  time: number;
  photoId?: string;
}
export interface BoardBackground {
  color: string;
  dots: boolean;
}
export interface MoodboardPage {
  id: string;
  name: string;
  background?: BoardBackground;
  items: BoardItem[];
  messages: BoardMessage[];
  arrows: { from: string; to: string }[];
}
export interface MoodboardDocument {
  sets: string[];
  boards: Record<string, MoodboardPage>;
}
