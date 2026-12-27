# Rules

- Money is a whole number of cents. Never store or return a fraction.
- Round only with `roundCents` from `src/money.js`, so every total rounds the same way.
- Throw a `RangeError` for values that make no sense, such as a 120% discount.
- Every change in behaviour comes with a test.
