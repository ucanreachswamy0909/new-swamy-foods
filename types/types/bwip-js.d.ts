declare module "bwip-js" {
  type BarcodeOptions = {
    bcid: string;
    text: string;
    scale?: number;
    height?: number;
    width?: number;
    includetext?: boolean;
    backgroundcolor?: string;
    textxalign?: string;
    [key: string]: unknown;
  };

  const bwipjs: {
    toBuffer(options: BarcodeOptions): Promise<Buffer>;
  };

  export default bwipjs;
}