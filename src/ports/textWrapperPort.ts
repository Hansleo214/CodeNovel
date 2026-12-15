import { WrapOptions, WrappedLine } from '../types';

export interface ITextWrapper {
  wrapParagraph(text: string, options: WrapOptions): WrappedLine[];
}
