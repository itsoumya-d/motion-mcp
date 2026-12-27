/**
 * Minimal ambient types for the libraries that generated code imports, so
 * tests can typecheck emitter output without installing those libraries.
 *
 * These are hand-written from the public APIs, not copied from the packages.
 * They are deliberately strict where generated code has gone wrong before:
 * undeclared props, string `style`, readonly keyframe arrays, and React's
 * drag/animation handlers, whose types clash with framer-motion's.
 */

declare module "react" {
  export type ReactNode = string | number | boolean | null | undefined | ReactElement | ReactNode[];
  export interface ReactElement {
    type: unknown;
    props: unknown;
    key: string | null;
  }
  export interface RefObject<T> {
    current: T;
  }
  export type Ref<T> = RefObject<T | null> | ((instance: T | null) => void) | null;
  export interface CSSProperties {
    transform?: string;
    transformOrigin?: string;
    opacity?: number | string;
    mixBlendMode?: string;
    display?: string;
  }

  export interface SyntheticEvent<T = Element> {
    currentTarget: T;
    nativeEvent: Event;
    isDefaultPrevented(): boolean;
  }
  export interface PointerEvent<T = Element> extends SyntheticEvent<T> {
    pointerId: number;
  }
  export interface DragEvent<T = Element> extends SyntheticEvent<T> {
    dataTransfer: unknown;
  }
  export interface AnimationEvent<T = Element> extends SyntheticEvent<T> {
    animationName: string;
  }
  export type EventHandler<E> = { bivarianceHack(event: E): void }["bivarianceHack"];
  export interface DOMAttributes<T> {
    children?: ReactNode;
    onPointerEnter?: EventHandler<PointerEvent<T>>;
    onPointerLeave?: EventHandler<PointerEvent<T>>;
    onPointerDown?: EventHandler<PointerEvent<T>>;
    onPointerUp?: EventHandler<PointerEvent<T>>;
    onClick?: EventHandler<SyntheticEvent<T>>;
    onDrag?: EventHandler<DragEvent<T>>;
    onDragStart?: EventHandler<DragEvent<T>>;
    onDragEnd?: EventHandler<DragEvent<T>>;
    onAnimationStart?: EventHandler<AnimationEvent<T>>;
  }
  export interface AriaAttributes {
    "aria-label"?: string;
    "aria-hidden"?: boolean | "true" | "false";
    role?: string;
  }
  export interface HTMLAttributes<T> extends AriaAttributes, DOMAttributes<T> {
    className?: string;
    id?: string;
    style?: CSSProperties;
  }
  export interface SVGAttributes<T> extends AriaAttributes, DOMAttributes<T> {
    className?: string;
    id?: string;
    style?: CSSProperties;
    clipRule?: number | string;
    color?: string;
    cx?: number | string;
    cy?: number | string;
    d?: string;
    fill?: string;
    fillOpacity?: number | string;
    fillRule?: "nonzero" | "evenodd" | "inherit";
    height?: number | string;
    opacity?: number | string;
    paintOrder?: number | string;
    points?: string;
    r?: number | string;
    rx?: number | string;
    ry?: number | string;
    shapeRendering?: number | string;
    stroke?: string;
    strokeDasharray?: string | number;
    strokeDashoffset?: string | number;
    strokeLinecap?: "butt" | "round" | "square" | "inherit";
    strokeLinejoin?: "miter" | "round" | "bevel" | "inherit";
    strokeMiterlimit?: number | string;
    strokeOpacity?: number | string;
    strokeWidth?: number | string;
    transform?: string;
    vectorEffect?: number | string;
    viewBox?: string;
    width?: number | string;
    x?: number | string;
    x1?: number | string;
    x2?: number | string;
    y?: number | string;
    y1?: number | string;
    y2?: number | string;
  }
  export interface SVGProps<T> extends SVGAttributes<T> {
    ref?: Ref<T>;
    key?: string | number;
  }

  export type FunctionComponent<P> = (props: P) => ReactNode;
  export type ComponentProps<T> = T extends (props: infer P) => unknown ? P : never;
  export type ComponentPropsWithoutRef<T> = Omit<ComponentProps<T>, "ref">;

  type SetStateAction<S> = S | ((previous: S) => S);
  export function useState<S>(initial: S | (() => S)): [S, (value: SetStateAction<S>) => void];
  export function useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
  export function useCallback<T extends (...args: never[]) => unknown>(callback: T, deps: readonly unknown[]): T;
  export function useMemo<T>(factory: () => T, deps: readonly unknown[]): T;
  export function useRef<T>(initial: T | null): RefObject<T | null>;

  export namespace JSX {
    type Element = ReactElement;
    type ElementType = string | ((props: never) => ReactNode);
    interface ElementChildrenAttribute {
      children: unknown;
    }
    interface IntrinsicAttributes {
      key?: string | number;
    }
    interface IntrinsicElements {
      circle: SVGProps<SVGCircleElement>;
      div: HTMLAttributes<HTMLDivElement>;
      ellipse: SVGProps<SVGEllipseElement>;
      g: SVGProps<SVGGElement>;
      line: SVGProps<SVGLineElement>;
      path: SVGProps<SVGPathElement>;
      polygon: SVGProps<SVGPolygonElement>;
      polyline: SVGProps<SVGPolylineElement>;
      rect: SVGProps<SVGRectElement>;
      svg: SVGProps<SVGSVGElement>;
    }
  }
}

