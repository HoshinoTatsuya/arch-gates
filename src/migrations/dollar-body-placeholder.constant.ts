/**
 * What SQL parsing replaces a dollar-quoted body with: `DO $$ … $$` in `masked`
 * becomes `DO $body$`. The body's content is not shown to the classifier.
 */
export const DOLLAR_BODY_PLACEHOLDER = '$body$';
