declare module "*/vendor/foliate-js/view.js" {}
declare module "*/vendor/foliate-js/paginator.js" {}
declare module "*/vendor/foliate-js/epubcfi.js" {
  export const isCFI: RegExp;
  export function parse(cfi: string): unknown;
  export function collapse(cfi: string, toEnd?: boolean): string;
}
declare module "*/vendor/foliate-js/overlayer.js" {
  export interface OverlayerHighlightOptions {
    color?: string;
    opacity?: string;
    blendMode?: string;
    radius?: number;
    paddingX?: number;
    paddingY?: number;
    fillLineGaps?: boolean;
  }
  export class Overlayer {
    readonly element: SVGElement;
    add(
      key: string,
      range: Range | ((root: Node) => Range),
      draw: (rects: DOMRect[], options?: OverlayerHighlightOptions) => SVGElement,
      options?: OverlayerHighlightOptions,
    ): void;
    remove(key: string): void;
    redraw(): void;
    hitTest(point: { x: number; y: number }): [string, Range] | [];
    static highlight(rects: DOMRect[], options?: OverlayerHighlightOptions): SVGElement;
  }
}
declare module "*/vendor/foliate-js/text-walker.js" {
  export type TextWalkerMakeRange = (
    startIndex: number,
    startOffset: number,
    endIndex: number,
    endOffset: number,
  ) => Range;
  export function textWalker<T>(
    root: Node | Range,
    func: (strs: string[], makeRange: TextWalkerMakeRange) => Iterable<T>,
    filterFunc?: (node: Node) => number,
  ): Generator<T>;
}
