/**
 * The text of a thrown value for a gate report, which does not throw itself. An error gives
 * its `message` (as before: the shape of report lines does not change), another value gives
 * `String(value)`. But `String()` on a value without a prototype
 * (`Object.create(null)`) or with a throwing `toString` / `Symbol.toPrimitive`
 * throws TypeError, and a `message` getter may throw itself, so the branch that
 * handles a failure of the user's loader or rule would crash the gate with a stack
 * instead of a violation line. Then: `message` if it is a string, otherwise the object
 * tag (`[object Object]`).
 */
export function failureText(value: unknown): string {
  try {
    if (value instanceof Error && typeof value.message === 'string') {
      return value.message;
    }
  } catch {
    // the message getter threw: keep looking for a text
  }
  try {
    return String(value);
  } catch {
    // String() threw: keep looking for a text
  }
  try {
    const message = (value as { message?: unknown } | null)?.message;
    if (typeof message === 'string') {
      return message;
    }
  } catch {
    // the message getter threw: the object tag remains
  }
  try {
    return Object.prototype.toString.call(value);
  } catch {
    return '[value without text]';
  }
}
