# Market Data Review (Step 5.6)

## Result

The six-hour mock review passed after addressing two High-risk findings:

1. REST quote freshness was based on response receipt time, so an old quote could be labelled fresh. The market quote message now retains Kite's `timestamp` and `last_trade_time`. Freshness uses the source timestamp (naive Kite timestamps are interpreted as IST, `+05:30`). If neither timestamp is usable, the price remains visible but freshness is `missing`, not `fresh`.
2. The WebSocket consumer decoded depth and OHLC fields that the option-chain view does not use, and the quote model created nested field objects on each update. The manager now skips those unused decodes, quote fields are scalar, and a batch updates the quote map with one map copy.

Regression tests cover stale and absent REST timestamps, the reduced WebSocket decode path, batched quote updates, and the six-hour simulation.

## Workload and measurements

Accelerated Node/Vitest simulation: **6.00028 hours**, one binary frame per simulated second, **63 subscriptions** (spot + 62 options), one tick per instrument per frame, and **360** option-window recenter operations.

| Metric | Result |
| --- | ---: |
| Processed ticks | 1,360,863 |
| Delivered batches | 21,601 |
| Quote-map copies | 21,601 (one per batch) |
| Maximum synchronous frame-handler duration (two isolated runs) | 37.7042 ms |
| Maximum tick-batch callback duration (two isolated runs) | 36.9816 ms |
| Synchronous segments over 50 ms (two isolated runs) | 0 |
| IndexedDB add/put/delete/clear calls from the simulated tick path | 0 |
| Retained option quotes after recentering | 62 |
| Subscription leak checks failed | 0 |
| Stale tokens after 15 seconds without ticks | 63 of 63 |
| Spot freshness after 15 seconds without ticks | `stale` |

Raw Node heap samples from one run (MiB, hour 0 through hour 6): **18.27, 19.30, 27.19, 32.50, 21.69, 26.92, 32.10**. The final sample is 13.83 MiB above the initial sample; the sampled peak is 14.23 MiB above it. Another run ended at 20.24 MiB from an 18.17 MiB start, demonstrating that raw samples vary with garbage-collection timing. `global.gc` is unavailable in the Vitest worker, so these are not forced-GC/retained-heap measurements and must not be interpreted as a memory leak or a browser heap result.

## Scope and limitations

Handler durations use `process.hrtime` around synchronous Node mock handlers, excluding mock-frame construction. The two measurements were run separately from builds and typechecks to avoid adding artificial CPU contention. They are not Chrome `PerformanceObserver` long-task measurements; this run does not claim to measure browser rendering or real-world main-thread scheduling. The IndexedDB count covers only writes observed while replaying this tick workload, not unrelated instrument-list or snapshot persistence. No live Kite traffic was used.

**Step 5.6 complete. Phase 6 has not started; waiting for approval.**