declare module "react/jsx-runtime" {
  export { JSX } from "react";
  export const jsx: unknown;
  export const jsxs: unknown;
  export const Fragment: unknown;
}

declare module "framer-motion" {
  import type { CSSProperties, HTMLAttributes, ReactNode, Ref, SVGAttributes } from "react";

  type Easing =
    | [number, number, number, number]
    | "linear"
    | "easeIn"
    | "easeOut"
    | "easeInOut"
    | "circIn"
    | "circOut"
    | "circInOut"
    | "backIn"
    | "backOut"
    | "backInOut"
    | "anticipate"
    | ((progress: number) => number);

  export interface ValueTransition {
    type?: "tween" | "spring" | "inertia" | "keyframes" | false;
    delay?: number;
    duration?: number;
    ease?: Easing | Easing[];
    times?: number[];
    repeat?: number;
    repeatType?: "loop" | "reverse" | "mirror";
    repeatDelay?: number;
    stiffness?: number;
    damping?: number;
    mass?: number;
  }
  /** Mutable on purpose: framer-motion rejects `readonly` keyframe tuples. */
  type Keyframes<T> = T | T[];
  interface Target {
    x?: Keyframes<number | string>;
    y?: Keyframes<number | string>;
    z?: Keyframes<number | string>;
    scale?: Keyframes<number | string>;
    scaleX?: Keyframes<number | string>;
    scaleY?: Keyframes<number | string>;
    scaleZ?: Keyframes<number | string>;
    rotate?: Keyframes<number | string>;
    rotateX?: Keyframes<number | string>;
    rotateY?: Keyframes<number | string>;
    rotateZ?: Keyframes<number | string>;
    opacity?: Keyframes<number | string>;
    pathLength?: Keyframes<number>;
    fill?: Keyframes<string>;
    stroke?: Keyframes<string>;
    strokeWidth?: Keyframes<number | string>;
    filter?: Keyframes<string>;
  }
  export type Transition = ValueTransition & { [K in keyof Target | "default"]?: ValueTransition };
  export type TargetAndTransition = Target & { transition?: Transition };
  export type Variant = TargetAndTransition | ((custom: unknown) => TargetAndTransition);
  export interface Variants {
    [key: string]: Variant;
  }

  interface PanInfo {
    offset: { x: number; y: number };
  }
  export interface MotionProps {
    initial?: string | boolean | TargetAndTransition;
    animate?: string | boolean | TargetAndTransition;
    variants?: Variants;
    transition?: Transition;
    style?: CSSProperties;
    children?: ReactNode;
    onDrag?(event: globalThis.MouseEvent | globalThis.PointerEvent, info: PanInfo): void;
    onDragStart?(event: globalThis.MouseEvent | globalThis.PointerEvent, info: PanInfo): void;
    onDragEnd?(event: globalThis.MouseEvent | globalThis.PointerEvent, info: PanInfo): void;
    onAnimationStart?(definition: string | TargetAndTransition): void;
  }
  export type HTMLMotionProps<T> = Omit<HTMLAttributes<T>, keyof MotionProps> & MotionProps & { ref?: Ref<T> };
  export type SVGMotionProps<T> = Omit<SVGAttributes<T>, keyof MotionProps> & MotionProps & { ref?: Ref<T> };

  export const motion: {
    div: (props: HTMLMotionProps<HTMLDivElement>) => ReactNode;
    svg: (props: SVGMotionProps<SVGSVGElement>) => ReactNode;
    g: (props: SVGMotionProps<SVGGElement>) => ReactNode;
    circle: (props: SVGMotionProps<SVGCircleElement>) => ReactNode;
    ellipse: (props: SVGMotionProps<SVGEllipseElement>) => ReactNode;
    line: (props: SVGMotionProps<SVGLineElement>) => ReactNode;
    path: (props: SVGMotionProps<SVGPathElement>) => ReactNode;
    polygon: (props: SVGMotionProps<SVGPolygonElement>) => ReactNode;
    polyline: (props: SVGMotionProps<SVGPolylineElement>) => ReactNode;
    rect: (props: SVGMotionProps<SVGRectElement>) => ReactNode;
  };
  export function useReducedMotion(): boolean | null;
}

declare module "react-native" {
  import type { ReactNode } from "react";
  export const AccessibilityInfo: { isReduceMotionEnabled(): Promise<boolean> };
  export interface PressableProps {
    accessibilityRole?: "button" | "image" | "none";
    accessibilityLabel?: string;
    accessibilityState?: { disabled?: boolean; busy?: boolean; selected?: boolean };
    disabled?: boolean | null;
    onPress?: (() => void) | null;
    onPressIn?: (() => void) | null;
    onPressOut?: (() => void) | null;
    children?: ReactNode;
  }
  export function Pressable(props: PressableProps): ReactNode;
  export interface ViewStyle {
    opacity?: number;
    transform?: Array<{ translateX: number } | { translateY: number } | { scale: number } | { rotate: string }>;
  }
}

