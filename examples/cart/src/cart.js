/** Adds up a cart. Prices are in cents. */
export function subtotal(items) {
  return items.reduce((sum, { price, quantity }) => sum + price * quantity, 0)
}
