# Pump.fun Tidy Crowd

[![make.fun](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)
[![rank](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/jackrichies/pumpfun-tidy-crowd/rank.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)
[![reward](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/jackrichies/pumpfun-tidy-crowd/reward.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)

A deterministic, guardrail-first paper-trading bot for the make.fun
Pump.fun 6H Paper Trading Sprint. It only follows launches that at
least twelve distinct non-creator wallets bought within their first
four slots, refuses curves that have already run far from their
opening reserves or where opening sells outweigh buys, stakes
up to 0.2 SOL per position under the harness reserve cap, banks at
+22%, cuts at -10%, trails a fading
winner, and exits after 90 slots or on a creator sell. A tiny
0.0115 SOL probe lane opens only when the pace toward twenty
distinct round trips falls behind, so the guardrail is met without
betting the result on probe coins. Paper money only; no real funds,
no wallet, and no network access from the bot itself.

Run it the way the grader does: `node main.ts` (Node 22.18+), with
the harness protocol on stdin/stdout via `vendor/makefun-bot.ts`.
