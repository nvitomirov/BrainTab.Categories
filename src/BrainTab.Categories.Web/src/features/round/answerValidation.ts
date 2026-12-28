// The API counts Unicode scalar values, not UTF-16 code units (HTML maxlength).
const maximumAnswerScalars = 100;
export type AnswerError = 'ANSWER_TOO_LONG' | 'INVALID_REQUEST';

export function answerError(value: string): AnswerError | null {
  let count = 0;
  for (const scalar of value) {
    const codePoint = scalar.codePointAt(0)!;
    if (codePoint === 0 || (codePoint >= 0xd800 && codePoint <= 0xdfff)) return 'INVALID_REQUEST';
    if (++count > maximumAnswerScalars) return 'ANSWER_TOO_LONG';
  }
  return null;
}

