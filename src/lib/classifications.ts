import type { MoveClassification } from '../types/chess';

export interface ClassificationMeta {
  key: MoveClassification;
  label: string;
  shortLabel: string;
  symbol: string;
  color: string;
  bgTint: string;
  borderTint: string;
  textColor: string;
}

export const CLASSIFICATION_META: Record<MoveClassification, ClassificationMeta> = {
  brilliant: {
    key: 'brilliant',
    label: 'Brilliant',
    shortLabel: 'Brilliant',
    symbol: '!!',
    color: '#1baca6',
    bgTint: 'rgba(27, 172, 166, 0.16)',
    borderTint: 'rgba(27, 172, 166, 0.45)',
    textColor: '#2ee5dc',
  },
  great: {
    key: 'great',
    label: 'Great Move',
    shortLabel: 'Great',
    symbol: '!',
    color: '#5c8bb0',
    bgTint: 'rgba(92, 139, 176, 0.18)',
    borderTint: 'rgba(92, 139, 176, 0.48)',
    textColor: '#7cb8e8',
  },
  best: {
    key: 'best',
    label: 'Best',
    shortLabel: 'Best',
    symbol: '*',
    color: '#96bc4b',
    bgTint: 'rgba(150, 188, 75, 0.16)',
    borderTint: 'rgba(150, 188, 75, 0.45)',
    textColor: '#a6d156',
  },
  excellent: {
    key: 'excellent',
    label: 'Excellent',
    shortLabel: 'Excellent',
    symbol: '+',
    color: '#81b64c',
    bgTint: 'rgba(129, 182, 76, 0.14)',
    borderTint: 'rgba(129, 182, 76, 0.40)',
    textColor: '#98cc64',
  },
  good: {
    key: 'good',
    label: 'Good',
    shortLabel: 'Good',
    symbol: 'OK',
    color: '#7fa67d',
    bgTint: 'rgba(127, 166, 125, 0.14)',
    borderTint: 'rgba(127, 166, 125, 0.36)',
    textColor: '#9bc499',
  },
  book: {
    key: 'book',
    label: 'Book',
    shortLabel: 'Book',
    symbol: 'B',
    color: '#a88865',
    bgTint: 'rgba(168, 136, 101, 0.16)',
    borderTint: 'rgba(168, 136, 101, 0.42)',
    textColor: '#cfa97e',
  },
  inaccuracy: {
    key: 'inaccuracy',
    label: 'Inaccuracy',
    shortLabel: 'Inaccuracy',
    symbol: '?!',
    color: '#f0c15c',
    bgTint: 'rgba(240, 193, 92, 0.15)',
    borderTint: 'rgba(240, 193, 92, 0.42)',
    textColor: '#f5cc6b',
  },
  mistake: {
    key: 'mistake',
    label: 'Mistake',
    shortLabel: 'Mistake',
    symbol: '?',
    color: '#e58f2a',
    bgTint: 'rgba(229, 143, 42, 0.16)',
    borderTint: 'rgba(229, 143, 42, 0.45)',
    textColor: '#f5a13b',
  },
  miss: {
    key: 'miss',
    label: 'Miss',
    shortLabel: 'Miss',
    symbol: '×',
    color: '#e05a47',
    bgTint: 'rgba(224, 90, 71, 0.16)',
    borderTint: 'rgba(224, 90, 71, 0.45)',
    textColor: '#ff7866',
  },
  blunder: {
    key: 'blunder',
    label: 'Blunder',
    shortLabel: 'Blunder',
    symbol: '??',
    color: '#ca3431',
    bgTint: 'rgba(202, 52, 49, 0.18)',
    borderTint: 'rgba(202, 52, 49, 0.50)',
    textColor: '#f25754',
  },
};

export const CLASSIFICATION_ORDER: MoveClassification[] = [
  'brilliant',
  'great',
  'best',
  'excellent',
  'good',
  'book',
  'inaccuracy',
  'mistake',
  'miss',
  'blunder',
];