declare module "react-native-svg" {
  import type { ReactNode } from "react";
  export interface SvgProps {
    width?: number | string;
    height?: number | string;
    viewBox?: string;
    children?: ReactNode;
  }
  export default function Svg(props: SvgProps): ReactNode;
  export interface PathProps {
    d?: string;
    fill?: string;
    stroke?: string;
    strokeWidth?: number | string;
    strokeLinecap?: "butt" | "square" | "round";
    strokeLinejoin?: "miter" | "bevel" | "round";
    strokeDasharray?: number | string | Array<number | string>;
    strokeDashoffset?: number | string;
    opacity?: number | string;
  }
  export function Path(props: PathProps): ReactNode;
  export function G(props: { transform?: string; opacity?: number | string; children?: ReactNode }): ReactNode;
}

declare module "react-native-reanimated" {
  import type { ReactNode } from "react";
  import type { ViewStyle } from "react-native";
  export interface SharedValue<T> {
    value: T;
  }
  type EasingFunction = (value: number) => number;
  export const Easing: {
    cubic: EasingFunction;
    linear: EasingFunction;
    out(easing: EasingFunction): EasingFunction;
    inOut(easing: EasingFunction): EasingFunction;
  };
  export function useSharedValue<T>(initial: T): SharedValue<T>;
  export function useAnimatedStyle<T extends ViewStyle>(updater: () => T): T;
  export function useAnimatedProps<T extends object>(updater: () => T): Partial<T>;
  export function withTiming(value: number, config?: { duration?: number; easing?: EasingFunction }): number;
  export function withSequence(...animations: number[]): number;
  const Animated: {
    View(props: { style?: ViewStyle; children?: ReactNode }): ReactNode;
    createAnimatedComponent<P extends object>(
      component: (props: P) => ReactNode
    ): (props: P & { animatedProps?: Partial<P> }) => ReactNode;
  };
  export default Animated;
}

declare module "three" {
  export class Object3D {
    name: string;
    add(...objects: Object3D[]): this;
  }
  export class Group extends Object3D {
    readonly isGroup: true;
  }
  export class Scene extends Object3D {
    readonly isScene: true;
  }
  export class KeyframeTrack {
    constructor(name: string, times: ArrayLike<number>, values: ArrayLike<number>);
    name: string;
  }
  export class NumberKeyframeTrack extends KeyframeTrack {}
  export class QuaternionKeyframeTrack extends KeyframeTrack {}
  export class VectorKeyframeTrack extends KeyframeTrack {}
  export class AnimationClip {
    constructor(name?: string, duration?: number, tracks?: KeyframeTrack[]);
    name: string;
  }
  export type AnimationActionLoopStyles = 2200 | 2201 | 2202;
  export const LoopOnce: 2200;
  export const LoopRepeat: 2201;
  export class AnimationAction {
    clampWhenFinished: boolean;
    play(): AnimationAction;
    stop(): AnimationAction;
    reset(): AnimationAction;
    fadeIn(duration: number): AnimationAction;
    fadeOut(duration: number): AnimationAction;
    setLoop(mode: AnimationActionLoopStyles, repetitions: number): AnimationAction;
  }
  interface AnimationMixerEventMap {
    finished: { action: AnimationAction; direction: number };
    loop: { action: AnimationAction; loopDelta: number };
  }
  export class AnimationMixer {
    constructor(root: Object3D);
    clipAction(clip: AnimationClip, root?: Object3D): AnimationAction;
    update(deltaTime: number): AnimationMixer;
    stopAllAction(): AnimationMixer;
    addEventListener<T extends keyof AnimationMixerEventMap>(
      type: T,
      listener: (event: AnimationMixerEventMap[T] & { type: T; target: AnimationMixer }) => void
    ): void;
    removeEventListener<T extends keyof AnimationMixerEventMap>(
      type: T,
      listener: (event: AnimationMixerEventMap[T] & { type: T; target: AnimationMixer }) => void
    ): void;
  }
}

declare module "three/addons/loaders/GLTFLoader.js" {
  import type { AnimationClip, Group } from "three";
  export interface GLTF {
    scene: Group;
    animations: AnimationClip[];
  }
  export class GLTFLoader {
    load(url: string, onLoad: (gltf: GLTF) => void, onProgress?: () => void, onError?: (error: unknown) => void): void;
  }
}

declare module "@react-three/fiber" {
  export function useFrame(callback: (state: unknown, delta: number) => void): void;
}

declare module "@react-three/drei" {
  import type { RefObject } from "react";
  import type { AnimationAction, AnimationClip, AnimationMixer, Group, Object3D } from "three";
  export function useGLTF(path: string): { scene: Group; animations: AnimationClip[] };
  export function useAnimations(
    clips: AnimationClip[],
    root?: RefObject<Object3D | null>
  ): { actions: { [name: string]: AnimationAction | null }; mixer: AnimationMixer };
}
