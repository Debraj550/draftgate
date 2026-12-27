// Enforces the rounding rule in AGENTS.md.
import { readdirSync, readFileSync } from 'node:fs'

let problems = 0
for (const file of readdirSync('src')) {
  if (file === 'money.js') continue
  readFileSync(`src/${file}`, 'utf8')
    .split('\n')
    .forEach((line, i) => {
      if (!/Math\.(round|floor|ceil|trunc)|\.toFixed\(/.test(line)) return
      problems++
      console.error(`src/${file}:${i + 1} rounds by itself. Use roundCents from src/money.js.`)
    })
}
process.exit(problems ? 1 : 0)
