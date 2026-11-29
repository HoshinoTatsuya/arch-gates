import { deepFreeze } from '../deep-freeze';

/**
 * The closed set of placeholder words and phrases in an allowance reason: "TODO",
 * "temporary", "will split later", "legacy", "on the next edit of the file". Each one is
 * a regular expression source (flags `iu`, word boundaries are set by
 * `judgeReasons`). A word from the set inside a real explanation does not spoil the
 * reason: what is judged is what REMAINS without them — and the remainder must not be shorter than the
 * threshold. The set is closed: everything not in it counts as an explanation, so
 * a placeholder outside the set is caught only by a match on several entries.
 */
export const PLACEHOLDER_REASON_PHRASES: readonly string[] = [
  'todo',
  'fixme',
  'tbd',
  'wip',
  'xxx',
  'legacy',
  'temporar\\p{L}*(?:\\s+(?:solution|measure|workaround|hack|fix))?',
  'for\\s+(?:now|the\\s+time\\s+being)',
  'later',
  'some\\s*day',
  'eventually',
  'over\\s+time',
  '(?:will|to)\\s+(?:split|separate|move|fix|clean\\s+up|refactor|remove|extract|sort\\s+out)',
  '(?:will|to)\\s+be\\s+(?:split|separated|moved|fixed|cleaned\\s+up|refactored|removed|extracted|sorted\\s+out)',
  'on\\s+(?:the\\s+)?(?:next|nearest)\\s+(?:edit|rework|refactor\\p{L}*|change)(?:\\s+of\\s+(?:the|this)\\s+file)?',
  'in\\s+(?:the\\s+)?(?:next|nearest)\\s+(?:iteration|version|release|edit|wave)',
  '(?:it|that)\\s+has\\s+to\\s+be\\s+(?:so|this\\s+way)',
  'that\\W?s\\s+how\\s+it\\s+(?:is|was|happened)',
  'historically(?:\\s+(?:so|happened))?',
];
deepFreeze(PLACEHOLDER_REASON_PHRASES);
