/**
 * The ts-nocheck and ts-ignore directives (with the @ prefix) in any case and in any
 * comment form (the compiler recognises them the same way). ts-expect-error is allowed: it
 * goes red by itself,
 * if there is no error on the line. A mention in a string or prose is a finding too:
 * an extra refusal is cheaper than a missed directive.
 */
const SUPPRESSION = /@ts-(?:nocheck|ignore)/i;

/** Line numbers (from 1) where a type-check suppression directive stands. */
export const findSuppressionLines = (text: string): number[] =>
  text.split('\n').flatMap((line, index) => (SUPPRESSION.test(line) ? [index + 1] : []));
