export const emotions = ['neutral','happy','curious','sleepy','surprised','annoyed','shy','concerned'] as const
export type Emotion = typeof emotions[number]
export const gestures = ['idle','tap','pat','drag','drop','wave','nod','sleep','wake','talk','change'] as const
export type Gesture = typeof gestures[number]
export type DyeRegion = keyof typeof import('../resources/dye.json').regions
export type Dyes = Partial<Record<DyeRegion, string>>
export type Control = { id: string; name?: string; min: number; max: number; value: number; default: number }
export type ModelPart = Control & { parentId?: string; baseOpacity?: number }
export type Rig = {
  params: Control[]
  parts: ModelPart[]
  expressions: string[]
  motions: string[]
}
export type Appearance = {
  dyes?: Dyes // Per-outfit target colors. An omitted region uses the untouched atlas.
  partDyes?: Record<string, string> // Model-authored part ID, independent of quick color regions.
  partNames?: Record<string, string>
  motionMap?: Partial<Record<Gesture,string>>
  expressionMap?: Partial<Record<Emotion,string>>
  outfit: string
  params: Record<string, number>
  parts: Record<string, number>
  expression: string // empty resets
  zoom: number // 0.5..3 relative to auto fit
  x: number // offset -1..1 as proportion of host width
  y: number // offset -1..1 as proportion of host height
}
export interface Stage {
  mouth?(level:number|null):void
  face?(): {x:number;y:number}|null // estimated eye center, CSS pixels in the host
  gaze(x: number, y: number): void // -1..1, y positive down
  react(emotion: Emotion, gesture: Gesture, duration?: number): void // ms
  hit(x: number,y: number): 'head'|'body'|null // css pixels relative to host
  apply(look: Appearance): void
  dyePalette?(): Dyes // Original colors for regions present in this model
  partPalette?(): Record<string, string>
  pickParts?(x: number, y: number): string[]
  inspect(): Rig
  snapshot?(): string
  play(motion: string): void
  setEco?(eco: boolean): void
  pause(paused: boolean): void
  destroy(): void
}
