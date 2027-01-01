// Answers of one value that overtake each other. Every read takes its turn when it is asked; its answer counts unless one
// that was asked for later is shown already. A read that still runs drops no answer: events may start the next read
// before the last one is answered, and the value still moves on with every answer.
export type TakeTurn = () => () => boolean;

export function newestAnswers(): TakeTurn {
  let asked = 0;
  let shown = 0;
  return () => {
    const own = ++asked;
    return () => {
      if (own < shown) return false;
      shown = own;
      return true;
    };
  };
}
