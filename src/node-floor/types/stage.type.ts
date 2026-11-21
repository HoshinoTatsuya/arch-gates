import type { Instruction } from './instruction.type';

/** Стадия Dockerfile. */
export type Stage = {
  name: string | null;
  image: string;
  line: number;
  instructions: Instruction[];
};
