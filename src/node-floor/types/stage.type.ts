import type { Instruction } from './instruction.type';

/** A Dockerfile stage. */
export type Stage = {
  name: string | null;
  image: string;
  line: number;
  instructions: Instruction[];
};
