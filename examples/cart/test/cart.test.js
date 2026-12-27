import assert from 'node:assert/strict'
import { test } from 'node:test'
import { subtotal } from '../src/cart.js'

test('adds up price times quantity', () => {
  assert.equal(subtotal([{ price: 1999, quantity: 2 }, { price: 500, quantity: 1 }]), 4498)
})

test('an empty cart costs nothing', () => {
  assert.equal(subtotal([]), 0)
})
