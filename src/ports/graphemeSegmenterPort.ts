import { GraphemeToken } from '../types';

export interface IGraphemeSegmenter {
  segment(text: string): GraphemeToken[];
}
