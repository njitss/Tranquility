declare module "*/vendor/foliate-js/view.js" {}
declare module "*/vendor/foliate-js/overlayer.js" {
  export class Overlayer {
    readonly element: SVGElement;
    add(
      key: string,
      range: Range | ((root: Node) => Range),
      draw: (rects: DOMRect[], options?: { color?: string }) => SVGElement,
      options?: { color?: string },
    ): void;
    remove(key: string): void;
    redraw(): void;
    hitTest(point: { x: number; y: number }): [string, Range] | [];
    static highlight(rects: DOMRect[], options?: { color?: string }): SVGElement;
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
