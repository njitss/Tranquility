declare module "*/vendor/foliate-js/view.js" {}
declare module "*/vendor/foliate-js/overlayer.js" {
  export const Overlayer: {
    highlight: (rects: DOMRect[], options?: { color?: string }) => SVGElement;
  };
}
